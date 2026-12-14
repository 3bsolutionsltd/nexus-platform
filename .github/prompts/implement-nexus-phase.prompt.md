---
description: "Implement the next verified Nexus Platform slice across Phases 1-6 and remaining production-readiness gaps"
name: "Implement Nexus Phase"
argument-hint: "Optional phase or capability (e.g. phase-1, phase-2-governance, phase-3-ui, phase-4-workers, phase-5-ha, phase-6-compliance)"
agent: "agent"
---

Use the `nexus-phased-delivery` skill to advance `C:\Users\DELL\nexus-platform` while keeping contracts, schemas, and worker manifests cleanly separated in `C:\Users\DELL\nexus-canon`.

## Execution Instructions

1. **Read current state first**:
   - Inspect `docs/production-readiness-checklist.md`, `docs/production-readiness-roadmap.md`, `docs/next-session-handoff.md`, `docs/operator-usage-guide.md`, and `docs/phase-1-slo-and-verification.md`.
   - Inspect recent commits or uncommitted workspace changes so no in-flight operational or deployment work is overwritten.

2. **Select exactly one complete, finishable slice**:
   - If the user specified a phase or capability (Phase 1 through Phase 6), target the first incomplete slice within that scope.
   - Otherwise, select the earliest incomplete slice across Phases 1-6 whose prerequisites exist locally or in the target environment.
   - If an item requires live cloud/infrastructure actions unavailable in the current shell (e.g., AWS Cognito token issuance, EC2 restart/backup execution, managed HA RDS provisioning), separate clearly what can be built and tested locally vs. what must be executed by the operator on the live host. Never leave a massive multi-phase build half-finished.

3. **Before editing**:
   - Inspect the owning runtime modules, PostgreSQL migrations (`migrations/`), Canon schemas/manifests, and nearest tests.
   - State the slice boundary, controlling code/schema path, and concrete verification check.

4. **Implement and test**:
   - Apply the smallest complete code, schema, configuration, or runbook increment.
   - Keep database migrations forward-only (`migrations/020_...` onward) and maintain fail-closed tenant/permission boundaries.
   - Add or extend focused tests covering normal execution, authorization denial, cross-tenant isolation, invalid inputs, and dependency unavailability.
   - Run the focused test immediately, then run:
     - `npm run check`
     - `npm test`
     - `npm run test:postgres` (when PostgreSQL is available)
     - `npm run validate:contract`
     - `npm run verify:vps`
     - `npm run release:check`
     - `npm audit --audit-level=high` (when packages change)

5. **Record verified status and report concisely**:
   - Update `docs/production-readiness-checklist.md` and `docs/next-session-handoff.md` only with verified facts, exact test counts, migration numbers, and remaining blockers.
   - Never commit credentials, bearer tokens, `.env` files, or unverified production claims.
   - End with a short summary: active phase & slice, files changed, validation commands & outcomes, remaining gap/live operator step, and the recommended next slice.
