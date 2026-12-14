---
name: vps-production-deployment
description: "Deploy and verify the Nexus Platform VPS profile with DNS, TLS, Cognito, systemd, backups, and Session Manager"
user-invocable: true
disable-model-invocation: true
---

# VPS production deployment

Use this skill when deploying or revalidating the Nexus Platform VPS profile.
Work in `C:\Users\DELL\nexus-platform`; keep Canon contracts and manifests in
the sibling `nexus-canon` repository.

## Procedure

1. Read `deploy/vps/README.md`, `docs/vps-production-deployment.md`,
   `docs/recovery-runbook.md`, the production checklist, and the handoff.
2. Confirm the target region, Elastic IP, DNS A record, security group, Canon
   release, and instance state before changing the runtime.
3. Never expose ports 3000 or 5432. Keep the environment file mode 600.
4. Validate Compose configuration before starting containers.
5. Verify migrations, `/health`, `/ready`, Caddy certificate acquisition, and
   systemd supervision.
6. Verify Cognito JWT authentication and one governed dispatch with a
   non-secret test payload.
7. Verify an encrypted off-host backup and an isolated restore before checking
   recovery evidence.
8. Configure and verify Session Manager before removing public SSH.
9. Record exact commands, timestamps, outcomes, and remaining limitations.

Do not claim high availability, multi-instance safety, monitoring, measured
RTO/RPO, or complete platform readiness from a single VPS smoke test.
