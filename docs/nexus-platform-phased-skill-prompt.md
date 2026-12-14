diff --git a/.github/prompts/implement-nexus-phase.prompt.md b/.github/prompts/implement-nexus-phase.prompt.md
new file mode 100644
index 0000000..20e9b06
--- /dev/null
+++ b/.github/prompts/implement-nexus-phase.prompt.md
@@ -0,0 +1,41 @@
+---
+description: "Implement the next verified Nexus Platform slice across Phases 1-6 and remaining production-readiness gaps"
+name: "Implement Nexus Phase"
+argument-hint: "Optional phase or capability (e.g. phase-1, phase-2-governance, phase-3-ui, phase-4-workers, phase-5-ha, phase-6-compliance)"
+agent: "agent"
+---
+
+Use the `nexus-phased-delivery` skill to advance `C:\Users\DELL\nexus-platform` while keeping contracts, schemas, and worker manifests cleanly separated in `C:\Users\DELL\nexus-canon`.
+
+## Execution Instructions
+
+1. **Read current state first**:
+   - Inspect `docs/production-readiness-checklist.md`, `docs/production-readiness-roadmap.md`, `docs/next-session-handoff.md`, `docs/operator-usage-guide.md`, and `docs/phase-1-slo-and-verification.md`.
+   - Inspect recent commits or uncommitted workspace changes so no in-flight operational or deployment work is overwritten.
+
+2. **Select exactly one complete, finishable slice**:
+   - If the user specified a phase or capability (Phase 1 through Phase 6), target the first incomplete slice within that scope.
+   - Otherwise, select the earliest incomplete slice across Phases 1-6 whose prerequisites exist locally or in the target environment.
+   - If an item requires live cloud/infrastructure actions unavailable in the current shell (e.g., AWS Cognito token issuance, EC2 restart/backup execution, managed HA RDS provisioning), separate clearly what can be built and tested locally vs. what must be executed by the operator on the live host. Never leave a massive multi-phase build half-finished.
+
+3. **Before editing**:
+   - Inspect the owning runtime modules, PostgreSQL migrations (`migrations/`), Canon schemas/manifests, and nearest tests.
+   - State the slice boundary, controlling code/schema path, and concrete verification check.
+
+4. **Implement and test**:
+   - Apply the smallest complete code, schema, configuration, or runbook increment.
+   - Keep database migrations forward-only (`migrations/020_...` onward) and maintain fail-closed tenant/permission boundaries.
+   - Add or extend focused tests covering normal execution, authorization denial, cross-tenant isolation, invalid inputs, and dependency unavailability.
+   - Run the focused test immediately, then run:
+     - `npm run check`
+     - `npm test`
+     - `npm run test:postgres` (when PostgreSQL is available)
+     - `npm run validate:contract`
+     - `npm run verify:vps`
+     - `npm run release:check`
+     - `npm audit --audit-level=high` (when packages change)
+
+5. **Record verified status and report concisely**:
+   - Update `docs/production-readiness-checklist.md` and `docs/next-session-handoff.md` only with verified facts, exact test counts, migration numbers, and remaining blockers.
+   - Never commit credentials, bearer tokens, `.env` files, or unverified production claims.
+   - End with a short summary: active phase & slice, files changed, validation commands & outcomes, remaining gap/live operator step, and the recommended next slice.
diff --git a/.github/skills/nexus-phased-delivery/SKILL.md b/.github/skills/nexus-phased-delivery/SKILL.md
new file mode 100644
index 0000000..2b9b644
--- /dev/null
+++ b/.github/skills/nexus-phased-delivery/SKILL.md
@@ -0,0 +1,87 @@
+---
+name: nexus-phased-delivery
+description: "Deliver remaining Nexus Platform phases (Phases 1-6) and readiness gaps in small, verified, cost-aware increments while preserving the Canon/runtime boundary"
+argument-hint: "Target phase or capability (e.g. phase-1, phase-2-governance, phase-3-ui, phase-4-workers, phase-5-resilience, phase-6-compliance)"
+user-invocable: true
+disable-model-invocation: true
+---
+
+# Nexus Phased Delivery (Phases 1-6)
+
+Use this skill to move `nexus-platform` methodically from the deployed **Digital Registrar** AWS reference slice (`DW-AMIS-REGISTRAR-01`) through all six operational and platform expansion phases without breaking production guarantees or exhausting time/compute credits mid-slice.
+
+## Core Principles
+
+1. **Canon vs. Runtime Separation**: Keep contracts, OpenAPI specs, JSON Schemas, role catalogs, and worker manifests in the sibling `nexus-canon` repository. Keep executable logic, migrations, and adapters in `nexus-platform`. Update `nexus-canon` and release-pin `NEXUS_CANON_RELEASE` before expecting runtime support for new contracts.
+2. **One Complete Increment at a Time**: Never attempt a sprawling multi-phase rewrite in one session. Pick **one** self-contained vertical slice with a clear definition of done, finish it cleanly, and leave the repository deployable.
+3. **Local-First & Credit-Conscious Execution**: Validate logic, migrations, security boundaries, and UI flows locally (`node --test`, Docker Compose PostgreSQL, contract checks) before triggering cloud provisioning or paid services. Reuse existing AWS Cognito/EC2/PostgreSQL resources throughout Phase 1 and Phase 2 unless infrastructure expansion is explicitly approved.
+4. **Fail-Closed & Tenant-Isolated by Default**: Every new endpoint, store, workflow, or admin action must enforce verified authentication, least-privilege permissions, tenant isolation (`TNT-XXXXXXXX`), and generic error payloads without leaking secrets or internal stack details.
+5. **Truthful Evidence Only**: Never check off live deployment, monitoring, backup/restore, multi-instance, or managed HA items based solely on local unit tests or static templates.
+
+---
+
+## Master 6-Phase Blueprint
+
+### Phase 1 — Finish the Current Operational Slice (`DW-AMIS-REGISTRAR-01`)
+Close remaining live gaps on the deployed single-node AWS/VPS instance:
+- Verify `nexus:execution:read` with separate Cognito dispatch and audit-reader tokens (`npm run verify:live-audit`), confirming `403` least-privilege denial and `404` cross-tenant isolation.
+- Run and record application + PostgreSQL restart recovery tests (`/ready` -> `503` during DB outage -> `200` on recovery + post-restart audit read).
+- Confirm an automated systemd-timer `pg_dump --format=custom` off-host backup and isolated `pg_restore` verification.
+- Enable host/container monitoring and Prometheus alerts (`deploy/vps/prometheus-alerts.yml`).
+- Finalize initial availability, p95 latency, error-rate, backup, RPO, and RTO objectives with **measured** results logged in `docs/phase-1-slo-and-verification.md`.
+
+### Phase 2 — Organization-Grade Governance
+Replace static `NEXUS_AUTHORIZATION_REGISTRY` JSON configuration with multi-institution, database-backed governance:
+- Organization and tenant onboarding lifecycle (`development`, `pilot`, `production` environment separation).
+- Institution and department hierarchy linked cleanly to `tenant_id` and `institution_id`.
+- Accountable human-owner and Digital Worker assignment tables + PostgreSQL migrations (`020+`).
+- Tenant-scoped role and permission administration (`nexus:role:*` & Canon catalog validation).
+- Immutable audit trail for every authorization/assignment mutation (actor, reason, timestamp, trace ID).
+- External authorization-provider service contract, caching/failover behavior, and fail-closed circuit guards.
+
+### Phase 3 — Organization-Facing Product Experience
+Turn the secured runtime API into a safe operational portal over Phase 2 APIs:
+- OIDC/Cognito-authenticated organization administration portal (zero static API secrets in client bundles).
+- Guided tenant onboarding, user/human-owner management, and service-account/API-key lifecycle screens.
+- Digital Worker catalog, version visibility, and governed work submission forms.
+- Human approval and escalation queues for low-confidence or policy-flagged executions.
+- Searchable tenant-scoped execution history, audit & compliance report exports, and bounded retry/recovery controls.
+- Operator notifications and tenant usage/quota visibility.
+
+### Phase 4 — Expand the Digital Worker Platform
+Promote reference shared engines and sector workers into a governed multi-worker runtime:
+- Dynamic worker registration, semantic versioning, capability discovery, health/capacity tracking, and controlled retirement.
+- Governed worker-to-worker orchestration handoffs and human-in-the-loop pause/resume approvals.
+- Durable long-running workflows and PostgreSQL-backed scheduled/timer execution across restarts.
+- Production-hardened Communication (notifications/webhooks), Integration (external connectors/AES-GCM/secrets), and Knowledge/RAG providers.
+- End-to-end promotion and live certification of sector worker packages (`DW-FARM-AGRONOMY-01`, `DW-FAITH-PASTORAL-01`, `DW-SME-INVENTORY-01`, `DW-TRANS-FLEET-01`) with Canon compatibility gates.
+
+### Phase 5 — Resilient Multi-Instance Deployment Topology
+Move beyond a single VPS to a fault-tolerant topology:
+- Multiple stateless app replicas behind a load balancer on private networking.
+- Managed PostgreSQL with High Availability (HA), automated encrypted backups, and Point-in-Time Recovery (PITR).
+- Distributed rate limiting at ingress/shared store and PostgreSQL-backed distributed worker capacity leases (`NEXUS_CAPACITY_SCHEDULING=true`).
+- Process/container sandboxing for untrusted or heavy Digital Worker execution.
+- Automated pre-deploy migration gates, rolling or blue-green rollouts, managed secret injection, signed/scanned container digests, autoscaling, and documented DR/failover exercises meeting defined RTO/RPO.
+
+### Phase 6 — Operational Governance & Compliance
+Provide continuous organizational assurance and auditability:
+- Immutable, tamper-evident audit event logs with end-to-end `trace_id` correlation and verified human accountability.
+- Strict tenant isolation, configurable data retention policies, and PII handling/redaction across logs and exports.
+- Scheduled access reviews, automated key/JWKS/credential rotation, and incident response playbooks.
+- Backup retention enforcement, self-service compliance export bundles, SLO/SLA reporting, regular security/penetration testing, vulnerability remediation SLA, and formal change-approval workflows.
+
+---
+
+## Standard Slice Execution Procedure
+
+1. **Inspect Current State**: Read `docs/production-readiness-checklist.md`, `docs/production-readiness-roadmap.md`, `docs/next-session-handoff.md`, `docs/operator-usage-guide.md`, and `docs/phase-1-slo-and-verification.md`. Identify which phase is active and which items are blocked on live infrastructure vs. locally buildable.
+2. **Scope Strictly**: Choose the single highest-priority unchecked item whose prerequisites are satisfied. State the exact target slice, controlling files, and acceptance check before editing.
+3. **Preserve Contracts & Existing Tests**: Inspect the nearest source module, migration ledger, Canon schema, and existing tests before making edits. Add forward-only migrations cleanly—never alter already-applied SQL migrations.
+4. **Build & Harden**: Implement the smallest complete increment, covering success paths, malformed input rejection (`422`), unauthenticated/unauthorized requests (`401`/`403`), cross-tenant isolation (`404`/`403`), and dependency outages (`503` fail-closed).
+5. **Validate Thoroughly**:
+   - Run the focused new/updated test file first.
+   - Run `npm run check`, `npm test`, `npm run validate:contract`, `npm run release:check`, and `npm run verify:vps`.
+   - Run `npm run test:postgres` whenever `DATABASE_URL` or Docker Compose Postgres is available.
+   - Run `npm audit --audit-level=high` when dependencies or lockfiles change.
+6. **Update Evidence**: Update `docs/production-readiness-checklist.md` and `docs/next-session-handoff.md` with exact observed test counts, migration versions, files changed, and explicit remaining blockers. Do not commit `.env` files, tokens, dumps, or unverified claims.
