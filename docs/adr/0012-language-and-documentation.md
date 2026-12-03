# ADR 0012 — English for code, specs and docs

- Status: Accepted
- Date: 2026-12-03

## Context

Planning discussions happen in Sinhala, but the artifacts are consumed by
developers and coding agents.

## Decision

- Code, comments, OpenSpec artifacts, ADRs and the user guide are written in English.
- The v1 UI is English; strings are kept in one module per page so a Sinhala
  translation can be added later without refactoring.
- Sinhala **content** (subtitles, file names) is first-class everywhere.

## Consequences

- A Sinhala version of the user guide can be added later as `docs/user-guide.si.md`.
