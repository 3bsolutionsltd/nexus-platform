---
name: nexus-production-readiness
description: "Use when continuing Nexus Platform production-readiness work, updating the readiness roadmap or session handoff, implementing the next unchecked shared-engine slice, or validating runtime changes against the Canon/runtime boundary."
argument-hint: "Choose the next unchecked readiness slice"
user-invocable: true
---

# Nexus Production Readiness

## Purpose

Execute one focused increment of the Nexus Platform runtime roadmap while keeping the Canon repository as the contract and governance source of truth.

## Scope

- Runtime implementation belongs in `C:\Users\DELL\nexus-platform`.
- Contracts, schemas, worker manifests, and governance rules belong in `C:\Users\DELL\nexus-canon`.
- Do not move runtime implementation into the Canon repository.
- Preserve tenant isolation, authorization, auditability, and explicit provider boundaries.

## Procedure

1. Read `docs/production-readiness-roadmap.md` and `docs/next-session-handoff.md`.
2. Select the first unchecked item that has a concrete local implementation surface.
3. Read the nearest owning source module, neighboring tests, and relevant Canon contract before editing.
4. State one falsifiable local hypothesis and the cheapest focused check that could disprove it.
5. Make the smallest complete implementation increment.
6. Add or update focused tests for success, failure, tenant isolation, and persistence where applicable.
7. Run the narrow validation immediately after the first substantive edit.
8. Apply and validate PostgreSQL migrations when durable behavior changes.
9. Run the complete applicable validation set:
   - `npm run check`
   - `npm test`
   - `npm run test:postgres`
   - `npm run certify:amis`
   - `npm run release:check`
   - `npm audit --audit-level=high`
10. Update `docs/production-readiness-roadmap.md`, `docs/next-session-handoff.md`, and `docs/production-readiness-checklist.md` with verified facts only. Check only the exact capability covered by the completed evidence; keep distributed or production-grade capabilities unchecked until they have distributed tests and deployment evidence.

## Required Evidence

For each completed slice, record:

- Source modules changed.
- Migration number, if any.
- Focused behavior covered by tests.
- Runtime test count and PostgreSQL test result.
- Remaining limitations, especially in-process versus distributed behavior.

## Safety Rules

- Never claim the whole platform is production-ready from a reference slice.
- Never commit credentials or place secrets in documentation.
- Do not silently change public APIs; update all call sites and tests when an API becomes asynchronous.
- Prefer deterministic clocks, bounded retries, and injectable adapters in tests.
- Do not broaden the change into unrelated refactoring.
