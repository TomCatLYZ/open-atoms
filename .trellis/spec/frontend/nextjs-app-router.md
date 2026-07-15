# apps/web Actual Stack (Next.js App Router) — atoms project

> The rest of this `frontend/` directory is a generic **Cloudflare Workers + React Router v7 + Vite** template that does **not** describe `apps/web` in this repo. This file is the accurate reference for `apps/web`; prefer it over `index.md` / `directory-structure.md` / `components.md`'s route-registration section whenever they conflict. (Same pattern as `../backend/index.md`'s disclaimer for the Cloudflare Workers backend template.)

## 1. Actual Stack

| Concern | This repo (`apps/web`) | NOT this |
|---|---|---|
| Framework | Next.js 16 (App Router, `src/app/`) | React Router v7 |
| Routing | File-system routes under `src/app/**/page.tsx`, `route.ts` for API handlers | Explicit `routes.ts` config |
| UI library | React 19 | — |
| Styling | Tailwind CSS v4 (`@tailwindcss/postcss`) | — |
| Component primitives | shadcn/ui, `components.json` `"style": "base-nova"` → generated components (`dialog.tsx`, `dropdown-menu.tsx`, `collapsible.tsx`, ...) are built on **`@base-ui/react`**, not Radix | `@radix-ui/react-*` |
| DB | Drizzle ORM 0.45 + `node-postgres`, direct Supabase Postgres connection (`packages/db`) | Cloudflare D1 / edge SQLite |
| Auth | Supabase Auth (`@supabase/ssr` + `@supabase/supabase-js`) | Better Auth |
| Markdown rendering | `react-markdown` + `remark-gfm` | — |
| Syntax highlighting | `shiki` (v4+, fine-grained bundle — see §3) | `react-syntax-highlighter` / `prism` |
| Tests | Vitest + `@testing-library/react` + jsdom (`apps/web/vitest.config.ts`), run via `pnpm --filter @atoms/web test` or repo-root `pnpm test` | Jest |

Icon library: `lucide-react` (matches `components.json`'s `"iconLibrary": "lucide"` — this part is consistent with the generic template).

## 2. Base UI, not Radix — read `data-*` attributes correctly

`npx shadcn add <component>` in this repo generates Base UI-backed components (`@base-ui/react/<component>`), confirmed via `components.json`'s `"style": "base-nova"`. This matters for state-driven styling:

```tsx
// Base UI (this repo): open/closed state is `data-open` / `data-closed`
<ChevronDownIcon className="group-data-open:rotate-180" />

// Radix (generic shadcn template elsewhere): would be `data-state="open"`/`"closed"`
// <ChevronDownIcon className="group-data-[state=open]:rotate-180" />  -- WRONG here
```

Don't copy Radix-era shadcn examples (from docs, older templates, or other projects) verbatim — check the actual generated component file's `data-*` usage before writing CSS selectors against it.

### Uncontrolled Collapsible gotcha

`defaultOpen` on `@base-ui/react`'s `Collapsible` (like Radix's) seeds the *initial* open state once, at mount — it is not a controlled prop. Passing a value that changes across re-renders on the same component instance (e.g. `defaultOpen={isRunActive}` where `isRunActive` flips as a run finishes) triggers a console warning ("changing the default open state of an uncontrolled Collapsible after being initialized") and does nothing — the component keeps whatever open/closed state it already had. If the intent is "open now, but let this same instance be closed by default on some later condition," either:
- pass a value that's provably stable for the lifetime of that component instance (e.g. always `true`, if the slot only ever mounts when the condition was true), or
- use the controlled `open`/`onOpenChange` props instead of `defaultOpen`.

See `apps/web/src/modules/workbench/components/chat-panel.tsx`'s live-run `RunStepTimeline` usage for a worked example (`.trellis/tasks/07-15-sse-thinking-display-optimize/`).

## 3. Shiki: use the fine-grained bundle, never the bare `"shiki"` import

`import { codeToHtml } from "shiki"` resolves to Shiki's `bundle-full` build, which statically imports **every** bundled language grammar plus the oniguruma-WASM engine as top-level imports — this happens regardless of which `engine` option you pass at call time (the `engine` option only picks which engine runs, it doesn't change what got bundled into the chunk). This silently bloats any client bundle that imports it.

**Correct pattern** (see `apps/web/src/modules/workbench/components/code-viewer.tsx`):

```ts
import { getSingletonHighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
// then per-language / per-theme, dynamically, only for what's actually being rendered:
const lang = await import(`shiki/langs/${languageId}.mjs`);
const theme = await import("shiki/themes/github-light.mjs");
```

This only fetches the grammar for the language actually being viewed, and never pulls in the WASM engine.

## 4. Event-stream step-grouping assumption (workbench chat)

`apps/web/src/modules/workbench/lib/group-run-events.ts`'s `groupRunEvents()` pairs each `tool_use` event with the next `tool_result` event **by FIFO queue order**, because `RunEventMessage` payloads carry no shared call-id (see `packages/shared/src/queue.ts`/`types.ts`). This is only correct if a single agent run never has more than one in-flight (unpaired) `tool_use` at a time. Confirmed true today by reading `apps/worker/src/processRun.ts`'s `onToolCall` (awaits `tool_use` then `tool_result` recording sequentially before the next tool call can start) — but `apps/worker/src/runEvents.ts`'s own `createRunEventRecorder` doc comment explicitly anticipates concurrent callers being possible in the future. **If the worker's tool-execution model ever becomes concurrent (parallel tool calls within one turn), this FIFO pairing will silently mis-attach results to the wrong call.** Before changing `processRun.ts`'s tool-dispatch loop to allow concurrency, either add a stable per-call correlation id to the `tool_use`/`tool_result` payloads, or revisit `group-run-events.ts`'s pairing algorithm first.
