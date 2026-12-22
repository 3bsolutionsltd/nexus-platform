# Nexus Platform Production Readiness Roadmap

## Purpose

This document describes what remains before the entire Nexus platform, rather than only the Digital Registrar slice, can be considered production-ready.

The Canon is the contract and governance source of truth. `nexus-platform` is the executable runtime. The current runtime is a validated first vertical slice, not the complete platform.

## Current Environment Strategy (2026-12-11)

- Use Docker Compose with disposable PostgreSQL state and pinned Canon `1.3.0` for daily development and local integration testing.
- Use the AWS Linux VPS as the current reference deployment target. The `deploy/vps/` profile uses Docker Compose, private application/PostgreSQL networking, Caddy TLS termination, a migration-gated application start, and systemd supervision.
- The reference VPS in `eu-north-1` now has verified DNS/TLS, private-port rules, Cognito-authenticated Digital Registrar dispatch, PostgreSQL persistence, S3 backup/isolated restore, daily backup scheduling, and Session Manager administration.
- Restart recovery, timer-fired backup evidence, measured RTO/RPO, and CloudWatch alarm delivery are verified on the reference VPS; host-level telemetry remains an accepted Phase 1 exception. Multi-instance failover and external authorization-provider operations remain open.
- The existing Google Cloud and Azure profiles remain historical preparation artifacts and are not the active deployment path.

## Execution Workflow

Use the project customization files for repeatable continuation work:

- `.github/skills/nexus-production-readiness/SKILL.md` defines the implementation, testing, persistence, and evidence workflow.
- `.github/prompts/continue-nexus-readiness.prompt.md` starts one focused continuation pass from the highest-priority locally actionable unchecked item, or a supplied focus area; deployment-blocked items remain explicitly ordered as prerequisites become available.

The skill is the durable process contract; this roadmap remains the source of truth for capability status and ordering. A slice is complete only when its focused tests and applicable full validation pass, and its remaining limitations are recorded here and in `docs/next-session-handoff.md`.

## Current Baseline

The Digital Registrar slice currently provides:

- OIDC/JWT production authentication configuration through issuer, audience, and JWKS settings.
- Tenant and worker identity validation.
- Enrollment dispatch and human escalation.
- PostgreSQL execution persistence with tenant-scoped idempotency.
- Versioned PostgreSQL migrations `001` through `019`, with live verification now covering migration `019` and the Communication webhook replay store.
- Phase 2 governance preparation now includes forward-only migrations `020` and `021`, a PostgreSQL-backed role-assignment resolver, and transactional immutable assignment events; migrated-database execution and live governance evidence remain open.
- Production registrar composition now uses the PostgreSQL assignment store through the validated Canon assignment-provider boundary when `NODE_ENV=production` and `DATABASE_URL` is configured without an explicit assignment provider/store/registry; an explicit static authorization registry remains an intentional pilot/test dispatch-governance override.
- Phase 2 onboarding preparation now includes migration `022` and an internal PostgreSQL organization/institution store with environment lifecycle states and immutable onboarding creation events; live migration and tenant-isolation evidence remain open.
- Phase 2 hierarchy preparation now includes migration `023` and tenant/institution-scoped department records with parent-department links and immutable department creation events; live hierarchy evidence remains open.
- Phase 2 assignment lifecycle preparation now includes migration `024`, soft revocation/restoration of role assignments, and immutable `unassigned`/restored `assigned` events; migrated-database execution and live governance evidence remain open.
- Durable assignment writes now accept the pinned Canon authorization catalog from production registrar composition and reject unknown roles, incompatible principal types, and institution-scoped global roles before persistence; administration APIs and migrated-database evidence remain open.
- The Canon assignment-provider adapter now has an optional bounded fail-closed circuit guard for repeated provider outages; stale authorization is never substituted, and external deployment/failover evidence remains open.
- The assignment-provider adapter also supports an opt-in bounded freshness cache for validated healthy responses; cache entries expire deterministically, are capacity-bounded, and are not used while the provider circuit is open.
- Assignment-provider cache hits, provider failures, and circuit openings now emit Prometheus counters through registrar composition; deployed monitoring and alert evidence remain open.
- Registrar composition now has focused coverage proving the supplied metrics registry receives assignment-provider cache-hit telemetry; deployed metric collection remains open.
- Registrar composition coverage now also exercises assignment-provider failure and circuit-open callbacks through the supplied Prometheus registry; deployed scrape, alert delivery, and live firing evidence remain open.
- VPS offline alert validation now checks authorization-provider failure/circuit expressions, one-minute persistence, warning/critical severity, and operator annotations; live scrape and firing evidence remain open.
- VPS offline resilience validation now checks restart policies and application PID/memory/CPU bounds; live restart recovery, host/container monitoring, and measured RTO/RPO evidence remain open.
- VPS resource-alert validation now covers sustained application memory pressure and low root-filesystem availability thresholds; exporter deployment, live scraping, and alert delivery remain open.
- VPS backup-profile preparation now provides a persistent daily systemd timer, atomic custom-format dumps, migration-version metadata, and checksums with restrictive permissions; timer-fired execution, off-host upload, restore, and RTO/RPO evidence remain open.
- Backup artifacts now have a local `npm run verify:backup` integrity gate for dump/metadata pairing and SHA-256 verification; live timer execution, upload, restore, and RTO/RPO evidence remain open.
- Latest local validation after backup-artifact and log-hygiene slices: `npm test` passes 218/218, with `check`, contract validation, VPS profile validation, AMIS certification, release validation, and the high-severity dependency audit passing; the known moderate `fast-uri` advisory remains.
- HTTP completion logs now redact query strings by recording only normalized pathnames; this is local log-hygiene evidence, not proof of deployed log retention, access controls, or end-to-end PII redaction.
- The VPS Prometheus alert baseline now covers authorization-provider failures and circuit openings; alert delivery and firing remain unverified until exercised on the reference host.
- The durable assignment store exposes tenant-scoped active and historical assignment listing for future administration surfaces; no public mutation/read API is claimed without a Canon contract.
- The durable assignment store exposes bounded tenant-scoped immutable assignment-event retrieval for future audit/compliance surfaces; live persistence evidence remains open.
- The organization store now exposes bounded tenant-scoped onboarding-event retrieval and institution-scoped department-event retrieval for future audit/compliance surfaces; live persistence and cross-tenant read evidence remain open.
- PostgreSQL migration `025` now enforces assignment-event append-only behavior with a database trigger; deployed privilege separation and live migration evidence remain open.
- Organization onboarding now has guarded, audited status transitions through `PostgresOrganizationStore`; public administration contracts and live lifecycle evidence remain open.
- Institution onboarding now has tenant-scoped guarded, audited status transitions through `PostgresOrganizationStore`; public administration contracts and live lifecycle evidence remain open.
- Department onboarding now has tenant/institution-scoped guarded, audited active/suspended/archived transitions through `PostgresOrganizationStore`, backed by forward-only migration `028`; live lifecycle evidence remains open.
- Department audit events are now append-only at the database boundary through migration `029`; migrated-schema and privilege-separation evidence remain open.
- Organization and institution onboarding events are now append-only at the database boundary through migration `030`; migrated-schema and privilege-separation evidence remain open.
- Department lifecycle transitions now have explicit wrong-tenant and wrong-institution PostgreSQL assertions; the migrated isolation checks remain pending because the local suite has no database connection.
- Organization, institution, and department lifecycle reads now return persisted `updated_by` metadata alongside status and timestamps; live audit-read evidence remains open.
- Forward-only migration `031` adds tenant/entity/assignment audit-read indexes for bounded event retrieval; query-plan and live workload evidence remain open.
- The PostgreSQL suite now explicitly gates the complete Phase 2 migration range `020`–`031` and verifies all three audit-read indexes through `pg_indexes` when a database is available; local execution remains skipped without `DATABASE_URL`.
- Disposable PostgreSQL 16 validation now applies migrations `001` through `031` and passes all 29 PostgreSQL integration tests, including Phase 2 tenant/institution isolation, lifecycle transitions, assignment restoration, append-only audit triggers, and audit-read index metadata; managed database, deployed, and live operational evidence remains open.
- Tenant-scoped audit retrieval.
- `/health` liveness and `/ready` persistence readiness probes.
- Request IDs and structured HTTP logs.
- Graceful shutdown.
- CI checks, PostgreSQL integration tests, and dependency auditing.
- Reusable Agent Runtime with validated registration, worker inspection and retirement, execution timeouts, and cancellation signaling.
- Orchestration Engine routing to registered workers with governed unknown-worker handling.
- Versioned Decision Engine with explainable confidence and governance outcomes.
- Workflow Engine with declared transitions and optimistic version checks.
- Tenant-partitioned Memory Engine with expiration and deletion operations.
- Knowledge Engine reference slice with tenant-scoped document versioning, ACL checks, deterministic keyword retrieval, and bounded RAG context assembly.
- Communication Engine slice with adapter registration, provider delivery, explicit consent/opt-out blocking, tenant-scoped durable message history, status records for blocked/delivered/dead-letter attempts, shared memory/PostgreSQL channel rate limiting, bounded retries, and tenant-scoped in-memory webhook replay claims.
- Integration Fabric slice with adapter registration, payload transformation, durable tenant-scoped invocation history, bounded retries, dead-letter recording, adapter circuit-breaker reference behavior, and policy rejection.
- Reusable Security and Governance middleware for dispatch and audit authorization.
- Non-root Docker runtime image, deployment guidance, release compatibility checks, and Prometheus-compatible request metrics.
- AMIS Digital Registrar certification for completion, escalation, and tenant isolation.

