/**
 * @atoms/sandbox - E2B protocol sandbox adapter.
 *
 * Wraps the `e2b` SDK to provide create/resume/exec/readFile/writeFile/
 * exposePort/destroy operations for agent runs (implement.md M2), plus
 * project snapshot persistence against object storage and a custom
 * pre-warmed sandbox template.
 *
 * The base URL is swappable (`E2B_BASE_URL`, see `config.ts`) to point this
 * whole package at a self-hosted E2B-protocol-compatible deployment such as
 * CubeSandbox (design.md D3), without any other code changes.
 */

export * from "./config";
export * from "./client";
export * from "./storage";
export * from "./deployments";
export * from "./snapshot";
export * from "./template";
