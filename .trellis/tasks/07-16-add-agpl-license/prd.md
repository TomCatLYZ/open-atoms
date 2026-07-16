# Add AGPL-3.0 license

## Goal

Publish a clear repository-wide GNU Affero General Public License version 3
(AGPL-3.0-only) so downstream users understand their redistribution and
network-use obligations.

## Background / Known Context

- The repository is a private pnpm monorepo with no existing `LICENSE`,
  `COPYING`, or package-level license declarations.
- The project owner selected AGPL for this repository.

## Assumptions

- The root package metadata is the authoritative package manifest for the
  monorepo; individual workspace packages are not separately licensed here.

## Requirements

- Add the unmodified GNU Affero General Public License, version 3, text as
  the root `LICENSE` file.
- Declare the SPDX identifier `AGPL-3.0-only` in the root `package.json`.
- State the project license in the README and link to the root license file.

## Acceptance Criteria

- [ ] A root `LICENSE` contains the complete GNU AGPL v3 legal text.
- [ ] Root package metadata declares `"license": "AGPL-3.0-only"`.
- [ ] README identifies AGPL-3.0-only as the repository license and links to
      `LICENSE`.
- [ ] Repository validation relevant to the changed JSON and Markdown files
      passes.

## Out of Scope

- Adding separate licenses to individual workspace packages.
- Copyright assignment, contributor license agreements, or legal advice.

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- Lightweight tasks can remain PRD-only.
- For complex tasks, add `design.md` for technical design and `implement.md` for execution planning before `task.py start`.
