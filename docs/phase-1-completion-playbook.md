# Nexus Platform Phase 1 Completion Playbook

**Purpose:** Complete and evidence Phase 1 operational readiness for the
deployed Digital Registrar reference slice.

**Target:** AWS VPS deployment at `https://platform.3bs.ltd`

**Status:** Follow this document in order. Do not mark Phase 1 complete from
local tests alone. The remaining gates require live VPS, Cognito, backup, and
monitoring evidence.

**Related documents:**

- [Phase 1 SLO and verification guide](./phase-1-slo-and-verification.md)
- [Recovery runbook](./recovery-runbook.md)
- [Operator usage guide](./operator-usage-guide.md)
- [Production readiness checklist](./production-readiness-checklist.md)

---

## 1. What Phase 1 completion means

Phase 1 is complete only when all of these live checks pass:

- Health and readiness work on the deployed service.
- A dispatch-only token can dispatch but cannot read execution audit data.
- A separate audit-reader token can read the execution.
- Cross-tenant execution access is denied.
- Same-key dispatch replay returns the original execution.
- Readiness fails closed during a PostgreSQL outage.
- Readiness recovers after PostgreSQL and the application recover.
- A pre-restart execution remains readable after restart.
- The scheduled backup timer produces a valid backup.
- The backup is uploaded to encrypted/versioned off-host storage.
- The backup restores into an isolated database.
- Measured RPO is at most 24 hours.
- Measured RTO is at most 30 minutes.
- Monitoring scrapes the runtime and alert delivery is verified.
- All evidence is recorded without secrets.

The current local implementation and tests are preparation for these live
checks; they are not substitutes for them.

## 2. Roles and environments

### 2.1 Windows workstation

Use the workstation for:

- Running `npm run verify:live-audit`.
- Calling public HTTPS health/readiness endpoints.
- Running local source validation.
- Editing the evidence documents after the exercise.

Runtime repository:

```text
C:\Users\DELL\nexus-platform
```

Start PowerShell in the runtime repository:

```powershell
Set-Location C:\Users\DELL\nexus-platform
```

### 2.2 AWS VPS

Use the VPS for:

- Docker Compose operations.
- systemd timer/service operations.
- PostgreSQL backup and restore.
- Reading service and backup logs.
- Checking private monitoring configuration.

Expected deployment directory:

```text
/opt/nexus-platform
```

Connect through the approved AWS Systems Manager Session Manager path. Do not
re-enable public SSH for this exercise.

### 2.3 Monitoring host

Use the monitoring host or VPS, depending on where Prometheus is installed, for:

- Scrape target verification.
- Alert rule loading.
- Notification delivery and resolution checks.

If no approved monitoring service is deployed, record that Phase 1 is blocked;
offline alert-rule validation does not count as live monitoring evidence.

### 2.4 CloudFormation and IAM checkpoint

Complete this subsection one screen at a time. Stop after each checkpoint and
continue only when the stated result is visible.

#### Checkpoint A — CloudFormation

On the CloudFormation stack `nexus-platform-monitoring` in `eu-north-1`,
confirm:

```text
Status: CREATE_COMPLETE
```

Open the **Outputs** tab and copy the value of `AlertTopicArn`. It has this
shape:

```text
arn:aws:sns:eu-north-1:<account-id>:nexus-platform-alerts
```

#### Checkpoint B — IAM resource restriction

In **IAM → Roles → NexusPlatformBackupRole → Add permissions → Create inline
policy**, configure the visual policy editor as follows:

1. Service: **SNS**.
2. Action: select only **Publish**.
3. Resources: select **Specific**, not **All**.
4. Under **topic**, choose **Add ARNs**.
5. Paste the exact `AlertTopicArn` copied from CloudFormation Outputs.
6. For the account selector, choose **This account**. Do not choose
   **Any account** or **Other account**.
7. Review the statement and confirm it means:

```json
{
  "Effect": "Allow",
  "Action": "sns:Publish",
  "Resource": "arn:aws:sns:eu-north-1:<account-id>:nexus-platform-alerts"
}
```

Replace `<account-id>` with the account ID already present in the copied ARN.
Do not use `Resource: "*"`, `sns:*`, or a different topic ARN.

