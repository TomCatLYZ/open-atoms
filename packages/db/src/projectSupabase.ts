import crypto from "node:crypto";

import { and, eq } from "drizzle-orm";
import postgres from "postgres";

import { getDb } from "./client";
import {
  projectSupabaseConnections,
  projectSupabaseMigrations,
  type ProjectSupabaseConnection,
  type ProjectSupabaseMigration,
} from "./schema";

const ENCRYPTION_KEY_ENV = "SUPABASE_CONNECTION_ENCRYPTION_KEY";
const ENCRYPTION_VERSION = "v1";

export type SaveProjectSupabaseConnectionInput = {
  supabaseUrl: string;
  anonKey?: string;
  migrationDatabaseUrl?: string;
};

export type PublicProjectSupabaseConnection = {
  id: string;
  projectId: string;
  supabaseUrl: string;
  anonKeyPreview: string;
  hasMigrationDatabaseUrl: boolean;
  createdAt: Date;
  updatedAt: Date;
};

function previewSecret(value: string): string {
  return value.length <= 8 ? "saved" : `...${value.slice(-8)}`;
}

export type DiscoveredSupabaseMigration = {
  migrationName: string;
  sql: string;
};

function getEncryptionKey(): Buffer {
  const secret = process.env[ENCRYPTION_KEY_ENV]?.trim();
  if (!secret) {
    throw new Error(`${ENCRYPTION_KEY_ENV} is not set. Set it before saving or applying user Supabase migrations.`);
  }
  return crypto.createHash("sha256").update(secret).digest();
}

function encryptSecret(value: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    ENCRYPTION_VERSION,
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(":");
}

