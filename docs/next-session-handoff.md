# Nexus Platform Next-Session Hand-off

## Current Session Status (2026-12-17)

The AWS reference deployment is live and healthy:

- AWS `eu-north-1`, Ubuntu 26.04.1 LTS, EC2 `t3.small`, Elastic IP
  `51.21.52.232`, and DNS `platform.3bs.ltd`.
- Caddy terminates HTTPS on ports 80/443; application and PostgreSQL ports
  remain private.
- Docker Compose applies migrations before application startup, and systemd
  supervises the Compose stack.
- Cognito JWT validation and governed Digital Registrar dispatch work end to
  end. The verified Canon worker is `DW-AMIS-REGISTRAR-01`.
- PostgreSQL execution persistence works. An encrypted S3 custom-format backup
  was uploaded and restored successfully into an isolated database.
- A daily systemd backup timer is enabled. AWS Systems Manager Session Manager
  access is verified, and public SSH has been removed.
- Google Cloud and Azure artifacts remain preparation work and are not the
  active deployment path.

Do not store or repeat passwords, client secrets, JWTs, Cognito subjects, AWS
credentials, or private keys in this handoff.

### Current Evidence Position

- PostgreSQL execution stores expose a tenant/key advisory-lock transaction boundary used by registrar dispatch, with lookup and save bound to the lock transaction. `npm test` passes 182/182 and all 26 PostgreSQL adapter tests pass in a Node `20-alpine` container on the Compose network after migrations `001` through `019` were applied to a fresh disposable volume. Tests verify two registrar/store instances serialize same-tenant dispatches, same keys remain independent across tenants, and a failed transaction rolls back and releases its lock. The migration runner also pins each migration transaction and ledger write to one client; isolated-schema coverage confirms commit and rollback behavior after an injected ledger failure. No migration was added. This is local database evidence; managed multi-replica deployment and failover evidence remain open.
- Local image and Compose evidence is complete, including healthy `/health` and `/ready`, hardened container settings, migrations `001` through `019`, and live Compose-network PostgreSQL validation `26/26`.
- Live deployment evidence now covers DNS/TLS, firewall/private-port rules, migration-gated startup, authenticated dispatch, PostgreSQL persistence, S3 backup, isolated restore, daily timer configuration, and Session Manager access.
- `npm run build:aca-image` builds image `nexus-platform:devqa` with the pinned Canon runtime manifest and authorization catalog required at startup; focused packaging tests pass 2/2 and the container returns HTTP 200 from `/health`. The image is in Azure ACR pending the Google transition.
- Current workstation validation (2026-11-19): `npm run check` passes; `npm test` passes 193/193, including four focused Google Cloud deployment-runbook checks; AMIS certification and release validation pass; the high-severity dependency audit passes with one moderate `fast-uri` advisory. No PostgreSQL test rerun was needed for this runbook-only slice; the previously recorded Compose-network PostgreSQL run passed 26/26.
- CycloneDX SBOM generation is complete with 31 components. Authenticated container scanning, signed artifacts, and artifact retention remain open because Docker Scout authentication has not been completed.
- Local authorization-provider, token-revocation lease, webhook replay, encrypted inbound webhook, queue-recovery, and sector-worker evidence remains local or in-process evidence. It does not establish managed provider availability, distributed monitoring, failover, or production deployment readiness.

The historical verification notes below are retained for traceability. This section and the roadmap's current next-slice section govern continuation decisions.

### Authoritative phase snapshot

| Phase | Current status | Remaining gate |
| --- | --- | --- |
| Phase 1 — Operational Registrar | Locally hardened and deployed; live closure incomplete | Run live audit-reader verification, restart recovery, timer-fired backup/restore, monitoring, and measured RTO/RPO checks |
| Phase 2 — Organization Governance | Local implementation complete through migrations `020`–`031`; disposable PostgreSQL validation passes `29/29` | Obtain deployed migration, provider-availability, monitoring, and live tenant-isolation evidence |
| Phase 3 — Organization Portal | Not started | Define and release Canon administration contracts before adding public APIs or UI |
| Phase 4 — Worker Platform | Local four-sector reference workers certified | Validate distributed dispatch, sandboxing, capacity, and production deployment |
| Phase 5 — Multi-Instance Resilience | Preparation only | Add replicas, managed PostgreSQL HA/PITR, ingress, distributed ownership, and failover evidence |
| Phase 6 — Compliance and Assurance | Partial local hardening | Complete deployed log controls, PII redaction, audit exports, retention, rotation, and formal assurance workflows |

Current local validation is `npm test` **218/218**, with `npm run check`, `npm run validate:contract`, `npm run verify:vps`, `npm run certify:amis`, and `npm run release:check` passing. `npm run test:postgres` remains unavailable without `DATABASE_URL`; the recorded disposable PostgreSQL evidence is `29/29`. The dependency audit has no high/critical findings and retains the known moderate `fast-uri` advisory.

Latest VPS evidence (2026-12-14): `deploy/vps/` is running on the AWS reference host. `npm run verify:vps` and four focused VPS deployment tests pass. Restart recovery, resource monitoring, timer-fired backup evidence, measured RTO/RPO, and external provider availability remain open.

### Recommended next work

1. Use the approved Session Manager path to run the live audit-reader,
   restart-recovery, timer-fired backup/restore, monitoring, and RTO/RPO checks.
2. Record those results in `docs/phase-1-slo-and-verification.md` and update
   only the corresponding checklist items.
3. Keep Phase 3 blocked until Canon administration contracts are released.
4. Keep multi-instance failover, PITR/HA, managed worker sandboxing, and
   production-scale external providers unchecked until deployment evidence
   exists.

Latest Phase 1 audit-read & CI verification (2026-12-14): hardened `GET /v1/executions/{execution_id}` via `authorizeExecutionRead` in `src/security-governance.js` so production mode requires a verified `tenant_id` claim (preventing unverified `X-Nexus-Tenant-ID` header fallback) before querying the execution store, added `scripts/verify-live-audit.js` (`npm run verify:live-audit`), `deploy/vps/prometheus-alerts.yml`, and `docs/phase-1-slo-and-verification.md`, and fixed `.github/workflows/{runtime-ci,deploy-azure}.yml` (`npm run --silent release:sbom`) + added `verify:vps` to CI. `npm run check`, `npm test` (206/206), `validate:contract`, all five `certify:*` checks, `release:check`, `verify:kubernetes`, and `verify:vps` pass against Canon `1.3.0`; live AWS (`https://platform.3bs.ltd`) / VPS execution of `verify:live-audit`, restart recovery, timer-fired backup/restore, and alert firing remain open until run on the target host.

