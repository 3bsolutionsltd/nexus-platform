# Nexus Platform Production Readiness Checklist

This checklist tracks verified runtime capability separately from remaining platform work. A checked item means the current reference slice is implemented and tested; it does not mean the entire platform is production-ready.

## Runtime Foundation

- [x] Preserve the Canon/runtime repository boundary.
- [x] Run the Digital Registrar HTTP vertical slice.
- [x] Verify OIDC/JWT configuration and local development authentication.
- [x] Verify production OIDC issuer, audience, and JWKS provider contract wiring with fail-closed configuration.
- [x] Verify production OIDC/JWKS provider outages fail closed as authentication failures.
- [x] Contain authorization-registry provider failures as fail-closed production denials.
- [x] Align runtime HTTP operational error codes and required Canon error metadata.
- [x] Validate the Canon OpenAPI document and referenced error JSON Schema with focused contract checks.
- [x] Configure bounded production OIDC JWKS cooldown and cache refresh windows through validated environment settings.
- [x] Exercise production JWKS refresh after a signing-key rotation.
- [x] Verify a real RS256 token through a live JWKS endpoint before applying the production revocation boundary.
- [x] Authorize a real RS256 token from a live JWKS endpoint through production registrar dispatch with tenant, worker, and owner governance.
- [x] Verify the global revocation-admin permission for human and Digital Worker administrators while denying unprivileged principals.
- [x] Provide an injected fail-closed token-revocation checker boundary.
- [x] Provide a PostgreSQL token-revocation persistence adapter with expiry-aware lookup and identity-provider composition coverage.
- [x] Wire the PostgreSQL token-revocation adapter into the default production registrar readiness and shutdown lifecycle.
- [x] Provide bounded PostgreSQL token-revocation cleanup for expired entries with active and non-expiring preservation.
- [x] Require and persist administrator identity and reason metadata for PostgreSQL token-revocation mutations.
- [x] Provide an authenticated external token-revocation administration API with a dedicated permission and audited mutation delegation.
- [x] Validate optional token-revocation expiry date-time input before persistence mutation.
- [x] Schedule bounded in-process token-revocation expiry cleanup after readiness and stop it before revocation-store shutdown.
- [x] Guard PostgreSQL token-revocation expiry cleanup with a transaction-scoped advisory lease across runtime instances.
- [x] Expose an injectable retention-lease contention signal without bypassing distributed ownership.
- [x] Forward retention-lease contention observability through default registrar composition.
- [x] Contain retention-lease observability callback failures through the scheduler error boundary.
- [x] Expose local Prometheus-compatible retention-lease contention metrics through default server composition.
- [x] Expose local Prometheus-compatible retention cleanup error metrics through default server composition.
- [x] Expose local Prometheus-compatible retention deleted-row volume metrics through the scheduler completion boundary.
- [x] Recover local token-revocation retention scheduling after a distributed lease-provider failure.
- [x] Enforce tenant-scoped authorization and audit access.
- [x] Enforce institution-specific human-owner authorization from verified institution claims.
- [x] Persist executions with tenant-scoped idempotency.
- [x] Coalesce concurrent same-tenant idempotent dispatches within one registrar instance, with cross-tenant key isolation and rejected-request retry coverage; cross-instance atomicity remains unverified.
- [x] Verify PostgreSQL advisory-lock idempotency across separate registrar/store instances, including same-tenant coalescing, tenant isolation, and rollback/retry; all 26 PostgreSQL adapter tests pass locally after migrations `001` through `019`.
- [ ] Verify advisory-lock idempotency in a managed multi-replica deployment and collect deployment/failover evidence.
- [x] Provide request IDs, trace propagation, structured logs, health, readiness, and metrics.

## Shared Engine Reference Slices

