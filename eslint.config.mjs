import baseConfig from "./eslint.config.node.mjs";

// Root-level config: only lints `scripts/` (implement.md M6's `scripts/e2e.ts`).
// Every workspace package (apps/*, packages/*) has its own eslint.config.mjs.
export default baseConfig;