Latest Phase 2 governance preparation (2026-12-14): added migration `020_create_nexus_authorization_role_assignments.sql` and `PostgresAuthorizationAssignmentStore` with tenant-format, principal-type, Canon-release, and institution-scoped resolution checks. The focused PostgreSQL test is present but skipped because `DATABASE_URL` is unavailable in this workstation session; no live PostgreSQL migration or governance assignment evidence is claimed.

Latest Phase 2 audit hardening (2026-12-14): added migration `021_create_nexus_authorization_assignment_events.sql` and made new assignment creation transactionally record an immutable `assigned` event with actor, reason, trace ID, and timestamp. The focused PostgreSQL test remains skipped because `DATABASE_URL` is unavailable; migration application, rollback, and live assignment/event evidence remain open.

Latest Phase 2 composition verification (2026-12-14): production registrar composition now constructs the PostgreSQL assignment store and validated Canon assignment-provider boundary when `DATABASE_URL` is configured without an explicit assignment provider/store/registry, awaits store readiness, and closes it during service shutdown. An explicit static authorization registry remains an intentional pilot/test dispatch-governance override. Local composition coverage passes 48 authorization tests; real migrated-database execution and live governance evidence remain open.

Latest Phase 2 onboarding preparation (2026-12-14): added migration `022_create_nexus_organization_institutions.sql` and `PostgresOrganizationStore` for tenant organization records, development/pilot/production environment states, institution records linked to tenants, and immutable onboarding creation events. The PostgreSQL test is present but skipped because `DATABASE_URL` is unavailable; no live migration, onboarding, or cross-tenant evidence is claimed.

Latest Phase 2 hierarchy preparation (2026-12-14): added migration `023_create_nexus_departments.sql` and extended `PostgresOrganizationStore` with tenant/institution-scoped departments, parent-department links, and immutable department creation events. The PostgreSQL suite now contains 28 tests but remains skipped without `DATABASE_URL`; no live hierarchy or migration evidence is claimed.

Latest Phase 2 assignment lifecycle preparation (2026-12-14): added migration `024_add_nexus_authorization_assignment_revocation.sql` and extended `PostgresAuthorizationAssignmentStore` with audited soft `unassign` and restoration through `assign`. Revoked assignments remain available for immutable event history but are excluded from authorization resolution; repeated removal is idempotent and restoration records a new `assigned` event. `npm run check` and authorization tests pass 48/48; `npm run test:postgres` discovers 28 tests but skips all 28 because `DATABASE_URL` is unavailable. Migration application, assignment-event persistence, and live tenant-isolation evidence remain open.

Latest Phase 2 catalog-boundary preparation (2026-12-14): production registrar composition now passes the pinned Canon authorization catalog into the durable assignment store. Assignment and removal writes fail before persistence for unknown roles, unsupported principal types, and institution-scoped global roles. No public administration API was added because Canon currently defines assignment-provider semantics rather than organization administration HTTP operations.

Latest Phase 2 provider-resilience preparation (2026-12-14): `CanonAuthorizationAssignmentProvider` now supports a bounded fail-closed circuit guard for repeated `PROVIDER_UNAVAILABLE` outcomes. Calls are suppressed during cooldown and a post-cooldown probe is allowed; no stale authorization fallback is served. Focused authorization coverage passes 49/49, but external provider deployment, monitoring, failover, and distributed evidence remain open.

Latest Phase 2 provider-cache preparation (2026-12-14): production composition exposes an opt-in bounded assignment-response cache through `NEXUS_AUTHORIZATION_CACHE_TTL_MS` and `NEXUS_AUTHORIZATION_CACHE_MAX_ENTRIES`. Only validated healthy responses are cached; expiry and circuit-open states fail closed rather than authorizing from stale provider data. Focused authorization coverage passes 50/50; deployed cache freshness, provider monitoring, and failover evidence remain open.

Latest Phase 2 assignment administration-boundary preparation (2026-12-14): `PostgresAuthorizationAssignmentStore.listAssignments` now supports tenant-scoped active assignment listing, optional institution filtering, and explicit inclusion of revoked historical rows. This is an internal persistence boundary only; no public administration HTTP contract was invented.

Latest Phase 2 assignment audit-read preparation (2026-12-14): `PostgresAuthorizationAssignmentStore.listAssignmentEvents` now provides bounded tenant-scoped retrieval of immutable assignment mutation events, optionally filtered by assignment ID. Returned rows preserve actor, reason, trace ID, and event timestamp metadata; PostgreSQL persistence and cross-tenant read evidence remain pending.

Latest Phase 2 assignment audit immutability preparation (2026-12-14): added migration `025_immutable_nexus_authorization_assignment_events.sql`, which installs a PostgreSQL trigger rejecting updates and deletes against assignment audit events. The PostgreSQL integration test covers both mutation attempts, but all 28 PostgreSQL tests remain skipped locally without `DATABASE_URL`.

Latest Phase 2 organization lifecycle preparation (2026-12-14): added migration `026_add_nexus_organization_lifecycle_events.sql` and `PostgresOrganizationStore.transitionOrganizationStatus`. The store now transactionally records activation, suspension, resumption, and archival lifecycle events, rejects invalid backward transitions, and preserves actor/reason/trace metadata. PostgreSQL execution remains unverified locally.

Latest Phase 2 institution lifecycle preparation (2026-12-14): added migration `027_add_nexus_institution_lifecycle_events.sql` and `PostgresOrganizationStore.transitionInstitutionStatus`. Institution suspension, resumption, archival-compatible transitions, tenant scoping, and audited lifecycle metadata are implemented; PostgreSQL execution remains unverified locally.

Latest Phase 2 onboarding audit-read preparation (2026-12-14): `PostgresOrganizationStore` now exposes bounded tenant-scoped onboarding-event retrieval and institution-scoped department-event retrieval, preserving actor, reason, trace ID, and event timestamp metadata. Focused assertions cover lifecycle ordering, tenant isolation, department filtering, and limit validation; all 28 PostgreSQL tests remain skipped locally because `DATABASE_URL` is unavailable.

Latest Phase 2 authorization observability preparation (2026-12-14): `CanonAuthorizationAssignmentProvider` now exposes injectable callbacks for healthy-cache hits, provider failures, and circuit openings, and production registrar composition maps them to Prometheus counters. Focused authorization coverage passes 50/50; deployed provider monitoring, alert thresholds, and distributed failover evidence remain open.

