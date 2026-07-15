"use client";

import { useEffect, useState } from "react";
import type { HighlighterCore, LanguageInput } from "shiki/core";

/**
 * Maps a file extension to a Shiki language id (design.md §6). Anything not
 * in this table (or with no extension) falls back to `undefined`, which
 * skips highlighting entirely and renders plain text -- this is a small,
 * curated table of the file types this repo's sandboxed projects are
 * expected to contain, not an attempt to cover every language Shiki bundles.
 *
 * Every value here must have a matching entry in `LANGUAGE_LOADERS` below --
 * that's what actually fetches the grammar (see the doc comment there for
 * why this can't just be `shiki`'s "all languages" bundle).
 */
const EXTENSION_TO_LANGUAGE: Record<string, string> = {
  ts: "typescript",
  tsx: "tsx",
  js: "javascript",
  jsx: "jsx",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  md: "markdown",
  mdx: "markdown",
  css: "css",
  html: "html",
  py: "python",
  sh: "bash",
  bash: "bash",
  yaml: "yaml",
  yml: "yaml",
};

/**
 * Per-language dynamic imports of Shiki's fine-grained per-grammar modules
 * (`shiki/langs/<id>.mjs`), keyed by the same language ids `EXTENSION_TO_
 * LANGUAGE` produces.
 *
 * Deliberately NOT `import("shiki")` (the package's default entrypoint):
 * that resolves to `shiki`'s "bundle-full" build, which unconditionally
 * bundles *every* supported language's grammar plus the WASM oniguruma
 * engine as static top-level imports -- passing `engine:
 * createJavaScriptRegexEngine()` only changes which engine runs at runtime,
 * it does not stop the oniguruma/WASM engine code or the other 100+
 * languages from being pulled into this chunk. Importing each language
 * grammar module individually (Shiki's documented "fine-grained bundle",
 * https://shiki.style/guide/bundles#fine-grained-bundle) is what actually
 * keeps a given file's highlight request from downloading grammars it never
 * uses (design.md §6/§8: "语言包按需动态加载...不在首屏一次性引入所有语言 grammar").
 */
const LANGUAGE_LOADERS: Record<string, () => Promise<LanguageInput>> = {
  typescript: () => import("shiki/langs/typescript.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  bash: () => import("shiki/langs/bash.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
};

const THEME = "github-light";

function languageForPath(path: string): string | undefined {
  const segments = path.split(".");
  if (segments.length < 2) {
    return undefined;
  }
  const extension = segments[segments.length - 1]?.toLowerCase();
  return extension ? EXTENSION_TO_LANGUAGE[extension] : undefined;
}

/**
 * Loads (or reuses) the shared singleton highlighter core with `language`'s
 * grammar merged in. `shiki/core`'s exported `getSingletonHighlighterCore`
 * is itself already a module-scoped singleton (repeated dynamic `import(
 * "shiki/core")` calls resolve to the same cached module instance, so its
 * internal highlighter is created once and each subsequent call just merges
 * in any newly-requested language/theme) -- so switching between e.g. two
 * `.ts` files only fetches the `typescript` grammar once, and this helper
 * doesn't need its own caching layer on top of that.
 */
async function getHighlighterCore(language: string): Promise<HighlighterCore> {
  const [{ getSingletonHighlighterCore }, { createJavaScriptRegexEngine }, langModule] =
    await Promise.all([
      import("shiki/core"),
      // Pure-JS regex engine (design.md §6/§8): no WASM/oniguruma native
      // dependency, so this runs anywhere plain JS can.
      import("shiki/engine/javascript"),
      LANGUAGE_LOADERS[language]!(),
    ]);

  return getSingletonHighlighterCore({
    engine: createJavaScriptRegexEngine(),
    themes: [import("shiki/themes/github-light.mjs")],
    langs: [langModule],
  });
}

type CodeViewerProps = {
  path: string;
  content: string | undefined;
};

/**
 * Shiki-highlighted file content viewer (design.md §6). Renders the plain
 * `whitespace-pre-wrap` `<pre>` fallback immediately -- while `content` is
 * still loading, while the highlighted HTML for the current
 * `[path, content]` hasn't resolved yet, for extensions with no language
 * mapping, and if `codeToHtml` throws for any reason -- so there's never a
 * layout break or a crash, just a graceful step down to plain text.
 *
 * Uses a single fixed theme (`github-light`): the rest of the app has no
 * dark-mode toggle wired up beyond the `.dark` CSS variables in
 * globals.css, so a light/dark Shiki theme switch would be over-engineering
 * for now (design.md §6, §8).
 */
export function CodeViewer({ path, content }: CodeViewerProps) {
  const [highlightedHtml, setHighlightedHtml] = useState<string | undefined>(undefined);

  useEffect(() => {
    // Resets the previous file's highlighted markup as soon as `path`/
    // `content` change, so switching files never briefly shows a stale
    // file's highlighted HTML while the new one is (re-)highlighting --
    // falls back to the plain <pre> below until the new highlight resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional reset keyed on the `[path, content]` effect deps, mirrors the async re-fetch pattern in workbench-view.tsx.
    setHighlightedHtml(undefined);

    if (content === undefined) {
      return;
    }

    const maybeLanguage = languageForPath(path);
    if (!maybeLanguage) {
      return;
    }
    // Narrowed once here; re-bound to a variable whose type is `string`
    // (not `string | undefined`) so the nested `highlight()` closure below
    // -- which TypeScript doesn't narrow across function boundaries even
    // for a `const` -- doesn't need its own redundant guard/assertion.
    const language: string = maybeLanguage;

    let cancelled = false;

    async function highlight() {
      try {
        const highlighter = await getHighlighterCore(language);
        const html = highlighter.codeToHtml(content as string, { lang: language, theme: THEME });
        if (!cancelled) {
          setHighlightedHtml(html);
        }
      } catch {
        // Unsupported language / highlighter failure: fall back to the
        // plain <pre> below by leaving `highlightedHtml` unset.
        if (!cancelled) {
          setHighlightedHtml(undefined);
        }
      }
    }

    void highlight();

    return () => {
      cancelled = true;
    };
  }, [path, content]);

  if (highlightedHtml) {
    return (
      <div
        className="overflow-x-auto text-xs [&_pre]:!bg-transparent [&_pre]:whitespace-pre-wrap [&_pre]:break-words"
        // Safe: `highlightedHtml` is Shiki's own generated markup from
        // tokenizing `content` (the fetched file's text), never raw user
        // input echoed back untokenized.
        dangerouslySetInnerHTML={{ __html: highlightedHtml }}
      />
    );
  }

  return <pre className="whitespace-pre-wrap text-xs">{content ?? "Loading…"}</pre>;
}
