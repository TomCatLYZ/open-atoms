import { describe, expect, it } from "vitest";

import { saveProjectSupabaseConnectionInputSchema } from "./validation";

describe("saveProjectSupabaseConnectionInputSchema", () => {
  it("accepts a valid Supabase connection payload", () => {
    const result = saveProjectSupabaseConnectionInputSchema.safeParse({
      supabaseUrl: "https://example.supabase.co",
      anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
      migrationDatabaseUrl: "postgresql://postgres.example:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
    });

    expect(result.success).toBe(true);
  });

  it("allows blank rotated credentials so existing saved secrets can be preserved", () => {
    const result = saveProjectSupabaseConnectionInputSchema.safeParse({
      supabaseUrl: "https://example.supabase.co",
      anonKey: "",
      migrationDatabaseUrl: "",
    });

    expect(result.success).toBe(true);
    if (result.success === true) {
      expect(result.data.anonKey).toBeUndefined();
      expect(result.data.migrationDatabaseUrl).toBeUndefined();
    }
  });

  it("rejects non-HTTPS Supabase URLs", () => {
    const result = saveProjectSupabaseConnectionInputSchema.safeParse({
      supabaseUrl: "http://example.supabase.co",
      anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
      migrationDatabaseUrl: "postgresql://postgres.example:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
    });

    expect(result.success).toBe(false);
  });

  it("rejects non-Postgres migration connection strings", () => {
    const result = saveProjectSupabaseConnectionInputSchema.safeParse({
      supabaseUrl: "https://example.supabase.co",
      anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
      migrationDatabaseUrl: "https://example.supabase.co",
    });

    expect(result.success).toBe(false);
  });
});