The current validation commands are:

```powershell
npm run check
npm test
npm run test:postgres
npm run certify:amis
npm run release:check
npm audit --audit-level=high
Current validation evidence: runtime syntax checks, 186 runtime tests, OpenAPI/JSON Schema contract validation (`validate:contract`), Kubernetes profile validation (`verify:kubernetes`), all five sector certifications (`certify:amis`, `certify:agronomy`, `certify:pastoral`, `certify:inventory`, `certify:fleet`), release validation (`release:check`), and high-severity dependency audit (`npm audit --audit-level=high`, 0 high/critical vulnerabilities) pass against Canon `1.3.0`. Slice 1 expanded `scripts/validate-contract.js` (OpenAPI operations + AJV validation of `execution-record.schema.json` and `token-revocation-request.schema.json`), hardened `MemoryExecutionStore.save` and `FileExecutionStore.save` + `registrar.js` for atomic concurrent `(tenant_id, idempotency_key)` convergence (`replayed: true`) and fail-closed `503 REVOCATION_UNAVAILABLE`, and added focused concurrency, 3-tenant 24-request burst, failure-injection, and payload/JWT/spoofed-header security tests in `test/execution-store.test.js` and `test/e2e.test.js`. Slice 2 extended `.github/workflows/runtime-ci.yml` (pinned `nexus-canon` `v1.3.0` checkout, full contract/certification/release gates, 90-day CycloneDX SBOM artifact upload, Trivy `CRITICAL,HIGH` container scan + artifact upload, and conditional Cosign OIDC image signing/SBOM attestation) and added `.github/workflows/deploy-azure.yml` for environment-gated non-production Azure Container Apps and AKS deployments with live `/health`, `/ready`, and `401` smoke probes plus flat-key Canon ConfigMap projections in `deploy/kubernetes/nexus-platform.yaml`. No migration was required. In this sandbox shell, `verify:container` could not run (`docker` binary unavailable), `test:postgres` skipped all 23 tests because `DATABASE_URL` is not configured, and GitHub runner / Azure cluster workflow execution has not been triggered yet; live container scanning, signed-registry digests, target-environment deployment smoke tests, deployed distributed ownership, failover, and managed retention operations remain open.
Current validation evidence (2026-11-19): `npm run check` passes and `npm test` passes 193/193, including four focused Google Cloud deployment-runbook checks. AMIS certification and release validation pass. `npm audit --audit-level=high` exits successfully with one moderate `fast-uri` advisory. No runtime source or database migration changed in this Google Cloud preparation slice. The previously verified local runtime and PostgreSQL evidence remains as recorded below; no Google Cloud resource has been provisioned and no cloud deployment is claimed.
```

Latest contract-boundary verification: the Canon error payload schema now includes the runtime operational error codes `INVALID_REQUEST`, `NOT_FOUND`, `EXECUTION_NOT_FOUND`, `COMMUNICATION_UNAVAILABLE`, `INTEGRATION_UNAVAILABLE`, and `WEBHOOK_AUTHENTICATION_REQUIRED`. HTTP error responses are centrally normalized with Canon-required `trace_id`, `timestamp`, and `escalation_required` metadata while preserving caller trace correlation. Focused HTTP coverage passes 19 tests, the full runtime suite passes 114 tests, the Compose-network PostgreSQL suite passes 21 tests after migrations `001` through `018`, contract validation, AMIS certification, release validation, and the high-severity dependency audit pass, and no migration was required for this slice. This aligns the local error boundary only and does not establish distributed production readiness.

The local PostgreSQL integration check is green: migrations `001` through `016` applied successfully and all seventeen PostgreSQL store tests passed, including persistent Knowledge indexing and embeddings, injected vector-index delegation with environment-configured bounded over-fetch and tenant/ACL filtering, pre-pool validation of the over-fetch factor, production rejection of the deterministic embedding fallback, Communication rate limiting and shared circuit state, Integration circuit state, reconciliation, and tenant-scoped webhook replay protection. The broader runtime suite currently passes 99 tests, including focused OIDC/JWKS provider outage fail-closed handling, Decision Engine ordered policy-catalog evaluation and explainable high-risk escalation, Agent Runtime module-backed worker-thread execution with configurable V8 heap limits and timeout termination, nested input reference isolation, context and result memory limiting, token-budget enforcement, and HTTP embedding/vector-index provider coverage with environment-backed endpoint, model, timeout, dimension, and resilience configuration, external credential resolution, HTTPS-by-default endpoint enforcement with explicit insecure-development opt-in, provider health probing wired into optional readiness gating, bounded embedding and vector-index retries, capped Retry-After handling, timeouts, configured dimension validation, remote vector-index request validation, and remote vector-index candidate shape, stable document identity, and dimension validation. The PostgreSQL Knowledge store now accepts an injected vector-index boundary, requests a bounded candidate window configured by `NEXUS_KNOWLEDGE_VECTOR_INDEX_OVERFETCH`, rejects deterministic embeddings in production unless an explicit provider is supplied, validates configuration before opening a pool, and defensively filters returned candidates by tenant and principal before ranking; managed vector-database provisioning, concrete ANN implementation, and production model operations remain open.

## Remaining Production Work

### Current phase decision (2026-12-22)

Phase 1 is approved with the documented host-telemetry exception. Phase 2's local governance implementation is complete through migrations `020`–`031`, and those migrations are now applied on the reference VPS with the `nexus-platform:phase2-4897d10` image healthy; deployed tenant-isolation, provider-availability, and live governance evidence remain open. Phase 3 is contract-blocked because no Canon organization-administration HTTP contracts have been released. Phase 4 has local four-sector worker certification only; Phases 5 and 6 remain limited to preparation and local hardening.

Do not begin public organization-administration APIs until Canon releases the required contracts. Historical verification notes below are retained for traceability; the authoritative current status is the phase snapshot in `docs/next-session-handoff.md`.

Live Phase 1 evidence recorded on 2026-12-22 passes audit authorization, restart recovery, timer-fired backup, isolated restore, CloudWatch alarm firing/resolution, backup-failure notification, Caddy validation, and health/readiness checks. The remaining accepted exception is host-level CloudWatch agent telemetry; the signed evidence record is `docs/Phase-1-verification-sign-off.md`.

Latest same-instance idempotency verification (2026-11-02): concurrent dispatches with the same tenant-scoped key now share one in-flight execution and return one replay response; the key remains independent across tenants and is released after a rejected dispatch. Focused idempotency tests pass 3/3 and the full runtime suite passes 181/181; `npm run check`, AMIS certification, and release validation pass. `npm run test:postgres` reports 23 tests skipped because `DATABASE_URL` is unset, and no migration was required. `npm audit --audit-level=high` exits successfully with one moderate `fast-uri` advisory. Coalescing is process-local; cross-instance idempotency still requires a durable atomic claim and multi-instance validation.

Latest cross-instance idempotency verification (2026-11-03): PostgreSQL execution stores now offer tenant/key-scoped transaction advisory locks and transaction-bound lookup/save operations; registrar dispatch uses this boundary when available, while retaining same-instance coalescing for local stores. Runtime tests pass 182/182, and all 25 PostgreSQL adapter tests pass against a fresh Compose-network database after migrations `001` through `019`; focused coverage verifies two independent registrar/store instances serialize same-tenant requests, another tenant can use the same key independently, and failed transactions roll back and release the lock. No migration was required. This is local PostgreSQL evidence, not managed multi-replica deployment or production failover evidence.

Latest migration atomicity verification (2026-11-03): `src/database-migrations.js` now pins each migration's `BEGIN`, SQL statements, migration-ledger insert, `COMMIT`, and `ROLLBACK` to one acquired PostgreSQL client. The live PostgreSQL test verifies successful commit and rollback of DDL plus ledger changes after an injected ledger-write failure, while preserving the previous committed migration. The expanded PostgreSQL suite passes 26/26 and the runtime suite passes 182/182; `npm run check`, AMIS certification, release validation, and `npm audit --audit-level=high` pass (one moderate `fast-uri` advisory). No migration was added. This proves local PostgreSQL transaction atomicity only; managed database, multi-replica, and failover evidence remain open.