- [x] Agent Runtime registration, inspection, retirement, timeout, and cancellation.
- [x] Orchestration routing to registered workers and governed unknown-worker handling.
- [x] FIFO task queue with memory and PostgreSQL stores, acknowledgement, requeue, and tenant isolation.
- [x] Decision Engine versioned deterministic outcomes and escalation rationale.
- [x] Workflow transitions with optimistic versions.
- [x] Workflow memory and PostgreSQL persistence.
- [x] Workflow timers with memory and PostgreSQL stores, due claiming, acknowledgement, cancellation, and retryable release.
- [x] Workflow event execution through durable workflow state.
- [x] Memory Engine tenant partitioning, expiration, deletion, and persistence adapters.
- [x] Knowledge Engine document versioning, ACL checks, and deterministic keyword retrieval reference slice.
- [x] Knowledge persistent PostgreSQL full-text indexing with version and ACL filtering.
- [x] Knowledge bounded RAG context assembly with tenant and ACL filtering.
- [x] Knowledge tenant/ACL-filtered vector retrieval with an injectable embedding provider.
- [x] Knowledge PostgreSQL vector persistence validates the configured embedding dimension.
- [x] Knowledge HTTP vector-index providers enforce a configured query embedding dimension before transport.
- [x] Knowledge HTTP vector-index candidates require a stable document identifier before ranking.
- [x] Knowledge vector retrieval deduplicates stable document identities before local ranking.
- [x] Knowledge HTTP vector-index candidates reject malformed allowed-principal ACL entries.
- [x] Knowledge configurable HTTP embedding-provider boundary with strict response validation.
- [x] Knowledge HTTP embedding requests have configurable bounded timeouts and abort handling.
- [x] Knowledge HTTP embedding responses can enforce the configured model dimension.
- [x] Knowledge HTTP embedding requests support bounded retries for transient provider statuses.
- [x] Knowledge HTTP embedding requests retry transient transport failures within the attempt budget.
- [x] Knowledge HTTP embedding retries honor a bounded provider `Retry-After` delay.
- [x] Knowledge HTTP embedding credentials can be resolved per call through an external provider boundary.
- [x] Knowledge HTTP embedding endpoints require HTTPS by default, with explicit insecure-development opt-in.
- [x] Knowledge HTTP embedding providers expose an authenticated health probe with vector metadata.
- [x] Knowledge embedding-provider health can gate the optional HTTP readiness check.
- [x] Knowledge HTTP embedding providers support environment-backed endpoint and resilience configuration without reading API keys.
- [x] PostgreSQL Knowledge stores compose the environment-backed HTTP embedding provider with configured model and dimensions.
- [x] Knowledge HTTP embedding providers support optional environment-backed model selection while preserving the default request shape when unset.
- [x] Knowledge HTTP embedding providers reject conflicting optional upstream model metadata.
- [x] Knowledge HTTP vector-index providers validate tenant, principal, query embedding, and limit inputs before transport.
- [x] Knowledge vector retrieval uses environment-configured bounded remote candidate over-fetch before defensive tenant/ACL filtering and local ranking, with invalid factors rejected before PostgreSQL pool creation.
- [x] Production Knowledge stores reject the deterministic embedding fallback unless an explicit embedding provider is supplied.
- [x] PostgreSQL Knowledge stores compose the environment-configured HTTP vector-index provider when no explicit index is injected, while preserving explicit provider precedence.
- [x] Knowledge HTTP vector-index providers expose an authenticated, timeout-bounded health probe with configured dimension metadata and fail-closed upstream errors.
- [x] Knowledge HTTP vector-index health probes retry transient upstream failures within bounded provider attempt and delay limits.
- [x] Knowledge HTTP vector-index health probes validate optional upstream dimension metadata against configured dimensions.
- [x] Knowledge HTTP vector-index providers reject responses larger than the requested candidate limit before local ranking.
- [x] Knowledge vector ranking rejects non-finite query and candidate embedding values before scoring.
- [x] Optional HTTP readiness checks gate on configured vector-index provider health and return `503` on provider failure.
- [ ] Knowledge production model integration, vector-database indexing, and scalable ANN retrieval.
- [x] Governed orchestration handoffs between registered workers.
- [x] Deterministic least-active-worker balancing within a runtime instance.
- [x] Tenant-scoped worker capacity registry with memory and PostgreSQL adapters, heartbeats, and atomic capacity leases.
- [x] Distributed capacity scheduling reference path with orchestration lease acquisition, release, and stale recovery.
- [x] Opt-in production instance registration, heartbeats, lease lifecycle, and shutdown cleanup.
- [x] Agent Runtime deterministic per-execution token-budget enforcement.
- [x] Agent Runtime configurable execution-context memory limits.
- [x] Agent Runtime configurable execution-result memory limits.
- [x] Agent Runtime isolates nested execution input references before worker execution.
- [x] Agent Runtime optional module-backed worker-thread execution with configurable V8 heap limits and timeout termination.
- [x] Agent Runtime force-kills non-cooperative child-process workers after a bounded timeout grace period.
- [x] Hardened local Compose application container with read-only root, dropped capabilities, no-new-privileges, and bounded resources.
- [x] CI validates the Compose container hardening profile.
- [ ] Agent sandbox process/container isolation with deployment evidence.
- [x] Decision Engine ordered policy catalog with validated policy contracts and explainable escalation.
- [x] Communication Engine provider adapter delivery, durable tenant-scoped history, consent/opt-out blocking, in-process channel rate limiting, bounded retries, and dead-letter recording.
- [x] Communication shared PostgreSQL rate limiting and provider circuit state with atomic half-open probe ownership; tenant-scoped reconciliation and authenticated webhook delivery are implemented.
- [x] Communication webhooks claim tenant-scoped provider event IDs in an injected in-memory replay store.
- [x] Communication webhooks support an injectable PostgreSQL replay store with atomic tenant/event claims through migration `019`.
- [x] Communication webhook secrets support an injected asynchronous per-channel resolver boundary.
- [ ] Communication webhook replay protection, secret management, and distributed event delivery.
- [x] Integration Fabric adapters, payload transformation, durable tenant-scoped delivered/failed invocation history, and policy rejection.
- [x] Integration bounded retries, dead-letter recording, and adapter circuit-breaker reference behavior.
- [x] Integration webhook replay protection with tenant-/adapter-scoped provider event IDs.
- [x] Integration webhook secrets support an injected asynchronous per-adapter resolver boundary.
- [x] Integration webhooks support an injected authenticated inbound payload decryptor boundary after raw-body signature verification.
- [x] Integration webhooks support a reusable AES-GCM decryptor adapter after raw-body signature verification, with tamper rejection before persistence.
- [x] Integration webhook resolver and decryptor provider failures return generic service-unavailable responses without disclosing provider details or persisting inbound invocations.
- [x] Integration queue processing requeues failed tenant work and acknowledges tasks only after successful adapter invocation.
- [x] Integration webhooks enqueue replay-safe tenant work and reconcile the inbound invocation after successful local dispatch.
- [x] Integration task queues recover stale tenant-scoped in-flight claims using bounded visibility timeouts.
- [x] Integration inbound webhook failures preserve pending invocation state and requeue work for a later recovery attempt.
- [x] Integration authenticated webhook envelopes validate tenant, payload, and reconciliation fields before persistence.
- [ ] Integration secret-managed keys, encrypted inbound payloads, queue recovery, and webhook dispatch.
- [x] Analytics Engine anonymized telemetry reference slice with tenant-scoped outcome and capacity summaries.
- [x] Tool registration and connector invocation are owned by Integration Fabric and Security & Governance; notification and escalation are owned by Communication Engine. Separate Tool Registry and Notification engines are not required.

