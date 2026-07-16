# Modernize interface and project publishing

## Goal

Modernize the Atoms application experience while improving visibility during
agent-run startup, allowing owners to edit project files, and adding a public
directory of successfully published user projects.

## Background / Known Context

* The application is a Next.js 16 App Router application using React 19,
  Tailwind CSS, Base UI/shadcn components, Supabase Auth/Postgres, BullMQ, and
  an E2B-backed worker.
* The project workbench has a chat pane plus Preview and Code tabs. The Code
  tab currently retrieves the latest snapshot through explicitly read-only
  file-tree and file-content endpoints.
* Agent runs are queued through BullMQ. The browser opens an SSE stream after
  creating the run, but the worker's first persisted run event is currently
  emitted only after sandbox setup and dependency installation, which makes
  an otherwise connected stream appear inactive on a first run.
* Published apps are already served publicly at `/apps/{slug}/`. A successful
  deployment is recorded in `deployments` with status `published`; there is
  no discovery page for all published projects yet.

## Decisions

* The new directory is publicly accessible to all visitors and lists only
  projects with a successful published deployment.
* Code changes are committed through an explicit Save action, with clear
  saving, saved, and error states; typing alone does not alter project source.
* Editing applies to text files from the latest project snapshot and should
  update the project source used by future agent runs and publishes.
* The visual refresh should retain the existing application workflows and
  accessibility baseline, rather than replacing the product architecture.

## Open Questions

* None.

## Requirements

* Refresh the visual design of the shared navigation, project list, and
  workbench to feel contemporary, clear, and productive across desktop and
  mobile viewports.
* Use a persistent desktop sidebar for primary navigation, with a compact
  mobile equivalent; make the public Explore directory the default entry
  route for both anonymous and authenticated visitors.
* Allow users to collapse the desktop sidebar to an icon-only rail without
  reducing the usable content area.
* Show immediate, meaningful progress for a newly submitted agent request
  while it is queued and initializing, before normal SSE tool/thinking events
  arrive.
* Let a project owner edit eligible text files from the Code tab, save safely,
  and see saved content reflected by subsequent workbench actions and publish
  operations.
* Add a public project discovery page showing currently published projects
  from all users, with links to the public published application.

## Acceptance Criteria

* [ ] Main navigation, projects page, and workbench use a cohesive modern,
  responsive interface without clipping or overlapping controls.
* [ ] Desktop primary navigation renders in a sidebar, mobile navigation
  remains usable, and `/` redirects to `/explore`.
* [ ] The desktop sidebar can be toggled between labelled and icon-only
  states, with the content area resizing accordingly.
* [ ] Submitting the first message immediately presents a queued/initializing
  state; the SSE timeline receives an early durable run event before lengthy
  sandbox preparation completes.
* [ ] An owner can modify and save a supported text file in the Code tab, and
  validation/authorization prevent invalid paths or unauthorized writes.
* [ ] The published-project directory is publicly available at a stable route,
  lists only successfully published projects, and links each entry to its
  public app URL.
* [ ] Relevant tests, lint, typecheck, and build verification pass.

## Definition of Done

* Tests added or updated for changed server and UI behavior.
* Lint, typecheck, and relevant test suites pass.
* Documentation/implementation artifacts reflect final behavior.
* Rollback is possible by reverting the application changes and any migration.

## Out of Scope

* Full collaborative editing, version history, or arbitrary binary-file
  editing.
* A social profile system or comments/likes for published projects.