Latest ACA/ACR verification (2026-11-05): the user provisioned Basic ACR `nexusdevqa-gncbh7fcdva6h0es.azurecr.io` in `rg-nexus-devqa` (South Africa North) and assigned the Container Registry Repository Writer role. The locally built `nexus-platform:devqa` image was pushed successfully with digest `sha256:e430cb3fbd496cee06918c4229f8f28c83a9c5d5f9c68193ed12604058bda0b3`. The registry provisioning and image publication are verified. The resources are being retained temporarily during the Google Cloud transition; review ongoing ACR charges and delete only after Google is verified and the user approves cleanup.

Latest Google Cloud preparation (2026-11-19): `deploy/google-cloud/README.md` documents the proposed Cloud Run, Artifact Registry, Cloud SQL, and Secret Manager workflow for `africa-south1`, including least-privilege service identities, scale-to-zero, cost controls, and a single-run/no-retry migration Job that must succeed before service deployment. Four focused configuration checks and the complete 193-test runtime suite pass; syntax, AMIS, release, and high-severity audit checks pass with one moderate `fast-uri` advisory. `gcloud` is not installed on the workstation, and no Google Cloud resources have been created. Region/SKU availability, pricing, IAM, migrations, Cloud Run health, and deployed behavior remain unverified.
Latest ACA deployment-preparation verification (2026-11-06): added a parameterized Container App and manual migration Job template. The Job is serial, has no automatic retries, and runs scripts/migrate.js; the runtime resource is excluded by default and only added after the migration succeeds. Key Vault references provide the database URL and authorization registry, while distinct user-assigned identities handle runtime secrets, migration secrets, and ACR pulls. Bicep template and example parameters compile; focused ACA tests pass 5/5. npm run check, npm test (189/189), AMIS certification, release validation, and the high-severity audit pass; the audit reports one moderate fast-uri advisory. PostgreSQL tests skip 26/26 because DATABASE_URL is unset. No schema migration or cloud resource was applied; ACA startup, private networking, identity grants, migration execution, ingress, scaling, and failover remain unverified.

Latest Integration webhook dependency-failure verification: injected secret-resolver and authenticated payload-decryptor exceptions now return generic `503 INTEGRATION_UNAVAILABLE` responses rather than `400 INVALID_REQUEST`, and provider error details are not returned. Focused HTTP failure-injection tests pass 2/2 and verify no invocation is persisted; the full runtime suite passes 177/177 and `npm run check`, AMIS certification, Canon release validation, and the high-severity dependency audit pass (0 vulnerabilities). The PostgreSQL suite contains 23 tests but all 23 skipped because no database connection is configured in this environment. No migration was required. This is local provider-boundary failure handling only; managed secret storage, concrete encrypted-payload lifecycle, distributed queue ownership, and deployment evidence remain open.

Latest focused evidence: PostgreSQL Knowledge store composition with the environment-backed HTTP embedding provider passed in PostgreSQL test 18; the broader runtime suite remains at 99 passing tests. This local composition does not establish managed model operations, vector-database indexing, or scalable ANN deployment.

Latest verification: migration `018_add_nexus_token_revocation_audit.sql` extends the expiry-aware PostgreSQL token-revocation persistence from migration `017`; revocation mutations now require administrator identity and reason metadata. The adapter composes with the production identity-provider checker and the PostgreSQL suite passes 20 tests, while the runtime suite passes 104 tests. External administration APIs and managed distributed deployment remain open.

Latest administration verification: `POST /v1/identity/token-revocations` requires `nexus:token-revocation:admin`, derives `revokedBy` from the verified administrator subject, validates token and reason input, and delegates audited mutations to the registrar-owned revocation store. Focused HTTP coverage and the full runtime suite pass 105 tests; the Canon OpenAPI contract is published. Distributed revocation lifecycle, external authorization-provider evidence, and managed deployment remain open.

Latest lifecycle verification: the default production registrar now creates the PostgreSQL revocation adapter when no custom identity provider is supplied, wires expiry-aware `jti` checks into identity verification, awaits revocation-store readiness, and closes the store during service shutdown. Focused authorization coverage and the full runtime suite pass; no migration was required. Administration and distributed deployment evidence remain open.

Latest retention verification: `PostgresTokenRevocationStore.purgeExpired` removes only expired entries in bounded batches with `FOR UPDATE SKIP LOCKED`, preserving active and non-expiring revocations. PostgreSQL coverage verifies batching, cutoff behavior, and input validation; this does not establish an administration API or distributed retention scheduler.

Latest retention lifecycle verification: `TokenRevocationRetentionScheduler` invokes bounded expiry cleanup only after the registrar's revocation store is ready, prevents overlapping runs, reports background failures through an injectable error boundary, and stops before store shutdown. Authorization coverage and the full runtime suite pass 107 tests; this is an in-process scheduler and does not establish distributed ownership, failover, or managed retention operations.

Latest distributed retention verification: `PostgresTokenRevocationStore.withRetentionLease` uses a transaction-scoped PostgreSQL advisory lock so concurrent runtime instances share one cleanup owner; a contending instance skips the batch and the lock releases with the transaction. Focused authorization coverage passes 16 tests and the Compose-network PostgreSQL suite passes 21 tests. This establishes a PostgreSQL lease boundary only; external authorization-provider evidence, lease monitoring/failover operations, and managed deployment evidence remain open.

Latest lease observability verification: the retention scheduler now reports a skipped distributed lease through an injectable callback while preserving a zero cleanup result and avoiding direct purge execution. Focused authorization coverage passes 17 tests and the full runtime suite passes 109 tests. Deployed lease metrics, monitoring, failover exercises, and external authorization-provider evidence remain open.

Latest registrar observability verification: `createRegistrarService` forwards an injected revocation lease-contention callback into the default retention scheduler after store construction, preserving the existing readiness and shutdown lifecycle. Focused authorization coverage and the full runtime suite remain green at 17 and 109 tests; this is composition wiring only and does not establish deployed monitoring or failover evidence.

Latest retention observability hardening: a failure raised by the lease-contention callback is contained by the scheduler, reported through its existing error callback, and does not turn a skipped cleanup into direct purge execution or a failed zero-result batch. Focused authorization coverage passes 18 tests, the full runtime suite passes 110 tests, and the Compose-network PostgreSQL suite passes 21 tests. Deployed lease metrics, monitoring, failover exercises, and external authorization-provider evidence remain open.

Latest retention metrics verification: default server composition now supplies the registrar with the existing Prometheus-compatible metrics registry, and lease contention increments `nexus_token_revocation_retention_lease_skips_total`. Focused authorization coverage passes 19 tests and the full runtime suite passes 111 tests; PostgreSQL remains at 21 tests with no migration. This provides a local scrapeable signal only; deployed monitoring, alerting, failover exercises, and external authorization-provider evidence remain open.

Latest retention failure-metrics verification: default server composition now also counts scheduler cleanup failures as `nexus_token_revocation_retention_cleanup_errors_total` through the existing Prometheus-compatible metrics registry. Focused authorization coverage passes 20 tests and the full runtime suite passes 112 tests; PostgreSQL remains at 21 tests with no migration. Local error counting does not establish deployed alerting, lease failover, managed retention, or external authorization-provider evidence.

Latest retention completion-metrics verification: the scheduler now reports successful deleted-row volume through `nexus_token_revocation_retention_deleted_total`, with callback failures contained by the existing error boundary. Focused authorization coverage passes 21 tests and the full runtime suite passes 113 tests; PostgreSQL remains at 21 tests with no migration. This is local cleanup telemetry only; deployed dashboards, alerting, failover, managed retention, and external authorization-provider evidence remain open.

Latest revocation input verification: the authenticated administration route now validates optional `expires_at` values as parseable date-time strings before delegating to the revocation store. Focused HTTP coverage passes 19 tests, the full runtime suite passes 113 tests, the Compose-network PostgreSQL suite passes 21 tests, and no migration or Canon change was required. The rejection-before-mutation check strengthens the local short-lived-token/revocation boundary; external authorization-provider evidence, distributed ownership, deployed monitoring/failover, and managed retention remain open.

Latest authorization-boundary verification: production dispatch now contains exceptions from an injected authorization registry and returns `AUTHORIZATION_REGISTRY_DENIED` rather than allowing a provider outage to escape the governance boundary. Focused authorization coverage passes 22 tests and the full runtime suite passes 114 tests; PostgreSQL remains at 21 tests with no migration. This is fail-closed adapter behavior only; it does not establish external provider availability, deployed monitoring, failover, or managed authorization-registry evidence.

Latest error-vocabulary verification: Canon now declares the runtime operational error codes and `sendJson` supplies required error metadata at the HTTP boundary. Malformed JSON returns `INVALID_REQUEST` with preserved caller trace correlation and a valid timestamp; focused HTTP coverage passes 19 tests, the full runtime suite passes 114 tests, and the Compose-network PostgreSQL suite passes 21 tests. No migration was required for the error-vocabulary change. The PostgreSQL revocation-store close path also now waits for schema verification to settle before ending its pool, preventing asynchronous pool-use failures during the distributed lease test.