Latest Phase 2 observability composition verification (2026-12-14): authorization coverage now passes 51/51, including a production registrar test that exercises the supplied metrics registry through a composed durable assignment provider and verifies cache-hit telemetry. Deployed metric scraping and alert delivery remain open.

Latest Phase 2 alert-baseline preparation (2026-12-14): `deploy/vps/prometheus-alerts.yml` now includes warning and critical rules for authorization-provider failures and circuit openings, with offline VPS profile coverage passing 5/5. Prometheus connectivity, alert delivery, and live firing evidence remain pending.

Latest Phase 2 department lifecycle preparation (2026-12-14): added migration `028_add_nexus_department_lifecycle_events.sql` and `PostgresOrganizationStore.transitionDepartmentStatus`. Department active/suspended/archived transitions use tenant/institution row locks and append audited lifecycle events; PostgreSQL execution remains unverified locally.

Latest Phase 2 department audit immutability preparation (2026-12-14): added migration `029_immutable_nexus_department_events.sql`, installing a PostgreSQL trigger that rejects department-event updates and deletes. The integration assertions are present but remain skipped locally without `DATABASE_URL`.

Latest Phase 2 onboarding audit immutability preparation (2026-12-14): added migration `030_immutable_nexus_onboarding_events.sql`, installing a PostgreSQL trigger that rejects onboarding-event updates and deletes. The integration assertions are present but remain skipped locally without `DATABASE_URL`.

Latest Phase 2 department isolation test hardening (2026-12-14): the PostgreSQL organization-store test now explicitly asserts that department lifecycle transitions return no record for a different tenant or institution. The assertions remain skipped locally without `DATABASE_URL`.

Latest Phase 2 lifecycle audit-read hardening (2026-12-14): `PostgresOrganizationStore` now returns persisted `updated_by` metadata from organization, institution, and department creation, listing, and lifecycle-transition reads. Focused assertions verify transition results expose the actor; PostgreSQL execution remains unavailable locally.

Latest Phase 2 audit-read index preparation (2026-12-14): added migration `031_add_nexus_audit_read_indexes.sql` with tenant/entity, tenant/institution/department, and tenant/assignment event indexes supporting the bounded audit retrieval methods. PostgreSQL migration and query-plan evidence remain pending.

Latest Phase 2 audit-read migration gate (2026-12-14): `test/postgres-store.test.js` now verifies the complete migration ledger range `020` through `031` and all three audit-read indexes through PostgreSQL system metadata. The test is included in CI after `npm run db:migrate`, but remains skipped locally without `DATABASE_URL`.

Latest Phase 2 disposable PostgreSQL verification (2026-12-16): a disposable PostgreSQL 16 Compose instance applied migrations `001` through `031`, and all 29 PostgreSQL integration tests passed. This verified Phase 2 tenant/institution isolation, organization/institution/department lifecycle transitions, assignment revocation/restoration, audit-event retrieval, append-only triggers, and audit-read indexes. The disposable database was removed afterward; managed database, deployed monitoring, and live operational evidence remain open.

Latest Phase 2 authorization observability composition verification (2026-12-17): registrar-boundary coverage now exercises provider failure and circuit-open callbacks through the supplied Prometheus registry, alongside the existing cache-hit assertion. Local metric emission is verified; deployed scrape, alert delivery, and live alert-firing evidence remain open.

Latest Phase 2 provider-alert baseline verification (2026-12-17): VPS offline coverage now validates provider-failure and circuit-open Prometheus expressions, persistence windows, warning/critical severity, and operator-facing annotations. Live scraping, alert delivery, and alert firing remain deployment-blocked.

Latest VPS resilience-profile verification (2026-12-17): offline coverage now enforces `unless-stopped` restart policies for app, PostgreSQL, and Caddy plus application PID, memory, and CPU bounds. Live restart recovery, host/container resource monitoring, timer-fired backup evidence, and measured RTO/RPO remain open.

Latest VPS resource-alert baseline verification (2026-12-17): Prometheus rules now cover application container memory above 90% of its configured limit and VPS root filesystem availability below 15%, both sustained for 5 minutes with warning/critical severity respectively. Exporter deployment, live scraping, and alert delivery remain open.

Latest VPS backup-profile preparation (2026-12-17): added `nexus-platform-backup.service`, `nexus-platform-backup.timer`, and an atomic custom-format dump wrapper that records the migration version and SHA-256 checksum with mode `0600` artifacts. Timer-fired execution, off-host upload, isolated restore, and measured RTO/RPO remain open.

Latest VPS backup-artifact verification (2026-12-17): added `scripts/verify-backup-artifact.js` (`npm run verify:backup`) to validate the dump/metadata filename pairing, ISO timestamp, migration version, lowercase SHA-256 format, and checksum match before an artifact is handled or restored. Focused coverage passes 2/2; timer execution, off-host upload, isolated restore, and measured RTO/RPO remain open.

Latest validation after backup-artifact and log-hygiene slices (2026-12-17): `npm run check`, `npm test` (218/218), `npm run validate:contract`, `npm run verify:vps`, `npm run certify:amis`, `npm run release:check`, and `npm audit --audit-level=high` pass. The audit still reports the previously known moderate `fast-uri` advisory and no high/critical findings.

Latest live Phase 1 verification (2026-12-21): audit authorization, restart recovery, timer-fired backup, and isolated restore passed against the AWS reference VPS; the sanitized record is in `docs/Phase-1-verification-sign-off.md`. Phase 1 remains conditional because CloudWatch alarms/host telemetry and automated backup-failure notification were not provisioned or exercised.

Latest HTTP log-hygiene verification (2026-12-17): request completion logs now retain only the normalized URL pathname, excluding query strings that could contain tokens or PII; focused regression coverage is included in the runtime suite. Response routing and request/trace header behavior are unchanged.

## Repository Boundary

Work in `C:\Users\DELL\nexus-platform` for executable runtime changes.

Use `C:\Users\DELL\nexus-canon` for contracts, schemas, worker manifests, governance rules, and Canon validation. The runtime should consume a pinned Canon release before deployment.
Do not implement the complete platform inside the Canon repository. The Canon describes the system; the runtime implements it.

## Current Runtime

The current implementation is the Digital Registrar first vertical slice.

Implemented:

- Agent Runtime process-isolated module workers with configurable V8 heap limits, caller-context isolation, and timeout termination; managed container sandbox isolation remains open.

## Continuation Workflow

Use `.github/prompts/continue-nexus-readiness.prompt.md` to start the next focused readiness increment. It invokes `.github/skills/nexus-production-readiness/SKILL.md`, which owns the repeatable procedure for selecting the next unchecked roadmap item, preserving the Canon/runtime boundary, adding focused tests, validating migrations, running release checks, and updating this handoff plus the roadmap.

