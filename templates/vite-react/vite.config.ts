import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Base path convention (PRD R1 / design.md D6): generated apps are always
// served from the platform's `/apps/{slug}/` sub-path, never their own
// sub-domain. `APP_BASE` is injected by the sandbox/build pipeline; the
// agent system prompt instructs the model not to modify this file.
const appBase = process.env.APP_BASE ?? "/";

export default defineConfig({
  base: appBase,
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    port: 3000,
    // The dev server is reached through the sandbox provider's public proxy
    // (E2B / CubeSandbox), which forwards a dynamic per-sandbox hostname as
    // the `Host` header -- never `localhost`. Vite's default host-check
    // would otherwise reject that request with a 403 (see packages/sandbox
    // M2 smoke test). The sandbox itself is the isolation boundary here, so
    // disabling the check is safe.
    allowedHosts: true,
  },
});