## Data, Deployment, and Operations

- [x] Apply and verify PostgreSQL migrations `001` through `019`.
- [x] Verify migration transaction atomicity by running migration SQL and ledger writes on one acquired PostgreSQL client; live isolated-schema coverage confirms commit and rollback of DDL and ledger changes after an injected ledger-write failure. No migration was added.
- [x] Run live PostgreSQL tests for execution, tasks, workflow timers, worker capacity leases, token revocation, Knowledge indexing and embeddings, Communication history and webhook replay claims, and Integration history including dead letters, reconciliation, circuit state, replay protection, and environment-backed vector-index composition; migrations `001` through `019` apply successfully and all 26 tests pass in a disposable Node container attached to `nexus-platform_default`.
- [x] Provide non-root Docker and local Compose artifacts.
- [x] Build the `nexus-platform:0.1.0` image and verify local Compose startup with healthy `/health` and `/ready` probes; migrations apply and all 26 PostgreSQL adapter tests pass in a disposable Node container attached to the Compose network.
- [x] Build an ACA-targeted image with the pinned Canon `1.3.0` manifest and authorization catalog packaged into the image; focused packaging tests pass 2/2 and local container `/health` returns `200`.
- [x] Provision a Basic Azure Container Registry in South Africa North and push the ACA-targeted `nexus-platform:devqa` image; registry `nexusdevqa-gncbh7fcdva6h0es.azurecr.io` reports successful image digest `sha256:e430cb3fbd496cee06918c4229f8f28c83a9c5d5f9c68193ed12604058bda0b3`.
- [x] Prepare and locally validate the parameterized ACA runtime and manual migration Job template; Bicep and example parameters compile and focused configuration tests pass 5/5. The runtime stays excluded by default until migration success; this is configuration evidence only.
- [x] Prepare a Google Cloud Run dev/QA deployment runbook covering Artifact Registry, Cloud SQL, Secret Manager, least-privilege service identities, scale-to-zero, cost controls, and migration-gated rollout; four focused configuration checks pass. No Google Cloud resources were provisioned.
- [x] Prepare a VPS deployment profile with production Compose, private application/PostgreSQL ports, Caddy TLS termination, migration-gated startup, systemd supervision, and an offline verifier plus focused tests.
- [x] Deploy the VPS profile and verify DNS/TLS, firewall/private-port rules, authenticated application behavior, and migration-gated startup on the AWS `eu-north-1` reference VPS.
- [x] Verify Caddy/systemd supervision, private application/PostgreSQL ports, S3 backup upload, isolated PostgreSQL restore, daily backup scheduling, and Session Manager administration on the reference VPS.
- [ ] Verify restart recovery, resource monitoring, timer-fired backup evidence, and measured recovery-time/data-loss objectives.
- [x] Provide recovery runbook, validate CycloneDX SBOM generation for `nexus-platform` `0.1.0` (CycloneDX 1.5, 31 components), AMIS certification, and release gate.
- [ ] Verify multi-instance operation, distributed ownership, ingress, and failure recovery on the approved VPS topology.
- [ ] Add ingress/TLS, secret management, distributed rate limiting, network policy, and scaling.
- [ ] Add dashboards, alerts, redaction, SLOs, audit export, and distributed traces.
- [ ] Add backup/restore, PITR, HA, and recovery exercise evidence.
- [ ] Add signed artifacts, artifact retention, and authenticated container scanning; Docker Scout is installed locally but its scan requires Docker authentication.

