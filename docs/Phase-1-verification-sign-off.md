# Phase 1 Verification Sign-Off — `nexus-platform`

* **Document Status:** Conditional Pass (Pending Decision on Step 6 Exception)
* **Verification Date:** 2026-12-21
* **Target Base URL:** `https://platform.3bs.ltd`
* **AWS Region:** `eu-north-1`
* **Host / Instance:** `nexus-platform-vps` (exact host identifiers retained in the operator record)
* **Tenant ID:** `TNT-PLT00001`
* **Verified Execution ID:** recorded in the operator evidence, not repeated here
* **Idempotency Key:** recorded in the operator evidence, not repeated here
* **Output Reference:** recorded in the operator evidence, not repeated here
* **Worker / Role:** `DW-AMIS-REGISTRAR-01` (`1.3.0`) / `Academic Registrar`
* **Backup Bucket & Artifact:** encrypted/versioned S3 object recorded in the operator evidence

---

## Gate-by-Gate Verification Matrix

| Gate | Status | Timestamp (UTC) | Key Evidence & Identifiers |
| :--- | :--- | :--- | :--- |
| **Step 2: Audit Auth** | `PASS` | `2026-12-21T13:52:26.979Z` | `verify-live-audit.js`: `/health` (`200`, req `6abd8981-207a-4cde-8169-929851487e08`), `/ready` (`200`, req `94083a17-1714-4569-a645-7a9f872b25e1`), dispatch (`200`, `COMPLETED`, req `0e552426-c2c8-4e33-bf3f-bea6df15ac52`, trace `live-audit-a8b9678c-42c3-440e-9f4a-0b45d6963622`), idempotent replay (`200`, `replayed: true`), dispatch token audit read (`403`, `PERMISSION_DENIED`), authorized read (`200`), cross-tenant header (`403`, `PERMISSION_DENIED`). |
| **Step 3: Restart Recovery** | `PASS` | `2026-12-21T14:38:11Z` (restart) / `14:46:54Z` (lookup) | `sudo systemctl restart nexus-platform` succeeded (`vps-postgres-1`, `vps-app-1`, `vps-caddy-1` healthy). Confirmed route is `GET /v1/executions/{execution_id}`. Post-restart `/health` & `/ready` `200`; execution lookup `200` (`state: "completed"`, `delivery_status: "delivered"`, req `d23c0230-a005-440a-b051-513388137236`, trace `00fcbd4e-9b34-436c-b398-d91b0991352c`). |
| **Step 4: Timer Backup** | `PASS` | `2026-12-21T14:52:18Z` | `nexus-platform-backup.timer` active (`OnCalendar=*-*-* 03:00:00 UTC`, `Persistent=true`, `RandomizedDelaySec=15m`), running `/usr/local/sbin/nexus-platform-backup` (`pg_dump -Fc`, S3 upload + `head-object`, local cleanup). Daily runs `Dec 15–21` and manual runs (`14:50:58Z`, `14:52:18Z`) succeeded. |
| **Step 5: Isolated Restore** | `PASS` | `2026-12-21` | Restored the verified custom-format artifact into an isolated database with `pg_restore --no-owner --no-acl` (exit `0`). Verified the pilot execution row for `TNT-PLT00001` in `public.nexus_executions`, then dropped the isolated database and removed temporary files. |
| **Step 6: Monitoring & Alerts** | `CONDITIONAL / GAP` | `2026-12-21` | Containers healthy (`vps-app-1`, `vps-postgres-1`, `vps-caddy-1`), JSON logs clean with `request_id`/`trace_id`, no `5xx` spikes. **Exception:** No CloudWatch alarms in `eu-north-1` (`MetricAlarms: []`, `CompositeAlarms: []`, `LogAlarms: []`); `amazon-cloudwatch-agent` not installed; `NexusPlatformBackupRole` denied `cloudwatch:DescribeAlarms`. |

---

## Step 6 Exception & Risk Acceptance

* **Gap Description:** Automated CloudWatch metric/composite/log alarms, host-level CloudWatch agent telemetry, and automated failure notifications for `nexus-platform-backup.service` are not yet provisioned in `eu-north-1`.
* **Mitigating Controls Observed:** Container healthchecks are passing, Caddy serves TLS with structured JSON request/trace logging, S3 backups include `head-object` verification, and isolated restore testing is proven.
* **Required Phase 2 Follow-Ups:**
  1. Provision `AWS/EC2` `StatusCheckFailed` and `CPUUtilization` alarms in `eu-north-1` with an SNS notification target.
  2. Add a `systemd` `OnFailure=` unit or S3/CloudWatch dead-man's-switch check for `nexus-platform-backup.service`.
  3. Run `caddy fmt --overwrite` on the Caddyfile during a maintenance window to clear the startup formatting warning.

---

## Sign-Off

* **Approver / Role:** `___________________________`
* **Decision:** `[ ] Approved with Step 6 Exception`  `[ ] Hold Pending Alarms`
* **Date (UTC):** `___________________________`