Latest contract-test verification: `scripts/validate-contract.js` now validates the Canon OpenAPI document and directly compiles the referenced error JSON Schema with AJV, accepting a complete error payload and rejecting one missing required metadata. The focused contract check, syntax checks, full runtime suite (114 tests), Compose-network PostgreSQL suite (21 tests), AMIS certification, release check, and high-severity dependency audit pass. No migration was required; broader provider, load, failure-injection, security, and deployment contract testing remains open.

Latest assignment lifecycle preparation (2026-12-14): migration `024_add_nexus_authorization_assignment_revocation.sql` adds audited soft revocation and restoration support to the PostgreSQL assignment store. `unassign` preserves the assignment row for immutable event history, removes revoked assignments from resolution, and allows a later `assign` call to restore the same assignment with a new audited event. Syntax checks and the 48-test authorization suite pass; the 28-test PostgreSQL suite is skipped locally because `DATABASE_URL` is unavailable, so migration application and live assignment-event evidence remain open.

Latest assignment catalog-boundary verification (2026-12-14): production registrar composition passes the pinned Canon `1.3.0` authorization catalog into `PostgresAuthorizationAssignmentStore`; assignment and removal writes reject unknown roles, principal-type mismatches, and institution-scoped global roles before opening a transaction. The 48-test authorization suite and syntax checks pass; PostgreSQL persistence validation remains unavailable locally.

Latest assignment-provider circuit verification (2026-12-14): `CanonAuthorizationAssignmentProvider` supports a bounded failure threshold and cooldown, suppresses calls while open with `PROVIDER_UNAVAILABLE`, and permits a post-cooldown probe without serving stale assignments. Focused authorization coverage passes 49/49; this remains local adapter evidence and does not establish deployed provider monitoring, failover, or multi-instance operations.

Latest assignment-provider cache verification (2026-12-14): the adapter supports opt-in `NEXUS_AUTHORIZATION_CACHE_TTL_MS` and bounded `NEXUS_AUTHORIZATION_CACHE_MAX_ENTRIES` configuration through production composition. Only validated healthy responses are cached by tenant, institution, principal type, and subject; expiry causes a fresh provider request, and open-circuit requests remain fail-closed. Focused authorization coverage passes 50/50.

Latest assignment administration-boundary preparation (2026-12-14): `PostgresAuthorizationAssignmentStore.listAssignments` provides tenant-scoped active listing, optional institution filtering, and explicit historical inclusion for revoked assignments. Ordering is deterministic and input validation fails closed; PostgreSQL persistence validation remains unavailable locally.

Latest assignment audit-read preparation (2026-12-14): `PostgresAuthorizationAssignmentStore.listAssignmentEvents` provides bounded tenant-scoped retrieval of immutable `assigned` and `unassigned` events, with optional assignment filtering and actor/reason/trace metadata. The PostgreSQL suite includes tenant and metadata assertions but remains skipped without `DATABASE_URL`.

Latest assignment audit immutability preparation (2026-12-14): migration `025_immutable_nexus_authorization_assignment_events.sql` adds a PostgreSQL trigger that rejects updates and deletes on authorization assignment events. The PostgreSQL test now attempts both mutations and expects the database-level immutability error; migration application remains unverified locally.

Latest organization lifecycle preparation (2026-12-14): migration `026_add_nexus_organization_lifecycle_events.sql` adds the organization update metadata column and lifecycle event vocabulary. `transitionOrganizationStatus` enforces forward-safe onboarding, activation, suspension, resumption, and archival transitions in a transaction with actor/reason/trace auditing; invalid transitions fail closed.

Latest institution lifecycle preparation (2026-12-14): migration `027_add_nexus_institution_lifecycle_events.sql` adds institution update metadata and extends the shared onboarding event vocabulary. `transitionInstitutionStatus` locks the tenant/institution row, applies guarded active/suspended/archived transitions, and records tenant-scoped audit metadata.

Latest authorization evidence: a live local JWKS rotation exercise passed in the production identity-provider path, with one long-lived provider verifying an initial signing key and refreshing to verify a new `kid`; revocation and external authorization-provider evidence remain open.

Latest live revocation-provider verification: a local JWKS endpoint served a real RS256 signing key, the production identity provider verified issuer, audience, signature, and `kid`, and the revocation boundary then rejected the verified token by `jti`. Focused authorization coverage passes 23 tests and the full runtime suite passes 115 tests; this is local provider-contract evidence only and does not establish an external authorization service, deployed monitoring, or distributed revocation failover.

Latest revocation permission-boundary verification: the canonical global `nexus:token-revocation:admin` permission is accepted for both a human administrator and an additional Digital Worker administrator, while an authenticated principal without that permission remains denied. Focused HTTP coverage passes 19 tests and the full runtime suite passes 115 tests; no migration or policy change was required. Canon now defines and validates the initial role-to-permission catalog; runtime authorization still consumes explicit verified permissions, so runtime role resolution remains open.

Latest role-resolution verification: the runtime now loads the pinned Canon `1.3.0` authorization catalog, resolves verified `nexus_roles` only after principal-type, scope, and trusted assignment checks, and unions the resulting permissions with explicit verified permissions. The focused authorization suite passes 30 tests and the full runtime suite passes 122 tests; syntax checks, AMIS certification, Compose hardening, Kubernetes profile validation, release validation, and high-severity audit pass. The local PostgreSQL command skipped all 21 tests because no PostgreSQL service was available in this shell; prior fresh-image PostgreSQL evidence remains unchanged. The assignment-provider adapter is covered by the later 41-test verification; deployed role-governance evidence remains open.

Latest institution-owner verification: the authorization registry accepts tenant-only human-owner assignments and institution-specific assignments that match the verified `institution_id` claim, while cross-institution, missing-context, and unverified institution-header cases fail closed. Focused authorization coverage passes 34 tests. The full runtime suite previously passed 125/125; after the final regression test it reached 126 tests with one intermittent unrelated child-process failure, and that isolated test passed on rerun. Syntax checks, AMIS certification, Compose hardening, Kubernetes profile validation, release validation, and high-severity audit pass. The local PostgreSQL command skipped all 21 tests because no PostgreSQL service was available in that shell. The runtime assignment-provider adapter is now covered separately; deployed external-provider operations and role-governance evidence remain open.

Latest external assignment-provider verification: `CanonAuthorizationAssignmentProvider` validates the pinned Canon `1.3.0` response contract, timestamps, assignment versions, assignment shape, duplicate assignments, tenant and institution matching, and bounded provider execution. Provider outages, timeouts, malformed responses, unsupported releases, and duplicate assignments fail closed. Focused authorization coverage passes 41 tests, the full runtime suite passes 133 tests, syntax checks, AMIS certification, Compose hardening, Kubernetes profile validation, release validation, and high-severity audit pass. No migration was required. This establishes local adapter and registrar composition evidence only; external provider availability, deployed monitoring, failover, and distributed role-governance operations remain open.

Latest Knowledge vector-index composition verification: `PostgresKnowledgeStore` now composes the environment-configured HTTP vector-index provider when no explicit index is injected, passes the configured API-key resolver and transport boundaries through, and preserves explicit vector-index precedence. The Knowledge vector-provider suite passes 20 tests; Docker-network validation applied migrations `001` through `018` and passed all 22 PostgreSQL adapter tests, including the live composition test. Syntax checks, the full runtime suite, AMIS certification, release validation, and high-severity audit pass. No migration was required for this slice. This establishes local provider composition and live PostgreSQL integration only; managed vector-database provisioning, concrete ANN deployment, and scalable retrieval remain open.

Latest production dispatch verification: a real RS256 JWT served by a live local HTTP JWKS endpoint was verified by the production identity provider and authorized through `createRegistrarService`, including tenant, worker, and human-owner governance checks. Focused authorization/provider coverage passes 42 tests, the full runtime suite passes 134 tests, PostgreSQL passes 22 tests after migrations `001` through `018`, AMIS certification and release validation pass, and no migration was required. This establishes local end-to-end provider-to-dispatch evidence only; external provider deployment, lease monitoring, failover, and managed deployment evidence remain open.

Latest vector-index health verification: the environment-backed HTTP vector-index provider now exposes an authenticated, timeout-bounded `healthCheck()` probe that returns configured dimension metadata and fails closed on upstream errors. Focused Knowledge vector-provider coverage passes 22 tests, the full runtime suite passes 136 tests, PostgreSQL passes 22 tests after migrations `001` through `018`, AMIS certification, release validation, and high-severity dependency audit pass, and no migration was required. This establishes a local provider health boundary only; managed vector-database indexing and scalable ANN deployment remain open.

