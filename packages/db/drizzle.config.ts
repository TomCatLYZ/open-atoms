import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

// drizzle-kit runs in Node, not through Vite/Next.js, so environment
// variables must be loaded explicitly via dotenv (see .trellis spec
// backend/environment.md - "Pitfall 2: drizzle-kit Runs in Node").
config({ path: "../../.env" });

export default defineConfig({
  out: "./drizzle",
  schema: "./src/schema.ts",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "",
  },
});