The prompt is an entry point, not a second source of truth. Capability status and work order remain owned by `docs/production-readiness-roadmap.md`; this document records the verified current state and the next recommended continuation.

The Canon `1.3.0` release gate is complete and the runtime pin is verified. For any future Canon expansion, repeat the Canon release-readiness checklist before changing the runtime pin or claiming compatibility with that release.

## Verified Commands

Run from `C:\Users\DELL\nexus-platform`:

```powershell
npm run check
npm run db:migrate
npm test
npm run test:postgres
npm run verify:container
npm run verify:kubernetes
npm run verify:vps
npm run certify:amis
npm run release:check
npm audit --audit-level=high
```

Current validation evidence: runtime syntax checks and 186 runtime tests pass, including Slice 1 OpenAPI/JSON Schema contract checks (`execution-record.schema.json`, `token-revocation-request.schema.json`, `error-payload.json`), atomic concurrent `(tenant_id, idempotency_key)` store convergence and `replayed: true` registrar behavior, 24-request 3-tenant concurrent burst isolation, `503` readiness and `503 REVOCATION_UNAVAILABLE` failure injection, and payload/JWT/spoofed-header security boundaries. Slice 2 extended `.github/workflows/runtime-ci.yml` (pinned Canon `v1.3.0` checkout, contract/certification/release gates, 90-day CycloneDX SBOM artifact upload, Trivy container scanning, and conditional Cosign OIDC signing/attestation) and added `.github/workflows/deploy-azure.yml` for environment-gated `aca-dev`/`aca-qa`/`aks-staging` rollouts and HTTP smoke tests, alongside ConfigMap key-to-path projections in `deploy/kubernetes/nexus-platform.yaml`. No migration was required. Kubernetes profile validation (`verify:kubernetes`), all five sector certifications (`amis`, `agronomy`, `pastoral`, `inventory`, `fleet`), contract/release validation (`Digital Registrar 1.3.0`), workflow YAML syntax validation, and high-severity dependency audit pass (0 high/critical vulnerabilities). In this container shell without Docker or `DATABASE_URL`, `verify:container` cannot run (`docker` unavailable) and `test:postgres` skips all 23 tests; live GitHub runner container scan/signing outputs and target-environment deployment smoke tests remain open until executed on GitHub Actions / Azure.

The latest assignment-provider input-boundary verification rejects malformed, empty, and whitespace-only tenant, principal type, subject, role, and institution context as `CONTRACT_INVALID` before transport. Focused authorization coverage passes 46 tests and the full runtime suite passes 141 tests; PostgreSQL passes 22 tests after migrations `001` through `018`, AMIS certification, Canon release validation, and high-severity dependency audit pass, with no migration required. This is local fail-closed input validation only; external provider deployment, monitoring, failover, and distributed role-governance operations remain open.


The current verified result is 107 runtime tests passing. The remote vector-index provider validates tenant/principal-scoped search requests, configured query embedding dimensions, candidate shape, stable document identity, and candidate embedding dimensions before local ranking. PostgreSQL Knowledge retrieval requests a bounded remote candidate window configured by `NEXUS_KNOWLEDGE_VECTOR_INDEX_OVERFETCH` (default 2, maximum 10), then reapplies tenant/ACL filtering and local ranking. Production OIDC provider wiring is covered for issuer, audience, JWKS URL, fail-closed configuration, provider outage handling, bounded JWKS cooldown/cache refresh settings, live signing-key rotation refresh, expiry-aware PostgreSQL token revocation, bounded in-process retention scheduling, default registrar readiness/shutdown lifecycle, and the authenticated `POST /v1/identity/token-revocations` administration route with `nexus:token-revocation:admin`; distributed revocation lifecycle and ownership, external authorization-provider evidence, managed vector-database provisioning, concrete ANN implementation, production model operations, live target-cluster deployment, and managed worker sandbox evidence remain open.

The latest PostgreSQL verification is 21 adapter tests passing in a freshly built app image against the running Compose database after migrations `001` through `018`, including the transaction-scoped token-revocation retention lease, audited expiry-aware token revocation and identity-provider composition, Communication shared circuit state, pre-pool rejection of invalid Knowledge vector-index over-fetch configuration, environment-backed HTTP embedding-provider composition, and production rejection of the deterministic Knowledge embedding fallback. The runtime suite passes 114 tests, including the authenticated revocation administration route, bounded retention scheduler lifecycle and overlap protection, registrar revocation-store readiness/shutdown wiring, and bounded force-kill cleanup for a non-cooperative Agent Runtime child process after timeout. Migration `018` adds the audited revocation columns. Run PostgreSQL tests from the Compose network because this workstation's host PostgreSQL service owns port `5432`; the app's internal database URL is `postgres://nexus:nexus@postgres:5432/nexus`. For a separately managed PostgreSQL instance, enter its full connection URL through a hidden PowerShell prompt for the current session:

Docker Desktop `desktop-linux` now has verified local Compose evidence: the Canon-backed app and PostgreSQL services start healthy, `/health` and `/ready` return 200, the app image builds successfully, and the app container enforces a read-only root, dropped capabilities, no-new-privileges, bounded PID/memory/CPU resources, and a read-only Canon mount. Runtime and release checks now require Canon release `1.3.0` when pinned, and production requires the pin explicitly. Managed worker sandbox isolation and managed-service deployment remain open.

```powershell
$databaseUrl = Read-Host 'Enter the full DATABASE_URL' -AsSecureString
$env:DATABASE_URL = [System.Net.NetworkCredential]::new('', $databaseUrl).Password
npm run test:postgres
```

Do not commit credentials. Do not use the file store for multiple production instances.

## Production Configuration

The latest PostgreSQL verification is 21 adapter tests passing in a freshly built app image after migrations `017_create_nexus_token_revocations.sql` and `018_add_nexus_token_revocation_audit.sql`. The `PostgresTokenRevocationStore` provides expiry-aware lookup, bounded `FOR UPDATE SKIP LOCKED` cleanup, a transaction-scoped advisory retention lease, required administrator/reason metadata, and identity-provider composition; the default production registrar owns readiness and shutdown wiring. The authenticated external administration route requires `nexus:token-revocation:admin` and records the verified administrator subject and reason; deployed distributed retention monitoring, failover, and managed deployment remain open. The PostgreSQL Knowledge store now composes the environment-backed HTTP embedding provider when `NEXUS_KNOWLEDGE_EMBEDDING_ENDPOINT` is configured; production without an explicit endpoint/provider still fails closed. Managed model operations, vector-database provisioning, and scalable ANN deployment remain open.

