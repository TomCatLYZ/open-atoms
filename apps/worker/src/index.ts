/**
 * @atoms/worker entrypoint: starts the BullMQ agent-run worker (implement.md
 * M3) and keeps the process alive, shutting down gracefully on SIGINT/SIGTERM.
 *
 * Run with: `pnpm --filter @atoms/worker dev`
 */
import { config } from "dotenv";

// Plain Node process (via tsx), not Next.js -- load the monorepo's shared
// root `.env` explicitly (see `packages/sandbox/scripts/smoke.ts` for the
// same convention). Path is relative to this package's root.
config({ path: "../../.env" });

const { startAgentRunWorker } = await import("./runWorker");

function main(): void {
  const { close } = startAgentRunWorker();
  console.log("[worker] agent-run worker started");

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[worker] received ${signal}, shutting down...`);
    close()
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        console.error("[worker] error during shutdown:", error);
        process.exit(1);
      });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main();