Name the policy `NexusPlatformBackupAlertPublish`, create it, and confirm it
appears under the role's permissions. This completes the IAM checkpoint.

#### Checkpoint C — Email

In the SNS console, confirm the subscription for the alert topic is
**Confirmed**. If it is still **Pending confirmation**, open the AWS
subscription email and select its confirmation link before continuing.

The next subsection begins only after Checkpoints A, B, and C pass.

### 2.5 Location legend

Every command in this playbook belongs to one of these locations:

- **`[AWS Console]`**: run in the AWS web console in region `eu-north-1`.
- **`[Windows]`**: run in PowerShell on `C:\Users\DELL\nexus-platform`.
- **`[VPS]`**: run inside the Linux shell opened through AWS Systems Manager
  Session Manager, normally from `/opt/nexus-platform`.
- **`[Monitoring host]`**: run in the host or service where Prometheus or the
  approved alerting system is installed.

Do not run `[VPS]` commands in Windows PowerShell, and do not run `[Windows]`
`npm` commands inside the VPS shell unless the step explicitly says so.

## 3. Safety rules

- Use a controlled smoke-test tenant and non-sensitive payload.
- Perform restart work during an approved maintenance window.
- Never restore over the production database.
- Never paste JWTs, passwords, client secrets, private keys, database URLs with
  credentials, or signed URLs into Git, Markdown, tickets, or chat.
- Do not log bearer tokens.
- Do not edit or delete applied migration files or migration-ledger rows.
- Stop immediately if the target, database, tenant, or backup destination is
  ambiguous.
- Record timestamps in UTC where possible, with the local timezone noted.

## 4. Values to prepare

Known pilot values:

```text
Base URL:       https://platform.3bs.ltd
Tenant ID:      TNT-PLT00001
Worker ID:      DW-AMIS-REGISTRAR-01
Human owner:    pilot-owner
```

The JWTs are not repository values. Obtain fresh tokens through the approved
Cognito/OIDC process.

### 4.1 Dispatch token requirements

The dispatch token must represent the pilot Digital Worker and include:

```text
nexus_principal_type=digital_worker
nexus_permissions=nexus:dispatch
tenant_id=TNT-PLT00001
worker_role_id=DW-AMIS-REGISTRAR-01
human_owner_id=pilot-owner
```

It must not include `nexus:execution:read`.

### 4.2 Audit-reader token requirements

The audit token must be a separate token for a human or approved tenant
operator and include:

```text
nexus_principal_type=human
nexus_permissions=nexus:execution:read
tenant_id=TNT-PLT00001
```

### 4.3 Optional cross-tenant token

For the strongest isolation check, obtain a separate audit token for another
tenant. Its tenant must not be `TNT-PLT00001`.

## 5. Phase 1 execution sequence

Do these steps in order:

1. Workstation and VPS preflight.
2. Live audit authorization verification.
3. Restart recovery exercise.
4. Timer-fired backup verification.
5. Isolated restore verification.
6. Monitoring and alert verification.
7. Evidence update and sign-off.

Do not begin the restart exercise until the audit verification has produced a
known execution ID and trace ID.

---

## 6. Step 1 — Preflight

### 6.1 `[Windows]` Run on the Windows workstation

```powershell
Set-Location C:\Users\DELL\nexus-platform

curl.exe -i https://platform.3bs.ltd/health
curl.exe -i https://platform.3bs.ltd/ready
```

Expected:

- `/health`: HTTP `200`, body `{"status":"ok"}`
- `/ready`: HTTP `200`, body `{"status":"ready"}`

Record:

- Timestamp.
- HTTP status.
- `x-request-id`.
- `x-trace-id`.

### 6.2 `[VPS]` Run on the VPS

```sh
cd /opt/nexus-platform

docker compose ps
systemctl status nexus-platform
systemctl is-enabled nexus-platform-backup.timer
systemctl is-active nexus-platform-backup.timer
systemctl list-timers --all | grep nexus-platform-backup
```

Expected:

- App, PostgreSQL, and Caddy are running.
- The application and database are healthy.
- The backup timer is enabled and active.
- A next scheduled timer run is shown.