The latest distributed retention verification adds `PostgresTokenRevocationStore.withRetentionLease`, using a transaction-scoped PostgreSQL advisory lock to prevent concurrent runtime instances from performing the same cleanup batch. A contending instance skips cleanup and the lock releases with the transaction. This is a database lease boundary, not deployed multi-instance evidence; lease monitoring, failover operations, external authorization-provider evidence, and managed deployment remain open.

The latest lease observability verification adds an injectable scheduler callback for skipped distributed ownership. The callback fires without invoking direct cleanup and the scheduler returns zero for the skipped batch. Focused authorization coverage passes 17 tests and the full runtime suite passes 109 tests; deployed metrics, monitoring, failover exercises, and external authorization-provider evidence remain open.

The latest registrar observability verification forwards `onRevocationCleanupLeaseSkipped` into the default retention scheduler factory. The focused registrar lifecycle test verifies the exact callback wiring; readiness and shutdown behavior remain unchanged. This is composition wiring only, not deployed monitoring or failover evidence.

The latest retention observability hardening contains exceptions raised by `onRevocationCleanupLeaseSkipped`, reports them through the scheduler's `onError` boundary, and preserves a zero result for the skipped batch without direct purge execution. Focused authorization coverage passes 18 tests, the full runtime suite passes 110 tests, and the Compose-network PostgreSQL suite passes 21 tests. This remains local/runtime evidence; deployed lease metrics, monitoring, failover exercises, and external authorization-provider evidence remain open.

The latest retention metrics verification wires default server composition to the existing Prometheus-compatible metrics registry and increments `nexus_token_revocation_retention_lease_skips_total` when a distributed lease is contended. Focused authorization coverage passes 19 tests and the full runtime suite passes 111 tests; PostgreSQL remains at 21 tests with no migration. This is a local scrapeable signal, not deployed monitoring or failover evidence.

The latest retention failure-metrics verification also wires scheduler errors to `nexus_token_revocation_retention_cleanup_errors_total` through the default server metrics registry. Focused authorization coverage passes 20 tests and the full runtime suite passes 112 tests; PostgreSQL remains at 21 tests with no migration. This is local error counting only, not deployed alerting, failover, or managed retention evidence.

The latest retention completion-metrics verification reports successful deleted-row volume as `nexus_token_revocation_retention_deleted_total`, while containing completion callback failures through the scheduler error boundary. Focused authorization coverage passes 21 tests and the full runtime suite passes 113 tests; PostgreSQL remains at 21 tests with no migration. This is local cleanup telemetry only, not deployed dashboards, alerting, failover, or managed retention evidence.

The latest revocation input verification validates optional `expires_at` values at the authenticated administration boundary and rejects malformed date-time input before the revocation store can mutate state. The focused HTTP suite passes 19 tests; the full runtime suite passes 113 tests; PostgreSQL remains at 21 tests. This is local contract enforcement only and does not establish external authorization-provider evidence, distributed ownership, deployed monitoring/failover, or managed retention.

The latest authorization-boundary verification contains exceptions from an injected authorization registry and maps them to the existing `AUTHORIZATION_REGISTRY_DENIED` production denial. Focused authorization coverage passes 22 tests and the full runtime suite passes 114 tests; PostgreSQL remains at 21 tests with no migration. This is a local fail-closed boundary, not evidence of an available external provider, deployed monitoring, failover, or managed authorization-registry operations.

The latest error-vocabulary verification adds the runtime operational error codes to the Canon error payload schema and centralizes Canon-required `trace_id`, `timestamp`, and `escalation_required` metadata for HTTP errors. Malformed JSON now returns `INVALID_REQUEST` while preserving the caller-supplied trace ID. Focused HTTP coverage passes 19 tests, the full runtime suite passes 114 tests, the Compose-network PostgreSQL suite passes 21 tests, contract validation, AMIS certification, release validation, and dependency audit pass, and no migration was required. The PostgreSQL revocation-store close path now waits for asynchronous schema verification before ending its pool, fixing the live retention-lease test race.

The latest live revocation-provider verification serves a real RS256 JWKS key locally, verifies issuer, audience, signature, and `kid` through the production identity-provider path, and rejects the verified token through the `jti` revocation boundary. Focused authorization coverage passes 23 tests, the full runtime suite passes 115 tests, the fresh-image Compose-network PostgreSQL suite passes 21 tests, AMIS certification and release validation pass, and the high-severity dependency audit reports no vulnerabilities. This is local provider-contract evidence only; external authorization service operations, deployed retention monitoring, and distributed failover remain open.

The latest revocation permission-boundary verification accepts the canonical global `nexus:token-revocation:admin` permission for both a human administrator and an additional Digital Worker administrator, while an authenticated principal without that permission remains denied. Focused HTTP coverage passes 19 tests and the full runtime suite passes 115 tests; no migration or policy change was required. Canon now defines and validates the initial role-to-permission catalog. Runtime authorization still consumes explicit verified permissions, so role-claim resolution and its fail-closed contract remain open.

The latest role-resolution verification loads the pinned Canon `1.3.0` authorization catalog and resolves verified `nexus_roles` only after principal-type, scope, and trusted assignment checks. Derived permissions are unioned with explicit verified permissions, while unknown roles, missing assignments, principal mismatches, scope violations, and unassigned global Digital Worker authority fail closed. Focused authorization coverage passes 30 tests and the full runtime suite passes 122 tests; syntax checks, AMIS certification, Compose hardening, Kubernetes profile validation, release validation, and high-severity audit pass. The local PostgreSQL command skipped all 21 tests because no PostgreSQL service was available in that shell; prior fresh-image PostgreSQL evidence remains valid. The external assignment-provider adapter is now implemented and separately tested; deployed role-governance evidence remains open.

The latest institution-owner verification accepts tenant-only assignments and institution-specific assignments only when the verified `institution_id` claim matches. Cross-institution, missing-context, and unverified institution-header cases fail closed. Focused authorization coverage passes 34 tests. The full runtime suite previously passed 125/125; after the final regression test it reached 126 tests with one intermittent unrelated child-process failure, and that isolated test passed on rerun. Syntax checks, AMIS certification, Compose hardening, Kubernetes profile validation, release validation, and high-severity audit pass. The local PostgreSQL command skipped all 21 tests because no PostgreSQL service was available in this shell. External assignment-provider operations remain open only at the deployed availability, monitoring, and failover level.