function decryptSecret(value: string): string {
  const [version, ivRaw, tagRaw, ciphertextRaw] = value.split(":");
  if (version !== ENCRYPTION_VERSION || !ivRaw || !tagRaw || !ciphertextRaw) {
    throw new Error("Unsupported encrypted Supabase connection format.");
  }
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    Buffer.from(ivRaw, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tagRaw, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextRaw, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

function redactSecretFromMessage(message: string, secret: string): string {
  return secret ? message.replaceAll(secret, "[redacted Supabase connection string]") : message;
}

export function checksumSupabaseMigration(sql: string): string {
  return crypto.createHash("sha256").update(sql).digest("hex");
}

export function toPublicProjectSupabaseConnection(
  connection: ProjectSupabaseConnection,
): PublicProjectSupabaseConnection {
  return {
    id: connection.id,
    projectId: connection.projectId,
    supabaseUrl: connection.supabaseUrl,
    anonKeyPreview: previewSecret(connection.anonKey),
    hasMigrationDatabaseUrl: connection.migrationDatabaseUrlEncrypted.length > 0,
    createdAt: connection.createdAt,
    updatedAt: connection.updatedAt,
  };
}

export async function testSupabaseMigrationDatabaseUrl(
  databaseUrl: string,
): Promise<void> {
  const sql = postgres(databaseUrl, {
    prepare: false,
    max: 1,
    connect_timeout: 5,
  });
  try {
    await sql`select 1`;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(redactSecretFromMessage(message, databaseUrl));
  } finally {
    await sql.end({ timeout: 5 });
  }
}

export async function getProjectSupabaseConnection(
  projectId: string,
): Promise<ProjectSupabaseConnection | undefined> {
  const db = getDb();
  return db.query.projectSupabaseConnections.findFirst({
    where: eq(projectSupabaseConnections.projectId, projectId),
  });
}

export async function saveProjectSupabaseConnection(
  projectId: string,
  input: SaveProjectSupabaseConnectionInput,
): Promise<ProjectSupabaseConnection> {
  const db = getDb();
  const existing = await getProjectSupabaseConnection(projectId);
  if (!existing && !input.migrationDatabaseUrl) {
    throw new Error("Postgres connection string is required for a new Supabase connection");
  }
  if (!existing && !input.anonKey) {
    throw new Error("Supabase anon key is required for a new Supabase connection");
  }
  const values = {
    projectId,
    supabaseUrl: input.supabaseUrl,
    anonKey: input.anonKey ?? existing?.anonKey ?? "",
    migrationDatabaseUrlEncrypted: input.migrationDatabaseUrl
      ? encryptSecret(input.migrationDatabaseUrl)
      : existing?.migrationDatabaseUrlEncrypted ?? "",
    updatedAt: new Date(),
  };

  if (existing) {
    const [connection] = await db
      .update(projectSupabaseConnections)
      .set(values)
      .where(eq(projectSupabaseConnections.id, existing.id))
      .returning();
    if (!connection) {
      throw new Error("Failed to update Supabase connection");
    }
    return connection;
  }

  const [connection] = await db
    .insert(projectSupabaseConnections)
    .values(values)
    .returning();
  if (!connection) {
    throw new Error("Failed to save Supabase connection");
  }
  return connection;
}

export async function deleteProjectSupabaseConnection(
  projectId: string,
): Promise<void> {
  const db = getDb();
  await db
    .delete(projectSupabaseConnections)
    .where(eq(projectSupabaseConnections.projectId, projectId));
}

export async function recordDiscoveredSupabaseMigrations(
  projectId: string,
  migrations: DiscoveredSupabaseMigration[],
): Promise<void> {
  if (migrations.length === 0) {
    return;
  }
  const connection = await getProjectSupabaseConnection(projectId);
  if (!connection) {
    return;
  }
  const db = getDb();

  for (const migration of migrations) {
    const checksum = checksumSupabaseMigration(migration.sql);
    const existing = await db.query.projectSupabaseMigrations.findFirst({
      where: and(
        eq(projectSupabaseMigrations.connectionId, connection.id),
        eq(projectSupabaseMigrations.migrationName, migration.migrationName),
      ),
    });

    if (!existing) {
      await db.insert(projectSupabaseMigrations).values({
        projectId,
        connectionId: connection.id,
        migrationName: migration.migrationName,
        checksum,
        sql: migration.sql,
        status: "pending",
      });
      continue;
    }

    if (existing.status === "pending" || existing.status === "failed") {
      await db
        .update(projectSupabaseMigrations)
        .set({ checksum, sql: migration.sql, status: "pending", error: null })
        .where(eq(projectSupabaseMigrations.id, existing.id));
    }
  }
}

export async function listProjectSupabaseMigrations(
  projectId: string,
): Promise<ProjectSupabaseMigration[]> {
  const db = getDb();
  return db.query.projectSupabaseMigrations.findMany({
    where: eq(projectSupabaseMigrations.projectId, projectId),
    orderBy: (table, { desc }) => [desc(table.createdAt)],
  });
}

export type ApplyProjectSupabaseMigrationResult =
  | { success: true; migration: ProjectSupabaseMigration }
  | { success: false; error: string; migration?: ProjectSupabaseMigration };

export async function applyProjectSupabaseMigration(
  projectId: string,
  migrationId: string,
): Promise<ApplyProjectSupabaseMigrationResult> {
  const db = getDb();
  const migration = await db.query.projectSupabaseMigrations.findFirst({
    where: and(
      eq(projectSupabaseMigrations.id, migrationId),
      eq(projectSupabaseMigrations.projectId, projectId),
    ),
  });
  if (!migration) {
    return { success: false, error: "Migration not found" };
  }
  if (migration.status === "applied") {
    return { success: true, migration };
  }

  const connection = await db.query.projectSupabaseConnections.findFirst({
    where: and(
      eq(projectSupabaseConnections.id, migration.connectionId),
      eq(projectSupabaseConnections.projectId, projectId),
    ),
  });
  if (!connection) {
    return { success: false, error: "Supabase connection not found", migration };
  }

  const [claimed] = await db
    .update(projectSupabaseMigrations)
    .set({ status: "applying", error: null })
    .where(
      and(
        eq(projectSupabaseMigrations.id, migration.id),
        eq(projectSupabaseMigrations.status, migration.status),
      ),
    )
    .returning();
  if (!claimed) {
    return { success: false, error: "Migration is already being applied" };
  }

  const migrationDatabaseUrl = decryptSecret(connection.migrationDatabaseUrlEncrypted);
  const target = postgres(migrationDatabaseUrl, {
    prepare: false,
    max: 1,
    connect_timeout: 10,
  });

  try {
    await target.begin(async (transaction) => {
      await transaction.unsafe(migration.sql);
    });
    const [applied] = await db
      .update(projectSupabaseMigrations)
      .set({ status: "applied", error: null, appliedAt: new Date() })
      .where(eq(projectSupabaseMigrations.id, migration.id))
      .returning();
    if (!applied) {
      throw new Error("Migration applied but failed to update local status");
    }
    return { success: true, migration: applied };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const safeMessage = redactSecretFromMessage(message, migrationDatabaseUrl);
    const [failed] = await db
      .update(projectSupabaseMigrations)
      .set({ status: "failed", error: safeMessage })
      .where(eq(projectSupabaseMigrations.id, migration.id))
      .returning();
    return { success: false, error: safeMessage, migration: failed ?? migration };
  } finally {
    await target.end({ timeout: 5 });
  }
}