If any preflight check fails, stop and resolve it before proceeding.

### 6.3 `[Windows]` Record deployment identity

Record the deployed:

- Git commit.
- Canon release.
- Application image tag/digest, if available.
- VPS/EC2 identifier.
- Exercise operator.
- Maintenance window.

Do not record secrets.

---

## 7. Step 2 — Live audit authorization verification

### 7.1 `[Windows]` Run on the Windows workstation

Set environment variables for the current PowerShell process only:

```powershell
Set-Location C:\Users\DELL\nexus-platform

$env:NEXUS_BASE_URL = "https://platform.3bs.ltd"
$env:NEXUS_TENANT_ID = "TNT-PLT00001"
$env:NEXUS_HUMAN_OWNER_ID = "pilot-owner"
$env:NEXUS_DISPATCH_TOKEN = "<fresh-dispatch-jwt>"
$env:NEXUS_AUDIT_TOKEN = "<fresh-audit-reader-jwt>"
```

If available, add the separate cross-tenant token:

```powershell
$env:NEXUS_CROSS_TENANT_AUDIT_TOKEN = "<fresh-other-tenant-audit-jwt>"
```

Run:

```powershell
npm run verify:live-audit
```

The command is implemented in
[`scripts/verify-live-audit.js`](../scripts/verify-live-audit.js).

### 7.2 Required results

The output must demonstrate:

| Check | Expected result |
| --- | --- |
| Health | HTTP `200` |
| Readiness | HTTP `200` |
| Dispatch | HTTP `200`, persisted `execution_id` |
| Replay | HTTP `200`, `replayed: true` |
| Dispatch-only audit read | HTTP `403`, `PERMISSION_DENIED` |
| Audit-reader audit read | HTTP `200`, matching execution and tenant |
| Mismatched tenant header | HTTP `403`, `PERMISSION_DENIED` |
| Separate cross-tenant token | HTTP `404`, `EXECUTION_NOT_FOUND` |

Record:

- Verification timestamp.
- Execution ID.
- Trace IDs.
- Request IDs.
- Each check's status and error code.

Never record the token values.

### 7.3 Failure handling

- `401`: token is missing, expired, malformed, or not accepted by Cognito
  configuration.
- Dispatch `403`: dispatch claims, worker identity, owner, or registry entry
  is incorrect.
- Audit `403`: audit token lacks the required permission or verified tenant
  claim.
- Cross-tenant `200`: stop immediately; this is a tenant-isolation failure.
- Replay not marked `replayed: true`: stop and investigate idempotency.

Do not weaken authorization or reuse the dispatch token as the audit token to
make the check pass.

---

## 8. Step 3 — Restart recovery exercise

### 8.1 Approval and baseline

Before disrupting the service:

- Announce the maintenance window.
- Confirm no unrelated deployment is running.
- Confirm a recent approved backup exists.
- Keep the audit token available in the workstation process.
- Keep a timestamp log open.

Use the execution ID from Step 2 as the pre-restart record.

### 8.2 `[VPS]` Stop PostgreSQL on the VPS

```sh
cd /opt/nexus-platform
date -u
docker compose stop postgres
date -u
```

Immediately run from `[Windows]`:

```powershell
curl.exe -i https://platform.3bs.ltd/ready
```

Expected:

- `/ready` returns HTTP `503`.
- `/health` may remain HTTP `200`; it only proves the process is alive.

Record the first timestamp and request ID for `/ready` returning `503`.

### 8.3 `[VPS]` Restore PostgreSQL on the VPS

```sh
cd /opt/nexus-platform
docker compose start postgres
docker compose ps postgres
docker compose logs --since 10m postgres
npm run db:migrate
```

Wait for the PostgreSQL health check to pass.

From `[Windows]`, poll:

```powershell
curl.exe -i https://platform.3bs.ltd/ready
```

Expected recovery result:

- HTTP `200`
- Body `{"status":"ready"}`

Record the first timestamp for `/ready` returning `200`.

### 8.4 `[VPS]` Restart the application on the VPS

```sh
cd /opt/nexus-platform
docker compose restart app
docker compose ps
```

From `[Windows]`:

```powershell
curl.exe -i https://platform.3bs.ltd/health
curl.exe -i https://platform.3bs.ltd/ready
npm run verify:live-audit
```

The original execution must remain readable and tenant-scoped after restart.

### 8.5 Calculate restart RTO

Use:

```text
restart RTO = exercise start
              through /ready=200 and successful post-restart audit read
```

Pass condition:

```text
restart RTO <= 30 minutes
```

---

## 9. Step 4 — Timer-fired backup

### 9.1 `[VPS]` Confirm the timer before execution on the VPS

```sh
systemctl status nexus-platform-backup.timer
systemctl list-timers --all | grep nexus-platform-backup
```

Record the scheduled time and the expected next trigger.

Do not claim timer-fired evidence from a direct invocation of the shell script.
The systemd timer/service path must be observed.

### 9.2 `[VPS]` Inspect the completed timer job

After the scheduled run:

```sh
systemctl status nexus-platform-backup.service
journalctl -u nexus-platform-backup.service --since "today"
ls -la /var/backups/nexus-platform
```

Expected:

- Service completed successfully.
- Dump and metadata files exist.
- Final files are not zero length.
- Files have restrictive permissions, normally `0600`.
- Metadata includes migration version, timestamp, and SHA-256.

### 9.3 `[VPS]` or `[Windows]` Verify the artifact

If the repository and Node runtime are available on the VPS:

```sh
cd /opt/nexus-platform
npm run verify:backup -- \
  /var/backups/nexus-platform/<backup-file>.dump \
  /var/backups/nexus-platform/<backup-file>.dump.json
```

The verifier must report success.

If verification must occur on Windows, transfer only the approved dump and
metadata through the approved secure operations process, then run:

```powershell
Set-Location C:\Users\DELL\nexus-platform

npm run verify:backup -- `
  C:\approved-evidence\<backup-file>.dump `
  C:\approved-evidence\<backup-file>.dump.json
```

### 9.4 `[AWS Console]` Confirm off-host storage

Using the approved storage console or CLI, confirm:

- Object exists.
- Object is encrypted.
- Versioning is enabled or an object version is recorded.
- Object size matches the local artifact.
- Upload timestamp is recorded.
- Backup checksum can be reconciled.

Do not place storage credentials or signed URLs in evidence.

---

## 10. Step 5 — Isolated restore

Perform this on the VPS or an approved recovery host with PostgreSQL tools.
Do not run it against the production database.

Create or select an isolated database named:

```text
nexus_restore_check
```

Conceptual commands:

```sh
createdb nexus_restore_check
pg_restore --clean --if-exists \
  --dbname=nexus_restore_check \
  /path/to/<backup-file>.dump
```

Use the approved secret mechanism for the isolated database connection. Do not
put credentials directly into this document or commit them.

Then run:

```sh
npm run db:migrate
npm run check
npm test
```

Verify:

- Restore completes successfully.
- Migration version is correct.
- Schema is usable.
- `/health` and `/ready` work for the isolated runtime, if it is started.
- A tenant-scoped audit lookup succeeds.
- A controlled dispatch smoke test succeeds, if the isolated runtime is
  configured for dispatch.

Record:

- Backup artifact ID.
- Restore start and completion timestamps.
- Migration completion timestamp.
- First successful readiness timestamp.
- Smoke-test request IDs.
- Whether the pre-backup execution is present.

Calculate:

```text
restore RTO = restore start
              through migrated, ready, successful smoke test
```

Pass condition:

```text
restore RTO <= 30 minutes
```

Calculate:

```text
RPO = exercise time - backup creation time
```

Pass condition:

```text
RPO <= 24 hours
```

---

## 11. Step 6 — Live monitoring and alerts

Perform these checks on `[Monitoring host]` or `[VPS]`, depending on where
Prometheus is installed.

### 11.1 Scrape verification

Confirm the private monitoring system scrapes `/metrics` and receives:

```text
nexus_http_requests_total
nexus_http_errors_total
nexus_http_request_duration_ms_bucket
nexus_authorization_provider_failures_total
nexus_authorization_provider_circuit_opens_total
```

Record:

- Prometheus job and target.
- Target state.
- Last scrape timestamp.
- Scrape error, if any.