The latest assignment-provider verification validates Canon `1.3.0` responses, bounded provider execution, tenant/institution matching, duplicate detection, and fail-closed handling for provider outage, timeout, malformed response, unsupported release, and contract violations. Focused authorization/provider coverage passes 41 tests and the full runtime suite passes 133 tests. Registrar integration confirms the assignment provider resolves roles while the existing authorization registry continues to govern dispatch ownership. No migration was required. This is local adapter evidence, not deployed external-provider or distributed role-governance evidence.

The latest Knowledge vector-index composition verification makes `PostgresKnowledgeStore` select the environment-configured HTTP vector-index provider when no explicit index is supplied, while preserving explicit injection precedence and forwarding the external API-key resolver and transport boundaries. The Knowledge vector-provider suite passes 20 tests; Docker-network validation applied migrations `001` through `018` and passed all 22 PostgreSQL adapter tests, including the live composition test. No migration was required for this slice. Managed vector-database provisioning, concrete ANN deployment, and scalable retrieval remain open.

The latest production dispatch verification serves a real RS256 JWT from a live local HTTP JWKS endpoint, verifies it through the production identity provider, and authorizes it through registrar dispatch with tenant, worker, and human-owner governance. Focused authorization/provider coverage passes 42 tests and the full runtime suite passes 134 tests; AMIS certification, release validation, and PostgreSQL validation through migration `018` pass. External provider deployment, distributed retention monitoring/failover, and managed deployment remain open. The high-severity dependency audit did not return a usable result in this environment.

The latest vector-index health verification adds an authenticated, timeout-bounded `healthCheck()` to the environment-backed HTTP vector-index provider. It returns configured dimension metadata and fails closed when the upstream responds with an error. Focused Knowledge vector-provider coverage passes 22 tests and the full runtime suite passes 136 tests; PostgreSQL passes 22 tests, AMIS certification and release validation pass, and the high-severity dependency audit reports 0 vulnerabilities. This remains local provider evidence; managed vector-database indexing and scalable ANN deployment remain open.

The latest vector-index health-resilience verification makes the authenticated HTTP vector-index `healthCheck()` retry transient upstream statuses and transport failures within the configured bounded attempt and delay policy before failing closed. Focused Knowledge vector-provider coverage passes 25 tests and the full runtime suite passes 144 tests on a clean rerun; PostgreSQL passes 22 tests after migrations `001` through `018`, AMIS certification, Canon release validation, and high-severity dependency audit pass, with no migration required. This is local provider readiness resilience only; managed vector-database indexing, production model operations, and scalable ANN deployment remain open.

The latest vector-index health-contract verification accepts optional upstream dimension metadata, returns it when no local dimension is configured, and rejects invalid or conflicting metadata while preserving bodyless successful health responses. Focused Knowledge vector-provider coverage passes 26 tests; the aggregate runtime suite records 147/148 passing because the existing timing-sensitive Agent Runtime child-process test timed out at 5 seconds. No migration was required, and PostgreSQL remains unavailable locally with all 22 tests skipped. Managed vector-database indexing, production model operations, and scalable ANN deployment remain open.

The latest embedding model-contract verification makes the environment-backed HTTP embedding provider reject invalid or conflicting optional model metadata while preserving compatibility with responses that omit it. Focused Knowledge vector-provider coverage passes 27 tests. No migration was required; the last trustworthy aggregate runtime evidence remains 147/148 with the known Agent Runtime child-process timeout, and PostgreSQL remains unavailable locally with all 22 tests skipped. Managed model operations, vector-database indexing, and scalable ANN deployment remain open.

The latest vector candidate identity verification deduplicates defined stable document IDs after tenant and principal filtering and before local ranking, while preserving compatibility with legacy in-memory fixtures without IDs. Remote HTTP candidates still require non-empty stable IDs. Focused Knowledge vector-provider coverage passes 28 tests. No migration was required; the last trustworthy aggregate runtime evidence remains 147/148 with the known Agent Runtime child-process timeout, and PostgreSQL remains unavailable locally with all 22 tests skipped. Managed vector-database indexing and scalable ANN deployment remain open.

The latest vector candidate ACL-contract verification rejects empty or non-string `allowedPrincipals` entries from the remote HTTP vector index before tenant/principal filtering and ranking. Focused Knowledge vector-provider coverage passes 29 tests; the full runtime suite passes 151/152, with the existing Agent Runtime child-process test timing out after 5 seconds. PostgreSQL skips all 22 tests because no local service is available; AMIS certification, Canon release validation, and high-severity dependency audit pass with 0 vulnerabilities. No migration was required. Managed vector-database indexing and scalable ANN deployment remain open.

The latest vector result-bound verification makes the remote HTTP vector-index provider reject responses containing more candidates than the requested limit before local ranking. Focused Knowledge vector-provider coverage passes 30 tests; syntax checks and the full runtime suite pass 153/153. PostgreSQL remains unavailable locally and skips all 22 tests; AMIS certification, Canon release validation, and high-severity dependency audit pass with 0 vulnerabilities. No migration was required. This is a local bounded-response safeguard only; managed vector-database indexing and scalable ANN deployment remain open.

The latest vector ranking-integrity verification makes cosine similarity reject non-finite values in injected or in-memory query and candidate embeddings before producing a ranking score. Focused Knowledge vector-provider coverage passes 31 tests; syntax checks and the full runtime suite pass 154/154. PostgreSQL remains unavailable locally and skips all 22 tests; AMIS certification, Canon release validation, and high-severity dependency audit pass with 0 vulnerabilities. No migration was required. This is local fail-closed retrieval integrity only; managed vector-database indexing and scalable ANN deployment remain open.

The latest retention failure-recovery verification adds focused coverage proving that a distributed token-revocation lease-provider failure is surfaced without leaving the scheduler overlap guard stuck; a later run can acquire the lease and complete cleanup. Focused authorization coverage passes 47 tests and the full runtime suite passes 145 tests; syntax checks, AMIS certification, Canon release validation, and high-severity dependency audit pass. The local PostgreSQL command skipped its 22 tests because no PostgreSQL service was available in this shell; prior Docker-network `22/22` evidence remains unchanged. This remains local scheduler recovery evidence; distributed lease monitoring, failover exercises, external authorization-provider deployment, and managed retention remain open.

The latest Communication webhook replay verification requires a tenant-scoped provider `event_id` and claims each authenticated event once in the server's injected in-memory replay store. Duplicate events return `replayed: true` without a second delivery reconciliation, while the same event ID remains independent across tenants. Focused HTTP coverage passes 20 tests and the full runtime suite passes 145 tests; syntax checks, AMIS certification, Canon release validation, and high-severity dependency audit pass, with no migration required. PostgreSQL skipped all 22 tests because no service was available in this shell; prior Docker-network evidence remains unchanged. Durable replay storage, secret-manager integration, and distributed event delivery remain open.