Latest vector-index health-resilience verification: the authenticated HTTP vector-index `healthCheck()` now retries transient upstream statuses and transport failures within the configured bounded attempt and delay policy before failing closed. Focused Knowledge vector-provider coverage passes 25 tests and the full runtime suite passes 144 tests on a clean rerun; PostgreSQL passes 22 tests after migrations `001` through `018`, AMIS certification, Canon release validation, and high-severity dependency audit pass, and no migration was required. This strengthens local provider readiness resilience only; managed vector-database indexing, production model operations, and scalable ANN deployment remain open.

Latest vector-index health-contract verification: the authenticated HTTP vector-index `healthCheck()` accepts optional upstream dimension metadata, reports it when no local dimension is configured, and fails closed when the metadata is invalid or conflicts with the configured dimension; bodyless successful health responses remain supported. Focused Knowledge vector-provider coverage passes 26 tests; the aggregate runtime suite records 147/148 passing because the existing timing-sensitive Agent Runtime child-process test timed out at 5 seconds. No migration was required; PostgreSQL remains unavailable locally and its 22 tests are skipped. This is local provider-contract evidence only; managed vector-database indexing, production model operations, and scalable ANN deployment remain open.

Latest embedding model-contract verification: the environment-backed HTTP embedding provider now fails closed when optional upstream model metadata is invalid or conflicts with the configured model, while providers that omit model metadata remain compatible. Focused Knowledge vector-provider coverage passes 27 tests. No migration was required; the last trustworthy aggregate runtime evidence remains 147/148 with the known Agent Runtime child-process timeout, and PostgreSQL remains unavailable locally with 22 tests skipped. This is local model-provider contract evidence only; managed model operations, vector-database indexing, and scalable ANN deployment remain open.

Latest vector candidate identity verification: tenant-authorized vector results now deduplicate defined stable document IDs before local ranking, while legacy in-memory fixtures without IDs remain accepted and remote HTTP candidates continue to require non-empty IDs. Focused Knowledge vector-provider coverage passes 28 tests. No migration was required; the last trustworthy aggregate runtime evidence remains 147/148 with the known Agent Runtime child-process timeout, and PostgreSQL remains unavailable locally with 22 tests skipped. This is local retrieval hygiene only; managed vector-database indexing and scalable ANN deployment remain open.

Latest vector candidate ACL-contract verification: remote HTTP vector candidates now reject empty or non-string `allowedPrincipals` entries before tenant/principal filtering and ranking. Focused Knowledge vector-provider coverage passes 29 tests; the full runtime suite passes 151/152, with the existing Agent Runtime child-process test timing out after 5 seconds. PostgreSQL skips all 22 tests because no local service is available; AMIS certification, Canon release validation, and high-severity dependency audit pass with 0 vulnerabilities. No migration was required. This is local fail-closed candidate validation only; managed vector-database indexing and scalable ANN deployment remain open.

Latest vector result-bound verification: the remote HTTP vector-index provider now rejects a response containing more candidates than the requested limit before local ranking. Focused Knowledge vector-provider coverage passes 30 tests; syntax checks and the full runtime suite pass 153/153. PostgreSQL remains unavailable locally and skips all 22 tests; AMIS certification, Canon release validation, and high-severity dependency audit pass with 0 vulnerabilities. No migration was required. This is a local bounded-response safeguard only; managed vector-database indexing and scalable ANN deployment remain open.

Latest vector ranking-integrity verification: cosine similarity now rejects non-finite values in injected or in-memory query and candidate embeddings before producing a ranking score. Focused Knowledge vector-provider coverage passes 31 tests; syntax checks and the full runtime suite pass 154/154. PostgreSQL remains unavailable locally and skips all 22 tests; AMIS certification, Canon release validation, and high-severity dependency audit pass with 0 vulnerabilities. No migration was required. This is local fail-closed retrieval integrity only; managed vector-database indexing and scalable ANN deployment remain open.

Latest retention failure-recovery verification: the token-revocation retention scheduler now has focused regression coverage proving that a distributed lease-provider failure is surfaced to the caller without leaving the scheduler's overlap guard stuck; a subsequent run can acquire the lease and complete cleanup. Focused authorization coverage passes 47 tests and the full runtime suite passes 145 tests; syntax checks, AMIS certification, Canon release validation, and high-severity dependency audit pass. The local PostgreSQL command skipped its 22 tests because no PostgreSQL service was available in this shell; prior Docker-network `22/22` evidence remains unchanged. This is local scheduler recovery evidence only; distributed lease monitoring, failover exercises, external authorization-provider deployment, and managed retention remain open.

Latest Communication webhook replay verification: authenticated delivery-status webhooks now require a tenant-scoped provider `event_id` when replay protection is enabled, claim each event once in the server's injected in-memory replay store, and return `replayed: true` without reconciling a duplicate event. Focused HTTP coverage passes 20 tests and the full runtime suite passes 145 tests; syntax checks, AMIS certification, Canon release validation, and high-severity dependency audit pass, with no migration required. The PostgreSQL command skipped all 22 tests because no service was available in this shell; prior Docker-network evidence remains unchanged. Durable replay storage, secret-manager integration, and distributed event delivery remain open.

Latest Communication webhook secret-boundary verification: the HTTP server now accepts an injected asynchronous secret resolver per channel, while retaining the existing static local map fallback. Focused HTTP coverage passes 22 tests; the aggregate runtime suite records 145/147 passing because the existing timing-sensitive Agent Runtime worker-thread and child-process tests each timed out at 5 seconds on rerun. Syntax checks, AMIS certification, Canon release validation, and high-severity dependency audit pass, with no migration required. The PostgreSQL command skipped all 22 tests because no service was available in this shell; prior Docker-network evidence remains unchanged. This is an injectable secret-resolution boundary only; managed secret storage, rotation, durable replay protection, and distributed event delivery remain open.

Latest Communication durable replay-store verification: an injectable PostgreSQL replay store now atomically claims `(tenant_id, event_id)` pairs with migration `019`, while the existing in-memory default remains unchanged. Focused HTTP coverage passes 23 tests; the full runtime suite passes 154/154, syntax checks, AMIS certification, Canon release validation, and high-severity dependency audit pass with 0 vulnerabilities. The PostgreSQL suite now contains 23 tests, including the replay-store test, but all 23 are skipped because no local service is available; migration `019` is therefore not live-verified in this shell. Durable local persistence is implemented, while managed secret storage/rotation and distributed event delivery remain open.

Latest Integration inbound decryptor verification: the authenticated webhook path verifies the HMAC over the exact raw request body before invoking an optional injected decryptor, then parses the decrypted JSON payload for invocation recording. Focused HTTP coverage passes 23 tests; the aggregate runtime suite records 145/147 passing because the existing timing-sensitive Agent Runtime worker-thread and child-process tests each timed out at 5 seconds. Syntax checks, AMIS certification, Canon release validation, and the high-severity dependency audit pass. The PostgreSQL command skipped all 22 tests because no service was available in this shell; prior Docker-network `22/22` evidence remains unchanged, and no migration was required. This proves an authenticated local decryptor boundary only; it does not establish managed key storage, a concrete encryption provider, encrypted-payload lifecycle, queue recovery, webhook dispatch, or distributed operations.

Latest Integration AES-GCM inbound encryption verification: `createAesGcmWebhookDecryptor` adapts the existing AES-256-GCM transport to the authenticated raw-body decryptor boundary. Focused HTTP coverage passes 1/1 for successful decryption and tamper rejection before persistence; the full runtime suite passes 179/179, syntax checks, AMIS certification, Canon release validation, and high-severity dependency audit pass. No migration was required. This establishes a concrete local encrypted-payload lifecycle only; managed key storage/rotation, distributed queue ownership, webhook delivery, and deployment operations remain open.

Latest FarmConnect manifest verification: added the proposed `DW-FARM-AGRONOMY-01` Digital Agronomy Advisory Specialist manifest under the Canon-owned worker directory, covering all nine Canon layers, accountability, delegation, escalation, and evidence fields. Canon conformance validation passes; the platform runtime remains at 154/154, PostgreSQL skips all 23 tests locally, and AMIS certification, Canon release validation, and high-severity dependency audit pass with 0 vulnerabilities. No runtime source or migration changed. This establishes schema-valid proposed worker coverage only; executable handlers, sector certification, and deployment evidence remain open.

Latest Faith manifest verification: added the proposed `DW-FAITH-PASTORAL-01` Digital Pastoral Care Coordinator manifest under the Canon-owned worker directory, covering consent, privacy, escalation, accountability, delegation, and all nine Canon layers. Canon conformance validation passes; the platform syntax checks and runtime suite pass with 154 tests, the PostgreSQL suite contains 23 tests and skips all locally because no service is available, AMIS certification and Canon release validation pass, and the high-severity dependency audit reports 0 vulnerabilities. No runtime source or migration changed. This establishes schema-valid proposed Faith worker coverage only; executable handlers, sector certification, and deployment evidence remain open.

