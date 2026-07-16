# Technical Design

## Scope and Boundaries

The change is confined to `apps/web`, with a small snapshot-storage helper
where needed. It does not change the agent model protocol, deployment object
format, or authentication provider.

## Modern Interface

* Establish a restrained, high-contrast product shell: compact brand header,
  clear primary navigation, consistent command buttons, and a neutral surface
  system with a single blue accent. On desktop the primary navigation is a
  persistent, user-collapsible sidebar; on mobile it collapses into a compact
  top bar. The collapsed desktop rail preserves icon access and expands the
  main content area.
* Update the projects page into an efficient project dashboard with a clear
  empty state, project metadata, and direct actions.
* Rework the workbench as a practical application-builder surface: project
  context and publish state in the header, a readable conversation timeline,
  and stable Preview/Code controls. Responsive layouts collapse predictably
  without hiding essential actions.
* Use existing shadcn/Base UI primitives and Lucide icons. Do not add a new
  visual component library.

## Immediate Agent Progress

1. When a message is accepted, the client immediately sets the run to queued
   and renders a labelled status in the live timeline.
2. At the beginning of worker execution, before sandbox lifecycle and
   dependency work, it persists an early `thought` run event describing the
   initialization phase. The existing event recorder publishes the event to
   Redis, so connected SSE clients receive it normally and reconnecting
   clients replay it from Postgres.
3. Additional lifecycle updates are represented by the normal tool/thinking
   events; no parallel client polling channel is introduced.

## Source Editing

The snapshot tarball remains the authoritative source between runs.

1. The Code tab turns the selected editable text file into a controlled
   editor with an explicit Save command and a dirty/saving/error indicator.
2. `PUT /api/projects/[slug]/files/content` authenticates the owner, validates
   the relative path and text payload, rejects a save while an agent run is
   queued/running/waiting, and rewrites that one file inside the latest
   snapshot before uploading the replacement tarball.
3. A successful save updates the project timestamp and clears the recorded
   active sandbox id. Future runs and publishes therefore restore the edited
   snapshot instead of resuming an in-memory sandbox whose filesystem predates
   the edit. The old sandbox expires under the existing E2B idle timeout.
4. The endpoint rejects traversal, unsupported/oversized/binary files, and
   projects without a captured snapshot. It never exposes snapshot internals
   to non-owners.

This avoids a race where a running agent captures an older sandbox after a
manual save, while preserving the existing reusable-sandbox optimization for
normal non-editing runs.

## Public Projects Directory

* Add a public `/explore` page, excluded from auth middleware.
* A server-side query returns projects for which at least one deployment has
  reached `published`, ordered by recent project activity. It returns only
  presentation-safe project fields and the public `/apps/{slug}/` link.
* The page does not expose owner ids, source, private messages, run history,
  deployment storage prefixes, or drafts. It remains public even when the
  visitor has no Supabase session.
* `/` redirects to `/explore` so discovery is the default first screen for
  every visitor; signed-in users can reach their workspace through the sidebar.

## Rollout / Rollback

No database migration is needed. Existing snapshots and deployments work
unchanged. Reverting the application code removes the new UI and write route;
already-edited snapshots remain valid source tarballs and published apps
remain served through the existing route.