The latest Communication webhook secret-boundary verification adds an injected asynchronous per-channel secret resolver while retaining the static local map fallback. Focused HTTP coverage passes 22 tests; the aggregate runtime suite records 145/147 passing because the existing timing-sensitive Agent Runtime worker-thread and child-process tests each timed out at 5 seconds on rerun. Syntax checks, AMIS certification, Canon release validation, and high-severity dependency audit pass, with no migration required. PostgreSQL skipped all 22 tests because no service was available in this shell; prior Docker-network evidence remains unchanged. This is a resolver boundary only; managed secret storage, rotation, durable replay protection, and distributed event delivery remain open.

The latest Communication durable replay-store verification adds an injectable PostgreSQL replay store that atomically claims `(tenant_id, event_id)` pairs through migration `019`, while preserving the in-memory server default. Focused HTTP coverage passes 23 tests; the full runtime suite passes 154/154, syntax checks, AMIS certification, Canon release validation, and high-severity dependency audit pass with 0 vulnerabilities. The PostgreSQL suite contains 23 tests, including the replay-store test, but all 23 are skipped because no local service is available; migration `019` is not live-verified in this shell. Managed secret storage/rotation and distributed event delivery remain open.

The latest Integration AES-GCM verification adds `createAesGcmWebhookDecryptor` to adapt the existing AES-256-GCM transport to authenticated inbound webhooks. Focused HTTP coverage passes 1/1 for successful decryption and tamper rejection before persistence; the full runtime suite passes 179/179, and no migration was required. This is concrete local encrypted-payload evidence only; managed key storage/rotation, distributed queue ownership, webhook delivery, and deployment operations remain open.

The latest Integration inbound decryptor verification verifies the HMAC over the exact raw webhook body before invoking an optional injected decryptor, then parses the decrypted JSON for invocation recording. Focused HTTP coverage passes 23 tests; the aggregate runtime suite records 145/147 passing because the existing timing-sensitive Agent Runtime worker-thread and child-process tests each timed out at 5 seconds. Syntax checks, AMIS certification, Canon release validation, and high-severity dependency audit pass. PostgreSQL skipped all 22 tests because no service was available in this shell; prior Docker-network `22/22` evidence remains unchanged, and no migration was required. This is an authenticated local decryptor boundary only; managed key storage, concrete encryption, encrypted-payload lifecycle, queue recovery, webhook dispatch, and distributed operations remain open.

The latest readiness-composition verification wires the optional vector-index provider health probe into `/ready`; a healthy provider permits `200`, while a failed provider produces `503` after embedding-provider checks. Focused e2e coverage passes 20 tests, Knowledge vector-provider coverage passes 22 tests, PostgreSQL passes 22 tests after migrations `001` through `018`, and AMIS certification passes. No migration was required. The post-edit aggregate runtime run contains 137 tests but remains non-clean because existing timing-sensitive Communication rate-limit and isolated child-process tests intermittently time out; the rate-limit check passes in isolation. Managed vector-database indexing, scalable ANN retrieval, distributed provider failover, and deployment evidence remain open.

The latest assignment-provider concurrency verification adds overlapping authorization coverage and confirms request-specific tenant, subject, and request IDs remain isolated. Focused authorization coverage passes 43 tests and the full runtime suite passes 138 tests; PostgreSQL passes 22 tests after migrations `001` through `018`, AMIS certification, Canon release validation, and high-severity dependency audit pass, with no migration required. External provider deployment, authorization monitoring, failover, and distributed role-governance operations remain open.

The latest assignment-provider burst verification exercises 32 simultaneous authorization calls and confirms each receives its own tenant-scoped assignment. Focused authorization coverage passes 44 tests and the full runtime suite passes 139 tests; PostgreSQL passes 22 tests after migrations `001` through `018`, AMIS certification, Canon release validation, and high-severity dependency audit pass, with no migration required. This remains bounded local load evidence, not production capacity or deployed provider evidence.

The latest assignment-provider failure-recovery verification injects a provider outage, confirms fail-closed `PROVIDER_UNAVAILABLE` behavior, and then confirms a subsequent valid authorization succeeds. Focused authorization coverage passes 45 tests and the full runtime suite passes 140 tests; PostgreSQL passes 22 tests after migrations `001` through `018`, AMIS certification, Canon release validation, and high-severity dependency audit pass, with no migration required. This remains local adapter recovery evidence, not deployed provider resilience or distributed failover evidence.

Production requires:

- `NODE_ENV=production`
- `DATABASE_URL`
- `NEXUS_OIDC_ISSUER`
- `NEXUS_OIDC_AUDIENCE`
- `NEXUS_OIDC_JWKS_URL`
- `NEXUS_OIDC_JWKS_COOLDOWN_MS` and `NEXUS_OIDC_JWKS_CACHE_MAX_AGE_MS` optionally bound remote JWKS refresh behavior; defaults are 30 seconds and 10 minutes.
- `NEXUS_CANON_PATH` or the default sibling Canon path
- `NEXUS_CANON_RELEASE` pinned to the mounted Canon Digital Registrar manifest version; required when `NODE_ENV=production`
- `NEXUS_KNOWLEDGE_EMBEDDING_ENDPOINT`, `NEXUS_KNOWLEDGE_EMBEDDING_MODEL`, and `NEXUS_KNOWLEDGE_EMBEDDING_DIMENSIONS` configure the environment-backed HTTP embedding provider; insecure HTTP is local-development only, and API keys must come from an external resolver.
- `NEXUS_KNOWLEDGE_VECTOR_INDEX_ENDPOINT`, `NEXUS_KNOWLEDGE_VECTOR_INDEX_DIMENSIONS`, `NEXUS_KNOWLEDGE_VECTOR_INDEX_TIMEOUT_MS`, `NEXUS_KNOWLEDGE_VECTOR_INDEX_MAX_ATTEMPTS`, `NEXUS_KNOWLEDGE_VECTOR_INDEX_RETRY_DELAY_MS`, and `NEXUS_KNOWLEDGE_VECTOR_INDEX_MAX_RETRY_DELAY_MS` configure the HTTP vector-index provider; insecure HTTP is local-development only, and API keys must come from an external resolver.
- `NEXUS_KNOWLEDGE_VECTOR_INDEX_OVERFETCH` configures the PostgreSQL Knowledge store's remote candidate over-fetch factor; it defaults to `2` and accepts values from `1` through `10`.
- `NEXUS_CAPACITY_SCHEDULING=true` to enable distributed worker leases
- `NEXUS_INSTANCE_ID` when capacity scheduling is enabled