Latest SME manifest verification: added the proposed `DW-SME-INVENTORY-01` Digital Store Operations and Inventory Manager manifest under the Canon-owned worker directory, covering bounded replenishment actions, approval and variance escalation, accountability, delegation, and all nine Canon layers. Canon conformance validation passes; after one intermittent aggregate-run failure, the platform syntax checks and clean runtime rerun pass with 154 tests, the PostgreSQL suite contains 23 tests and skips all locally because no service is available, AMIS certification and Canon release validation pass, and the high-severity dependency audit reports 0 vulnerabilities. No runtime source or migration changed. This establishes schema-valid proposed SME worker coverage only; executable handlers, sector certification, and deployment evidence remain open.

Latest Transport manifest verification: added the proposed `DW-TRANS-FLEET-01` Digital Fleet Controller and Dispatcher manifest under the Canon-owned worker directory, covering routine dispatch, bounded re-routing recommendations, safety escalation, accountability, delegation, and all nine Canon layers. Canon conformance validation passes; platform syntax checks and the runtime suite pass with 154 tests, the PostgreSQL suite contains 23 tests and skips all locally because no service is available, AMIS certification and Canon release validation pass, and the high-severity dependency audit reports 0 vulnerabilities. No runtime source or migration changed. This completes schema-valid proposed manifest coverage for Agriculture, Faith, SME, and Transport only; executable handlers, sector certification, and deployment evidence remain open.

Latest Agriculture executable-worker verification: `src/sector-workers.js` registers the proposed `DW-FARM-AGRONOMY-01` worker through the Agent Runtime with validated AgronomyCase input, injected tenant-scoped guidance lookup, fail-closed guidance validation, low-confidence escalation to the Chief Agronomist, and bounded advisory output. Focused worker coverage passes 4 tests; the full runtime suite passes 158 tests, PostgreSQL contains 23 tests and skips all locally because no service is available, Agriculture and AMIS certification pass, release validation passes, and the high-severity dependency audit reports 0 vulnerabilities. No migration was required. This establishes local in-process Agriculture execution and certification only; Faith, SME, and Transport handlers, distributed sandboxing, deployment evidence, and four-sector certification remain open.

Latest Faith executable-worker verification: `src/sector-workers.js` registers the proposed `DW-FAITH-PASTORAL-01` worker through the Agent Runtime with explicit consent and contact-channel validation, injected tenant-scoped member-context lookup, fail-closed context validation, sensitive or crisis escalation to the Pastoral Care Director, and bounded coordination output. Focused sector-worker coverage passes 8 tests; the full runtime suite passes 162 tests, PostgreSQL contains 23 tests and skips all locally because no service is available, Faith, Agriculture, and AMIS certification pass, release validation passes, and the high-severity dependency audit reports 0 vulnerabilities. No migration was required. This establishes local in-process Faith execution and certification only; SME and Transport handlers, distributed sandboxing, deployment evidence, and four-sector certification remain open.

Latest SME executable-worker verification: `src/sector-workers.js` registers the proposed `DW-SME-INVENTORY-01` worker through the Agent Runtime with validated stock and replenishment input, injected tenant-scoped inventory lookup, human-approval-only purchase-order drafting, fail-closed inventory validation, and supplier-price or high-value-variance escalation to the Store Manager. Focused sector-worker coverage passes 12 tests; the full runtime suite passes 166 tests, PostgreSQL contains 23 tests and skips all locally because no service is available, Agriculture, Faith, SME, and AMIS certification pass, release validation passes, and the high-severity dependency audit reports 0 vulnerabilities. No migration was required. This establishes local in-process SME execution and certification only; Transport handler, distributed sandboxing, deployment evidence, and four-sector certification remain open.

Latest Transport executable-worker verification: `src/sector-workers.js` registers the proposed `DW-TRANS-FLEET-01` worker through the Agent Runtime with validated tenant-scoped fleet context, fail-closed vehicle/driver/route eligibility, routine trip assignment, bounded rerouting recommendations requiring human approval, and escalation for breakdowns, severe blockages, unauthorized route deviations, ambiguous telemetry, or high-impact reroutes. Focused sector-worker coverage passes 17 tests; the full runtime suite passes 171 tests, PostgreSQL contains 23 tests and skips all locally because no service is available, Agriculture, Faith, SME, Transport, and AMIS certification pass, release validation passes, and the high-severity dependency audit reports 0 vulnerabilities. No migration was required. This establishes local in-process Transport execution and certification only; managed worker sandboxing, distributed dispatch, deployment evidence, and production-grade fleet operations remain open.

Latest Integration queue recovery verification: `IntegrationFabric.processNext` now acknowledges a tenant-scoped task only after successful adapter invocation and requeues the task when invocation fails, preserving the original error for the caller. Focused engine coverage passes 51 tests; the full runtime suite passes 172 tests, PostgreSQL contains 23 tests and skips all locally because no service is available, AMIS certification, Canon release validation, and the high-severity dependency audit pass with 0 vulnerabilities. No migration was required because the existing memory and PostgreSQL queue stores already provide tenant-scoped requeue semantics. This establishes local queue recovery behavior only; webhook dispatch, queue visibility/recovery operations, secret-managed keys, encrypted inbound payload infrastructure, and distributed worker recovery remain open.

Latest Integration webhook dispatch verification: authenticated inbound webhook records now enqueue a stable tenant-scoped `integration.webhook` task, replayed pending events reuse the existing task, successful processing reconciles the original inbound record to `delivered`, and post-delivery replays do not dispatch again. Focused engine coverage passes 52 tests; the full runtime suite passes 173 tests, PostgreSQL contains 23 tests and skips all locally because no service is available, AMIS certification, Canon release validation, and the high-severity dependency audit pass with 0 vulnerabilities. No migration was required; the existing queue schema supports stable idempotent task keys and requeue transitions. This establishes local replay-safe webhook dispatch only; managed key storage, encrypted inbound payload infrastructure, queue visibility management, and distributed dispatch remain open.

Latest Integration queue visibility verification: memory and PostgreSQL task-queue stores now expose tenant-scoped `recoverStale` operations with deterministic visibility timeouts, returning abandoned in-flight tasks to `pending` while leaving fresh claims and other tenants untouched. Focused engine coverage passes 53 tests; the full runtime suite passes 174 tests, PostgreSQL contains 23 tests and skips all locally because no service is available, AMIS certification, Canon release validation, and the high-severity dependency audit pass with 0 vulnerabilities. No migration was required; existing `claimed_at` and queue status columns provide the recovery boundary. This establishes local stale-claim recovery only; distributed ownership, worker liveness coordination, queue monitoring, and production recovery operations remain open.

Latest Integration webhook failure-recovery verification: an adapter failure while processing a queued inbound webhook leaves the tenant-scoped invocation pending, requeues the stable task, prevents cross-tenant processing, and allows a later attempt to deliver and reconcile the same invocation. Focused engine coverage passes 54 tests; the full runtime suite passes 175 tests, PostgreSQL contains 23 tests and skips all locally because no service is available, AMIS certification, Canon release validation, and the high-severity dependency audit pass with 0 vulnerabilities. No migration was required. This establishes local failure-injection and recovery behavior only; secret-managed keys, encrypted inbound payload infrastructure, distributed queue ownership, visibility operations, and distributed event delivery remain open.

Latest Integration webhook contract-boundary verification: after raw-body HMAC authentication and optional decryption, inbound webhook envelopes now require a non-empty tenant identifier and object payload before invocation persistence, while reconciliation envelopes require a non-empty tenant and invocation identifier plus a supported status. Focused HTTP coverage passes 26 tests; the full runtime suite passes 178 tests, PostgreSQL contains 23 tests and skips all locally because no service is available, AMIS certification, Canon release validation, and the high-severity dependency audit pass with 0 vulnerabilities. No migration or Canon change was required. This establishes local authenticated input validation only; secret-managed keys, encrypted inbound payload infrastructure, distributed queue ownership, visibility operations, and distributed event delivery remain open.

Latest Docker Compose deployment verification: Docker Desktop `4.93.0` with Engine `29.8.1` and Compose `5.5.1` builds `nexus-platform:0.1.0`, starts the Canon-backed application and PostgreSQL services, applies migrations, and serves healthy `/health` and `/ready` probes. The Compose hardening profile passes, and all 23 PostgreSQL adapter tests pass from a disposable Node `20-alpine` container attached to the Compose network. This establishes local image and Compose evidence only; managed deployment definition, target-cluster startup, ingress/TLS, secret management, network policy, scaling, and failover remain open.

Latest Communication webhook persistence verification: the existing `PostgresCommunicationWebhookReplayStore` and migration `019_create_nexus_communication_webhook_events.sql` were applied through Docker Compose, and the live PostgreSQL suite passed 23/23 tests, including atomic duplicate-claim rejection, tenant isolation, and input validation. This completes local durable replay-claim evidence only; secret management and distributed event delivery remain open.

