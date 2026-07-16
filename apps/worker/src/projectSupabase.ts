import path from "node:path";

import {
  getProjectSupabaseConnection,
  recordDiscoveredSupabaseMigrations,
  type DiscoveredSupabaseMigration,
  type ProjectSupabaseConnection,
} from "@atoms/db";
import {
  execInSandbox,
  PROJECT_DIR,
  readFileFromSandbox,
  writeFileToSandbox,
  type SandboxHandle,
} from "@atoms/sandbox";

const ENV_FILE_PATH = `${PROJECT_DIR}/.env.local`;
const MIGRATIONS_DIR = "supabase/migrations";
const MIGRATION_FILENAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.sql$/;

function escapeDotenvValue(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/\n/g, "\\n")}"`;
}

export async function loadProjectSupabaseConnection(
  projectId: string,
): Promise<ProjectSupabaseConnection | undefined> {
  return getProjectSupabaseConnection(projectId);
}

export function buildGeneratedAppSupabaseEnv(
  connection: ProjectSupabaseConnection | undefined,
): Record<string, string> {
  return {
    VITE_SUPABASE_URL: connection?.supabaseUrl ?? "",
    VITE_SUPABASE_ANON_KEY: connection?.anonKey ?? "",
  };
}

export async function writeGeneratedAppSupabaseEnvFile(
  handle: SandboxHandle,
  connection: ProjectSupabaseConnection | undefined,
): Promise<void> {
  const env = buildGeneratedAppSupabaseEnv(connection);
  const content = Object.entries(env)
    .map(([key, value]) => `${key}=${escapeDotenvValue(value)}`)
    .join("\n");
  await writeFileToSandbox(handle, ENV_FILE_PATH, `${content}\n`);
}

export async function discoverAndRecordSupabaseMigrations(
  handle: SandboxHandle,
  projectId: string,
): Promise<void> {
  const listing = await execInSandbox(
    handle,
    `if [ -d ${MIGRATIONS_DIR} ]; then find ${MIGRATIONS_DIR} -maxdepth 1 -type f -name '*.sql' -printf '%f\\n' | sort; fi`,
    { cwd: PROJECT_DIR },
  );
  if (listing.exitCode !== 0 || listing.stdout.trim().length === 0) {
    return;
  }

  const filenames = listing.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => MIGRATION_FILENAME_PATTERN.test(line));

  const migrations: DiscoveredSupabaseMigration[] = await Promise.all(
    filenames.map(async (filename) => ({
      migrationName: filename,
      sql: await readFileFromSandbox(handle, path.posix.join(PROJECT_DIR, MIGRATIONS_DIR, filename)),
    })),
  );

  await recordDiscoveredSupabaseMigrations(projectId, migrations);
}