Protected production requests require `Authorization: Bearer <JWT>`.

## Current Important Files
- `src/identity-provider.js`: environment-backed local and production OIDC verification with injectable JWKS and JWT verification boundaries.
- `src/authorization.js`: verified-claim authorization context, Canon role resolution, and fail-closed registry boundary.
- `docs/authorization-role-claims.md`: runtime role-claim, assignment, scope, and Digital Worker authority contract.
- `test/authorization.test.js`: production OIDC provider-contract, role-resolution, and tenant/worker authorization tests.
- `src/task-queue.js`: tenant-scoped memory/PostgreSQL durable queue stores used by Integration processing.
- `src/webhook-auth.js`: shared raw-body HMAC verification for Communication and Integration webhooks.
- `test/e2e.test.js`: HTTP behavior and optional embedding-provider readiness tests.
- `test/engines.test.js`: shared engine behavior tests.
- `test/execution-store.test.js`: memory-store tests.
- `test/postgres-store.test.js`: live PostgreSQL adapter tests, including Knowledge embedding-dimension rejection.
- `scripts/validate-contract.js`: Canon OpenAPI and JSON Schema contract validation.
- `docs/production-readiness-roadmap.md`: complete remaining work and application catalog.
- `docs/operations-runbook.md`: operational procedures.
- `../nexus-canon/04-blueprint/schemas/core-engines-openapi.yaml`: Canon API contract.

Latest Integration webhook dependency-failure verification: injected secret-resolver and authenticated payload-decryptor exceptions now return generic `503 INTEGRATION_UNAVAILABLE` responses without exposing provider error details or persisting an invocation. Focused HTTP tests pass 2/2 and the full runtime suite passes 177/177; `npm run check`, AMIS certification, Canon release validation, and the high-severity dependency audit pass (0 vulnerabilities). The PostgreSQL suite has 23 tests, all skipped because no database connection is configured in this environment. No migration was required. Managed secret storage, concrete encrypted-payload lifecycle, distributed queue ownership, and deployment evidence remain open.

Latest Docker Compose deployment verification: Docker Desktop `4.93.0` with Engine `29.8.1` and Compose `5.5.1` built `nexus-platform:0.1.0`, started the Canon-backed application and PostgreSQL services, applied migrations, and returned `200` from `/health` and `/ready`. The Compose hardening profile passed, and all 23 PostgreSQL adapter tests passed in a disposable Node `20-alpine` container attached to the Compose network. This is local image and Compose evidence only; managed deployment, target-cluster startup, ingress/TLS, secret management, network policy, scaling, and failover remain open.

Latest Communication webhook persistence verification: the existing `PostgresCommunicationWebhookReplayStore` and migration `019_create_nexus_communication_webhook_events.sql` were applied through Docker Compose, and the live PostgreSQL suite passed 23/23 tests, including atomic duplicate-claim rejection, tenant isolation, and input validation. This completes local durable replay-claim evidence only; secret management and distributed event delivery remain open.

Latest SBOM and container-scan verification: `npm run release:sbom` emitted valid CycloneDX 1.5 metadata for `nexus-platform` `0.1.0` with 31 components. `docker scout cves nexus-platform:0.1.0` reached the local image but exited because Docker authentication is required. This establishes local SBOM-generation evidence only; authenticated container scanning, signed artifacts, artifact retention, and managed deployment remain open.

## Next Recommended Work Order
- Agriculture, Faith, SME, and Transport now have local in-process execution and certification; the combined local four-sector slice is complete, while managed worker sandboxing, distributed dispatch, and deployment evidence remain open.
- When a managed target is approved and accessible, verify the advisory-lock behavior in a multi-replica deployment and exercise failover; local PostgreSQL coverage is complete but does not establish deployment readiness.
- Integration queue recovery, replay-safe webhook dispatch, local stale-claim recovery, inbound webhook failure recovery, generic handling of injected secret/decryptor provider failures, and authenticated envelope validation now have focused coverage; continue adding locally verifiable persistence and security tests while distributed ownership, queue monitoring, managed key storage, and encrypted inbound payload infrastructure remain open.
- Continue the remaining locally verifiable contract, provider-authorization, load, failure-injection, and security tests; same-instance concurrent idempotency is now covered. Defer deployment smoke tests until a target environment exists.
- Authenticate Docker Scout or provide another approved scanner, capture container findings, and add signed-artifact and retention workflow evidence; managed deployment remains separate.
- Install the backup service and timer on the reference VPS, run `npm run verify:backup` against one produced dump, upload it to encrypted/versioned storage, and restore it into an isolated database while recording RTO/RPO.
- When infrastructure is available, connect the Knowledge vector-index boundary to a managed vector database with concrete ANN deployment evidence.
- Exercise the assignment provider and Kubernetes in deployed environments for external authorization, distributed revocation, and managed worker sandbox evidence.

## Working Rules

- Read the relevant Canon contract before implementing a runtime feature.
- Make contract changes in `nexus-canon`, validate them, then update the runtime.
- Keep runtime changes in `nexus-platform`.
- Add a focused test with every behavior change.
- Run the narrow validation immediately after each edit, then run the full suite.
- Do not claim the entire platform is production-ready while only the Digital Registrar slice is implemented.
- Avoid committing secrets, generated local data, or ad hoc production configuration.

## Resume Prompt

Continue in `C:\Users\DELL\nexus-platform` using `.github/prompts/continue-nexus-readiness.prompt.md`.

For shared development, continue with Google Cloud: install/configure `gcloud`, confirm the active project and billing/credit details, verify `africa-south1` product/tier availability and pricing, and create a budget alert. Review and approve expected costs before provisioning Artifact Registry, Cloud SQL, or Cloud Run. Run the migration Job and verify it succeeds before deploying the service. Keep Azure resources until the Google path is verified; seek explicit approval before deleting them. Do not claim cloud evidence until Google resources exist and tests run there. The production target remains undecided within Google Cloud.

The first deployment-blocked work remains external authorization-provider evidence, distributed token-revocation lease monitoring and failover, managed secret/key storage, distributed queue/event delivery, managed worker sandboxing, and target-cluster deployment evidence. Do not claim those capabilities from local tests. Preserve the Canon/runtime boundary, add focused tests for each behavior change, and run the full validation commands before closing any implementation task.