Latest readiness-composition verification: the optional HTTP `/ready` endpoint now awaits the configured vector-index provider health probe after embedding-provider health and returns `503` when the vector index is unavailable. Focused e2e coverage passes 20 tests, Knowledge vector-provider coverage passes 22 tests, PostgreSQL passes 22 tests after migrations `001` through `018`, AMIS certification passes, and no migration was required. The post-edit full runtime run contains 137 tests but is not clean because existing timing-sensitive Communication rate-limit and isolated child-process tests intermittently time out under the aggregate run; those focused checks pass in isolation. This establishes local readiness gating only; managed vector-database indexing, scalable ANN retrieval, distributed provider failover, and deployment evidence remain open.

Latest assignment-provider concurrency verification: `CanonAuthorizationAssignmentProvider` preserves tenant, subject, and request correlation across overlapping authorization calls. Focused authorization coverage passes 43 tests, the full runtime suite passes 138 tests, PostgreSQL passes 22 tests after migrations `001` through `018`, AMIS certification, Canon release validation, and high-severity dependency audit pass, and no migration was required. This strengthens local adapter concurrency evidence only; external provider authorization, deployed availability, monitoring, failover, and distributed role-governance operations remain open.

Latest assignment-provider burst verification: the adapter completes a bounded 32-request concurrent authorization burst while preserving one tenant-scoped assignment per request. Focused authorization coverage passes 44 tests, the full runtime suite passes 139 tests, PostgreSQL passes 22 tests after migrations `001` through `018`, AMIS certification, Canon release validation, and high-severity dependency audit pass, and no migration was required. This is bounded local load evidence only; production load, external provider authorization, deployed monitoring, failover, and distributed role-governance operations remain open.

Latest assignment-provider failure-recovery verification: an injected provider outage fails closed as `PROVIDER_UNAVAILABLE`, and a subsequent valid request succeeds without recreating the adapter. Focused authorization coverage passes 45 tests, the full runtime suite passes 140 tests, PostgreSQL passes 22 tests after migrations `001` through `018`, AMIS certification, Canon release validation, and high-severity dependency audit pass, and no migration was required. This establishes local adapter recovery behavior only; external provider resilience, deployed monitoring, failover, and distributed role-governance operations remain open.

Latest assignment-provider input-boundary verification: malformed, empty, and whitespace-only tenant, principal type, subject, role, and institution context is rejected as `CONTRACT_INVALID` before the provider resolver is invoked. Focused authorization coverage passes 46 tests and the full runtime suite passes 141 tests; PostgreSQL passes 22 tests after migrations `001` through `018`, AMIS certification, Canon release validation, and high-severity dependency audit pass, and no migration was required. This strengthens local fail-closed input validation only; external provider deployment, monitoring, failover, and distributed role-governance operations remain open.

Latest revocation evidence: the production identity-provider path now accepts an injected token-revocation checker and fails closed for revoked tokens or checker outages; migrations `017` and `018` provide expiry-aware persistence plus audited revocation mutations, the default production registrar wires readiness and shutdown lifecycle, and bounded expiry cleanup is implemented. External administration APIs and a distributed lifecycle policy remain open.

### 1. Implement the shared platform engines

The runtime must implement the Canon's shared capabilities behind stable contracts:

- Identity Engine and tenant authorization.
- Agent Runtime and worker execution sandbox. **Registration lifecycle, worker inspection, timeout, cancellation, deterministic per-execution token-budget enforcement, configurable UTF-8 execution-context and result memory limits, structured-clone isolation of nested execution input references, explicit module-backed worker-thread and child-process paths with configurable V8 heap limits, bounded force-kill cleanup for non-cooperative child processes after timeout, hardened local Compose application-container settings, and CI validation of the Compose hardening profile implemented; managed container sandbox isolation and deployment evidence remain.**
- Orchestration Engine and task routing. **Initial registered-worker routing, tenant-scoped governed worker handoffs, deterministic least-active-worker balancing, an in-memory FIFO task queue, tenant-scoped memory/PostgreSQL queue stores with acknowledgement/requeue semantics, and a tenant-scoped memory/PostgreSQL worker-capacity registry integrated into optional distributed dispatch with atomic lease release, stale recovery, tenant registration, heartbeats, and shutdown cleanup implemented.**
- Knowledge Engine with governed retrieval and document versioning. **Tenant-scoped deterministic document versioning, ACL checks, in-memory keyword retrieval, PostgreSQL full-text indexing with version and ACL filtering, bounded RAG context assembly, tenant/ACL-filtered cosine vector retrieval with an injectable embedding provider, PostgreSQL embedding-dimension validation, environment-backed HTTP embedding-provider composition without credential ingestion, optional model selection, HTTPS-by-default endpoint enforcement with explicit insecure-development opt-in, authenticated provider health probing with vector metadata and optional readiness integration, bounded status- and transport-aware retries, capped Retry-After handling, request timeouts, optional embedding and vector-index dimension validation, an injected vector-index boundary with environment-configured bounded candidate over-fetch and defensive tenant/ACL filtering, strict remote vector-index request and candidate validation including stable document identity, production rejection of the deterministic embedding fallback without an explicit provider, and an HTTPS HTTP vector-index provider with environment-backed endpoint/timeout configuration and external credential resolution implemented; secret-manager wiring, concrete vector-database indexing, and scalable ANN retrieval remain.**
- Memory Engine with tenant partitioning, retention, and deletion policies. **In-memory and tenant-scoped PostgreSQL persistence slices implemented, including expiration and tenant deletion; durable archival policies remain.**
- Workflow Engine with durable state transitions and timers. **Deterministic transition slice, tenant-scoped PostgreSQL workflow store with optimistic versions, tenant-scoped memory/PostgreSQL durable timer stores, retryable timer claims, and durable workflow event execution implemented.**
- Decision Engine with versioned deterministic rules and explainable outcomes. **Enrollment decision slice and an ordered, validated in-process policy catalog with explainable high-risk escalation implemented; distributed policy storage and broader policy coverage remain.**
- Communication Engine with channel adapters and consent handling. **Provider adapter delivery, durable tenant-scoped history, explicit consent/opt-out blocking, status-aware delivery records, shared memory/PostgreSQL channel rate limiting, bounded retries, dead-letter recording, memory and PostgreSQL provider circuit state with atomic half-open probe ownership, tenant-scoped delivery-status reconciliation, HMAC-authenticated webhooks, and tenant-scoped in-memory and PostgreSQL replay claims implemented; durable replay persistence is locally implemented, while secret-manager integration and distributed event delivery remain.**
- Communication Engine with channel adapters and consent handling. **Provider adapter delivery, durable tenant-scoped history, explicit consent/opt-out blocking, status-aware delivery records, shared memory/PostgreSQL channel rate limiting, bounded retries, dead-letter recording, memory and PostgreSQL provider circuit state with atomic half-open probe ownership, tenant-scoped delivery-status reconciliation, HMAC-authenticated webhooks, tenant-scoped in-memory and PostgreSQL replay claims, and an injectable per-channel webhook secret resolver implemented; managed secret storage/rotation and distributed event delivery remain.**
- Integration Fabric with external-system adapters, retries, circuit breakers, and reconciliation. **Adapter registration, payload transformation, durable tenant-scoped invocation history, bounded retries, dead-letter recording, adapter circuit-breaker reference behavior, an HMAC-authenticated inbound webhook listener that records pending invocations, tenant- and adapter-scoped replay protection for provider event IDs, an injected authenticated inbound payload decryptor boundary, configurable AES-256-GCM outbound adapter payload encryption, tenant-scoped memory/PostgreSQL queue enqueue/claim/acknowledgement integrated with invocation outcomes, distributed memory/PostgreSQL adapter circuit state, and tenant-scoped invocation status reconciliation implemented; secret-manager-backed key management, concrete encrypted inbound payload infrastructure, queue consumer recovery/visibility management, and webhook dispatch remain.**
- Analytics Engine anonymized telemetry reference slice for tenant-scoped execution outcomes, escalation rates, duration, and capacity velocity; durable analytics storage and dashboard delivery remain.
- Security and Governance Engine for reusable policy enforcement.
- Integration Fabric tool registration, connector invocation, payload validation, and adapter policy enforcement.
- Security & Governance authorization for tool discovery and invocation.
- Communication Engine notification, escalation, delivery, consent, and rate-limit controls.

The Canon's authoritative engine registry must be reconciled with any detailed service terminology before these implementations are expanded.

### 2. Complete authorization

OIDC signature validation is not sufficient by itself. Add:

- Trusted tenant claims, Digital Worker principal validation, and permission checks are now derived from verified token claims; provider-specific OIDC issuer, audience, and JWKS contract tests are implemented; OIDC and authorization-registry provider failures fail closed; bounded JWKS cooldown and cache refresh settings are configurable; live rotated-key refresh evidence, expiry-aware PostgreSQL token revocation, default registrar readiness/shutdown wiring, and authenticated administration expiry validation are implemented; cleanup/retention, distributed revocation lifecycle, and broader provider claim contracts remain.
- Canon-backed role and permission mapping for verified human users and Digital Workers is implemented with fail-closed assignment, principal-type, and scope checks. The runtime assignment-provider adapter and registrar composition are covered by local contract/failure tests; external provider operations and broader role coverage remain.
- Extend human-owner authorization to institution-specific ownership registries; verified `institution_id` matching and fail-closed header handling are implemented, while external registry operations remain.
- Extend worker service-principal authorization to worker lifecycle and credential registries.
- Rotated-key exercise evidence after JWKS refresh.
- Short-lived token and revocation strategy.
- Authorization tests for every tenant and role boundary.

### 3. Production data architecture

The runtime now uses versioned migrations through `018_add_nexus_token_revocation_audit.sql` and verifies the migrated schema at startup. Migrations `017` and `018` provide expiry-aware PostgreSQL token-revocation persistence, audited mutation metadata, bounded expired-entry cleanup, and the authenticated external administration mutation; the registrar now schedules that cleanup within one process after readiness and before shutdown. Distributed lifecycle management remains open. Remaining data-architecture work includes:

- Separate migration and application database permissions.
- Indexes for tenant, worker, state, and timestamps.
- Immutable audit rules.
- Retention, archival, and deletion policies.
- Encryption in transit and at rest.
- Recovery runbook and release-artifact presence check are implemented; encrypted S3 backup and isolated PostgreSQL restore are verified on the reference VPS, while point-in-time recovery and high-availability exercise evidence remain.
- High-availability PostgreSQL deployment.

### 4. Deployment and platform infrastructure

Add or complete:

- Dockerfile, deployment guidance, local Compose orchestration with migration ordering, successful Docker image build verification, a live Canon-backed Compose startup with healthy `/health` and `/ready` probes, executable CI/local Compose hardening checks, and an offline-validated Kubernetes deployment profile are implemented; target-cluster deployment evidence and managed worker sandbox isolation remain.
- Pinned Canon release consumption through `NEXUS_CANON_RELEASE`, with runtime, release-gate, Compose, CI, and Kubernetes configuration validation for Canon `1.3.0`.
- Environment-specific configuration.
- Secret-manager integration.
- TLS termination and ingress configuration.
- Gateway-wide rate limiting beyond the Communication Engine's shared runtime limiter.
- Network policies and private database access.
- Horizontal scaling.
- Rolling or blue-green deployment.
- Automatic rollback.
- Migration sequencing during deployment.

### 5. Observability and operations

Request totals, duration summaries, and 4xx/5xx error counters are implemented through an injectable registry and `/metrics`, with HTTP integration coverage. Trace IDs are propagated through response headers and structured request logs. Extend observability with:

- Centralized log collection.
- Metrics for latency, errors, throughput, escalation, confidence, and database health.
- Distributed traces across engines and adapters.
- Dashboards and alerts.
- Log and telemetry redaction.
- SLOs and error budgets.
- Audit-event export and retention.

TLS, rate limiting, and network access controls belong at the gateway or ingress layer and must be distributed across runtime instances.

### 6. Governance and safety

Dispatch and audit authorization checks are extracted into reusable middleware. Broader governance services are still required for:

- Policy enforcement.
- Human approval thresholds.
- High-risk decision escalation.
- Delegation rules.
- Tool permissions.
- Prompt and model governance.
- Data residency and retention.
- Consent and communication preferences.
- Immutable accountability records.

### 7. Testing and evidence

Add:

- OpenAPI and JSON Schema contract tests.
- Real OIDC provider integration tests.
- Multi-tenant authorization tests.
- Migration and rollback tests.
- Concurrent tenant-scoped dispatch idempotency is covered within one registrar instance; cross-instance atomic claims and multi-instance tests remain open.
- Worker execution timeout and cancellation tests are implemented. Full sandbox tests remain.
- Adapter contract tests.
- Load, stress, and capacity tests.
- Failure injection and recovery tests.
- Recovery runbook is documented; executable backup and restore tests remain.
- Security and penetration testing.
- Deployment smoke tests.

### 8. Release governance

Establish:

- Runtime release compatibility checks and pinned Canon release validation are implemented against the Digital Registrar manifest; target-cluster deployment evidence remains open.
- Recovery runbook is required by the release check.
- AMIS Digital Registrar certification is executed as part of the release check; additional sector certifications remain blocked by missing executable manifests and handlers.
- CycloneDX SBOM generation is validated through `npm run release:sbom` for `nexus-platform` `0.1.0` (CycloneDX 1.5, 31 components); the script emits the SBOM to stdout, while artifact retention and signed-build integration remain.
- Contract compatibility checks.
- Release approval gates.
- SBOM generation.
- Signed build artifacts.
- Dependency scanning is currently clean. The `nexus-platform:0.1.0` image is built, but Docker Scout cannot complete its scan without Docker authentication; container scanning evidence remains open.
- Change-management records.
- Incident response and disaster-recovery exercises.

## Application Scenarios

Nexus is a governed digital workforce operating system. Each sector implementation composes shared engines into Digital Workers with an accountable human owner, execution tier, escalation rules, and measurable operational outcomes.

### Education Workforce / AMIS

The Digital Registrar is the first certified representative worker. Certification
covers standard enrollment completion, low-confidence escalation, and tenant
isolation. The remaining AMIS roles are design-only and are not yet certified.

- **Digital Registrar and Admissions Officer:** applicant screening, document verification, eligibility scoring, enrollment, and exception escalation.
- **Digital Timetable and Resource Coordinator:** room, lecturer, and student-group scheduling with conflict escalation.
- **Digital Student Success and Academic Advisor:** attendance and progression monitoring, early interventions, and sensitive welfare escalation.
- **Digital Finance and Fee Auditor:** payment reconciliation, installment plans, clearing certificates, and ledger exception handling.

### Transport and Logistics Workforce / TransConnect

No executable worker manifest or certification currently exists for TransConnect.

- **Digital Fleet Controller and Dispatcher:** vehicle allocation, trip scheduling, route dispatch, and driver assignment.
- **Digital Maintenance and Asset Scheduler:** telemetry monitoring, preventive maintenance, parts approval, and safety escalation.
- **Digital Fare and Revenue Auditor:** ticket, mobile-payment, and cash reconciliation with discrepancy detection.
- **Digital Driver Safety and Compliance Officer:** driving-hour, speed, fatigue, permit, and license monitoring.

### Agriculture Workforce / FarmConnect

No executable worker manifest or certification currently exists for FarmConnect.

- **Digital Agronomy Advisory Specialist:** localized pest, disease, weather, and soil guidance through low-bandwidth channels.
- **Digital Supply Chain and Produce Aggregator:** harvest scheduling, aggregation, quality grading, and logistics coordination.
- **Digital Farmer Onboarding and Credit Profiler:** farmer profiling, acreage verification, input-loan eligibility recommendations, and repayment tracking.

### Faith Workforce / ChurchOS

No executable worker manifest or certification currently exists for ChurchOS.

- **Digital Pastoral Care and Follow-Up Coordinator:** visitor follow-up, member engagement, pastoral visits, and crisis escalation.
- **Digital Stewardship and Financial Auditor:** donation receipting, project funds, budget allocation, and financial transparency.
- **Digital Volunteer and Event Operations Scheduler:** volunteer rosters, facility bookings, service scheduling, and shortage escalation.

### SME Commerce Workforce / LocalVibe

No executable worker manifest or certification currently exists for LocalVibe.

- **Digital Store Operations and Inventory Manager:** stock monitoring, reorder forecasting, supplier purchase orders, and shrinkage escalation.
- **Digital Customer Service and Sales Assistant:** omnichannel inquiries, order processing, stock checks, delivery coordination, and quote preparation.
- **Digital Financial Reconciliation Assistant:** mobile-money and cash reconciliation with suspicious-transaction escalation.

### Cross-cutting applications

The same runtime pattern also supports:

- Public-sector service intake and case management.
- Healthcare administration and supervised care coordination, subject to additional privacy and clinical controls.
- NGO and cooperative beneficiary management.
- Financial operations and reconciliation, subject to financial-regulatory controls.
- Workforce scheduling and field-service dispatch.
- Knowledge-based customer support and internal operations assistants.
- Compliance monitoring and audit preparation.
- Document verification, approvals, and exception workflows.
- Multi-tenant institutional back-office automation.

These cross-cutting applications are architectural patterns, not automatically production-approved products. Each requires its own Canon contract, data classification, risk assessment, accountable human roles, and integration tests.

## Completion Standard

The entire platform is production-ready only when:

1. Shared engines are implemented and contract-tested.
2. At least one representative Digital Worker is certified per target sector.
3. Identity, authorization, persistence, governance, and integrations are production-operated.
4. Deployment, rollback, observability, backup, recovery, and security evidence exists.
5. The runtime consumes the approved and published pinned Canon release and passes conformance checks.
6. Operational owners have accepted the runbooks, SLOs, and incident procedures.