Do not expose `/metrics` through the public Caddy route.

### 11.2 Rule verification

Confirm the loaded rules include:

- Runtime down.
- 5xx error ratio above 2%.
- p95 latency above 1,000 ms.
- Authorization-provider failures.
- Authorization-provider circuit open.
- Application memory pressure.
- Host filesystem space low.

### 11.3 Delivery and resolution

Verify at least one approved alert delivery path. Record:

- Alert name.
- Fire timestamp.
- Destination or incident ID.
- Resolution timestamp.
- Final state.

If no live scraper or notification path exists, leave the monitoring gate open.
Offline YAML/rule tests do not satisfy this requirement.

---

## 12. Evidence record template

Copy this section into the Phase 1 evidence document and replace placeholders
only with observed values:

```text
Environment:
Target URL:
VPS/EC2 identifier:
Deployed commit:
Canon release:
Operator:
Maintenance window:

Preflight:
- /health status and timestamp:
- /ready status and timestamp:
- App/PostgreSQL/Caddy status:
- Backup timer enabled and active:

Live audit:
- Verification timestamp:
- Execution ID:
- Dispatch request ID:
- Replay request ID:
- Dispatch-only audit result:
- Audit-reader result:
- Mismatched-tenant result:
- Cross-tenant result:
- Trace IDs:

Restart recovery:
- Exercise start:
- PostgreSQL stopped:
- First /ready=503:
- PostgreSQL started:
- First /ready=200:
- Application restarted:
- Post-restart audit read:
- Observed restart RTO:

Backup:
- Scheduled timer time:
- Timer-fired service time:
- Service result:
- Artifact filename:
- Artifact size:
- Migration version:
- SHA-256 verification:
- Off-host object/version:
- Encryption confirmed:
- Observed RPO:

Restore:
- Isolated database:
- Restore start:
- Restore complete:
- Migration complete:
- First readiness success:
- Smoke request IDs:
- Observed restore RTO:
- Data verification result:

Monitoring:
- Scrape target:
- Scrape healthy:
- Rules loaded:
- Alert delivered:
- Alert resolved:

Follow-up actions:
- None / list only verified follow-up items.
```

Do not include tokens, passwords, private keys, signed URLs, or credentialed
connection strings in this record.

---

## 13. Final sign-off checklist

Mark an item only after the corresponding live evidence is recorded:

- [ ] Preflight health and readiness passed.
- [ ] Dispatch-only token successfully dispatched.
- [ ] Dispatch-only token received `403` for audit read.
- [ ] Separate audit-reader token received `200`.
- [ ] Mismatched tenant header received `403`.
- [ ] Separate cross-tenant token received `404`, if available.
- [ ] Idempotency replay returned `replayed: true`.
- [ ] `/ready` returned `503` during PostgreSQL outage.
- [ ] `/ready` returned `200` after recovery.
- [ ] Pre-restart execution survived restart.
- [ ] Timer-fired backup completed successfully.
- [ ] Backup artifact checksum was verified.
- [ ] Encrypted/versioned off-host object was confirmed.
- [ ] Isolated restore completed successfully.
- [ ] Restore smoke checks passed.
- [ ] RPO was `<= 24 hours`.
- [ ] Restart/restore RTO was `<= 30 minutes`.
- [ ] Metrics scraping was verified.
- [ ] Alert rules were loaded.
- [ ] Alert delivery and resolution were verified.
- [ ] Evidence was added to `phase-1-slo-and-verification.md`.
- [ ] Checklist and handoff were updated.

If any item remains unchecked, report:

> Phase 1 implementation is prepared, but Phase 1 operational sign-off is
> pending the listed live evidence.

## 14. After sign-off

After all checklist items pass:

1. Update `docs/phase-1-slo-and-verification.md`.
2. Update `docs/production-readiness-checklist.md`.
3. Update `docs/next-session-handoff.md`.
4. Run:

   ```powershell
   npm run check
   npm test
   npm run validate:contract
   npm run verify:vps
   npm run release:check
   ```

5. Review the diff for secrets and unsupported claims.
6. Commit the evidence update.
7. Push only after review and explicit approval.
8. Only then select the next phase gate.

