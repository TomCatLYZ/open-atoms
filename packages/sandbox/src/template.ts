/**
 * Custom sandbox template: node20 + pnpm, with the `templates/vite-react`
 * dependency set pre-installed to warm pnpm's content-addressable store and
 * speed up per-project cold starts (implement.md M2 "沙箱模板" checklist
 * item).
 *
 * Built entirely through the `e2b` SDK's programmatic `Template` builder,
 * which uploads build instructions to E2B's remote build service -- no
 * local Docker daemon or `e2b` CLI required. Run it with:
 *
 *   pnpm --filter @atoms/sandbox build-template
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Template, defaultBuildLogger, type BuildInfo } from "e2b";

import { DEFAULT_TEMPLATE_NAME, getSandboxConnectionConfig } from "./config";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * pnpm version for the sandbox image. Pinned independently from the repo's
 * own `packageManager` field (pnpm 11.x) because that line requires Node
 * >=22.13, while the sandbox template runs Node 20 (design.md D3 / M2).
 */
const PNPM_VERSION = "10.34.5";

/** Where the template-warmup copy of `templates/vite-react` lives in the image. */
const TEMPLATE_WARMUP_DIR = "/home/user/template-warmup";

/** Resolves the local path to the `templates/vite-react` source template. */
export function resolveTemplateSourceDir(): string {
  return path.resolve(currentDir, "../../../templates/vite-react");
}

export type BuildSandboxTemplateOptions = {
  /** Template alias to publish under; defaults to `DEFAULT_TEMPLATE_NAME`. */
  name?: string;
  onLog?: (message: string) => void;
};

/**
 * Builds (or rebuilds) the custom sandbox template from
 * `templates/vite-react`.
 */
export async function buildSandboxTemplate(
  options: BuildSandboxTemplateOptions = {},
): Promise<BuildInfo> {
  const { apiKey, domain } = getSandboxConnectionConfig();
  const name = options.name ?? DEFAULT_TEMPLATE_NAME;
  const sourceDir = resolveTemplateSourceDir();

  const template = Template({
    fileContextPath: sourceDir,
    fileIgnorePatterns: ["node_modules/**", "dist/**", ".env"],
  })
    .fromNodeImage("20")
    // Install pnpm globally via npm rather than corepack: corepack's
    // "prepare" step doesn't reliably pin the version used by later `pnpm`
    // invocations (it re-resolved to a newer pnpm requiring Node >=22.13
    // during testing, which broke on this image's Node 20). `npm install -g`
    // symlinks into /usr/local/bin, which requires root.
    .runCmd(`npm install -g pnpm@${PNPM_VERSION}`, { user: "root" })
    // `copy` creates the destination directory owned by root when it
    // doesn't exist yet, which blocks `pnpm install` (as `user`) from
    // writing into it. Pre-create it owned by `user` first.
    .makeDir(TEMPLATE_WARMUP_DIR, { user: "user" })
    .copy(".", TEMPLATE_WARMUP_DIR, { user: "user" })
    .runCmd(`cd ${TEMPLATE_WARMUP_DIR} && pnpm install --prefer-offline`, { user: "user" })
    .setWorkdir("/home/user");

  return Template.build(template, {
    alias: name,
    apiKey,
    domain,
    onBuildLogs: options.onLog
      ? (entry) => options.onLog?.(entry.toString())
      : defaultBuildLogger(),
  });
}