## Certification and Release

- [x] Certify the AMIS Digital Registrar reference worker.
- [x] Run syntax checks, the full runtime suite, AMIS certification, and release compatibility checks.
- [x] Pin and validate Canon release `1.3.0` consumed by runtime in production, Compose, CI, and the Kubernetes deployment profile.
- [x] Add a schema-valid proposed FarmConnect Digital Agronomy Advisory Specialist manifest covering all nine Canon layers.
- [x] Add a schema-valid proposed Faith Digital Pastoral Care Coordinator manifest covering all nine Canon layers.
- [x] Add a schema-valid proposed SME Digital Store Operations and Inventory Manager manifest covering all nine Canon layers.
- [x] Add a schema-valid proposed Transport Digital Fleet Controller and Dispatcher manifest covering all nine Canon layers.
- [x] Add local in-process Agriculture worker execution, focused tenant/escalation tests, and Agriculture certification for `DW-FARM-AGRONOMY-01`.
- [x] Add local in-process Faith worker execution, focused consent/escalation tests, and Faith certification for `DW-FAITH-PASTORAL-01`.
- [x] Add local in-process SME worker execution, focused approval/escalation tests, and SME certification for `DW-SME-INVENTORY-01`.
- [x] Add local in-process Transport worker execution, focused eligibility/approval/escalation tests, and Transport certification for `DW-TRANS-FLEET-01`.
- [x] Add executable worker manifests and local certification for Agriculture, Faith, SME, and Transport.
- [ ] Validate distributed worker sandboxing, dispatch, and production deployment for the four-sector worker set.
- [x] Define and validate the initial Canon role-to-permission catalog and resolve verified role claims with fail-closed assignment, principal-type, and scope checks.
- [x] Add the runtime Canon `1.3.0` assignment-provider adapter with bounded execution and fail-closed contract validation.
- [x] Test valid, empty, tenant-mismatched, institution-mismatched, malformed, unsupported-release, unavailable, timed-out, and duplicate assignment-provider responses.
- [x] Verify concurrent assignment-provider authorization requests preserve request-specific tenant and correlation context.
- [x] Exercise a bounded 32-request assignment-provider authorization burst without cross-tenant leakage.
- [x] Inject an assignment-provider outage and verify fail-closed recovery on the next authorization request.
- [x] Reject malformed assignment-provider authorization input before transport with a fail-closed contract error.
- [x] Verify registrar composition uses the assignment provider for role resolution while retaining the authorization registry for dispatch governance.
- [ ] Add contract, provider authorization, concurrency, load, failure-injection, security, and deployment smoke tests.
  - [x] Verify locally executable OpenAPI/JSON Schema contract tests, 8-way concurrent idempotent dispatch convergence, 24-request 3-tenant burst isolation, `503` readiness/revocation failure injection, and payload/JWT/spoofed-header security boundaries (`186/186` runtime tests); target-environment deployment smoke tests remain open.

## Current Next Slice

- [x] Complete the first live AWS VPS smoke, authenticated Digital Registrar dispatch, encrypted off-host backup, isolated restore, and Session Manager access checks.
- [ ] Verify the scheduled backup after a timer-fired run and add restart/resource monitoring evidence.
- [ ] Add and live-test the `nexus:execution:read` audit permission, then prioritize monitoring/alerting and institution-managed authorization.
- [x] Harden production `nexus:execution:read` authorization (`authorizeExecutionRead` requiring verified `tenant_id` claim before execution lookup), add the `verify:live-audit` smoke/isolation CLI, Prometheus alert baseline (`deploy/vps/prometheus-alerts.yml`), and Phase 1 SLO/verification runbook (`docs/phase-1-slo-and-verification.md`), verified across 206 passing runtime tests.
- [ ] Run `npm run verify:live-audit` against the live AWS/VPS deployment with Cognito dispatch and audit-read tokens, verify app/PostgreSQL restart recovery and timer-fired backups, and record observed RTO/RPO and alerting evidence.
