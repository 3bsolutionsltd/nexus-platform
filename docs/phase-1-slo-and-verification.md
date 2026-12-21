# Phase 1 SLO Baseline & Live Operational Verification Guide

This document defines the Phase 1 operational targets and live verification
procedures for the deployed **Digital Registrar** vertical slice (`DW-AMIS-REGISTRAR-01`).
It pairs with `docs/recovery-runbook.md` and `docs/operator-usage-guide.md`.

For a step-by-step operator procedure with explicit workstation/VPS commands,
prerequisites, evidence fields, and final sign-off criteria, follow
[`docs/phase-1-completion-playbook.md`](./phase-1-completion-playbook.md).

> **Evidence rule**: Targets below are initial operational objectives. Live
> availability, latency, backup timing, and RTO/RPO measurements remain **unverified**
> until an operator executes the exercises against the target host and records
> the observed metrics below.

## 1. Initial Phase 1 Service Level Objectives (Single-Node Baseline)

| Indicator | Phase 1 Target | Measurement Source |
|---|---|---|
| Availability (`/health` & `/ready`) | 99.5% monthly | External probe + `up{job="nexus-platform"}` |
| Dispatch / Audit Read p95 Latency | <= 1,000 ms | `nexus_http_request_duration_ms_bucket` |
| 5xx HTTP Error Ratio | < 2.0% over 5m | `nexus_http_errors_total` / `nexus_http_requests_total` |
| Backup Frequency (PostgreSQL) | Daily (`systemd` timer) | `pg_dump --format=custom` to encrypted off-host storage |
| Recovery Point Objective (RPO) | <= 24 hours (daily dump baseline) | Last verified off-host backup timestamp |
| Recovery Time Objective (RTO) | <= 30 minutes | Isolated `pg_restore` + `db:migrate` + `/ready` smoke |

Prometheus alert rules matching the runtime `/metrics` names are provided in
`deploy/vps/prometheus-alerts.yml`. Keep `/metrics` restricted to internal/private
monitoring scrapers rather than exposing it publicly through ingress.

## 2. Live `nexus:execution:read` Audit Lookup Verification

Issue two distinct Cognito/OIDC tokens for the target tenant (`TNT-XXXXXXXX`):

1. **Dispatch token**: `nexus_principal_type=digital_worker`, `nexus_permissions=nexus:dispatch` (no `nexus:execution:read`).
2. **Audit-reader token**: `nexus_principal_type=human` (or `nexus:role:tenant-operator` assigned in `NEXUS_AUTHORIZATION_REGISTRY`), `tenant_id=TNT-XXXXXXXX`, `nexus_permissions=nexus:execution:read`.

Run the automated verifier without logging secrets:

```sh
export NEXUS_BASE_URL="https://platform.3bs.ltd"
export NEXUS_TENANT_ID="TNT-XXXXXXXX"
export NEXUS_HUMAN_OWNER_ID="approved-owner"
read -s -p "Dispatch JWT: " NEXUS_DISPATCH_TOKEN; echo
read -s -p "Audit JWT: " NEXUS_AUDIT_TOKEN; echo
export NEXUS_DISPATCH_TOKEN NEXUS_AUDIT_TOKEN
npm run verify:live-audit
```

Expected checks confirmed by `verify:live-audit`:

- `GET /health` returns `200 {"status":"ok"}`
- `GET /ready` returns `200 {"status":"ready"}`
- `POST /v1/orchestration/dispatch` creates a persisted `execution_id`
- Repeating the dispatch with the same `X-Idempotency-Key` returns `replayed: true`
- Dispatch-only token receives `403 PERMISSION_DENIED` on `GET /v1/executions/{id}`
- Audit token receives `200` with matching `execution_id` and `tenant_id`
- Mismatched `X-Nexus-Tenant-ID` header receives `403 PERMISSION_DENIED`
- Optional `NEXUS_CROSS_TENANT_AUDIT_TOKEN` receives `404 EXECUTION_NOT_FOUND`

## 3. Restart Recovery & Timer-Fired Backup Exercise

Execute on the live AWS/VPS host during an approved maintenance window:

1. **Pre-restart dispatch**: Create a test execution and record `execution_id` and `trace_id`.
2. **Database & app restart**: Restart PostgreSQL and the runtime container/service; confirm `/ready` returns `503` while DB is unavailable and `200` after DB recovers (`npm run db:migrate` completes cleanly).
3. **Post-restart audit lookup**: Fetch `GET /v1/executions/{execution_id}` with the audit token and verify the persisted record matches pre-restart state.
4. **Timer-fired backup**: Verify `systemctl list-timers` shows the scheduled backup timer firing cleanly without manual intervention and uploading an encrypted `pg_dump` artifact with `nexus_schema_migrations` version metadata.
5. **Isolated restore test**: Follow `docs/recovery-runbook.md` into an isolated `nexus_restore_check` database and record the actual timestamps below.

## 4. Live Exercise Evidence Log (Fill In Upon Execution)

- **Environment**: pending operator run (`https://platform.3bs.ltd` / VPS)
- **Audit-read check timestamp & request IDs**: _pending_
- **App + DB restart RTO observed**: _pending_
- **Timer-fired backup job & artifact ID**: _pending_
- **Isolated restore RPO / RTO observed**: _pending_
