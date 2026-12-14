# Nexus Platform VPS production deployment

This document records the verified deployment of the Digital Registrar
reference runtime on an AWS EC2 VPS. It is an operator guide for repeating the
deployment, not a claim that the entire Nexus Platform is production-ready.

## What is deployed

| Component | Verified value |
|---|---|
| AWS region | `eu-north-1` (Europe/Stockholm) |
| EC2 size | `t3.small` |
| Operating system | Ubuntu 26.04.1 LTS |
| Canon release | `1.3.0` |
| Public domain | `platform.3bs.ltd` |
| TLS | Caddy with an ACME certificate |
| Application | `nexus-platform:0.1.0` |
| Database | PostgreSQL 16 Alpine |
| Supervision | Docker Compose plus systemd |
| Administration | AWS Systems Manager Session Manager |

The application and PostgreSQL ports are private to the Compose network.
Only Caddy publishes ports 80 and 443. Public SSH was removed after Session
Manager access was verified.

## Deployment sequence

### 1. Prepare AWS networking

Use an Elastic IP and point the DNS A record for the application domain to it.
The security group must allow:

```text
HTTP  TCP 80  0.0.0.0/0
HTTPS TCP 443 0.0.0.0/0
```

Do not expose ports 3000 or 5432. SSH may be temporarily restricted to an
administrator `/32` while Session Manager is being configured, then removed.

### 2. Prepare the host

Install Docker Engine, Docker Compose, Git, and swap appropriate for the
instance size. Use this layout:

```text
/opt/nexus-platform/
  deploy/vps/
  nexus-canon/
```

The Canon checkout must be pinned to `v1.3.0`.

### 3. Configure the protected environment file

Create `/opt/nexus-platform/deploy/vps/.env` with mode 600. Required values
include:

```dotenv
NEXUS_DOMAIN=platform.example.com
NEXUS_IMAGE=nexus-platform:0.1.0
NEXUS_CANON_RELEASE=1.3.0
NEXUS_CANON_HOST_PATH=/opt/nexus-platform/nexus-canon
NEXUS_OIDC_ISSUER=https://cognito-idp.eu-north-1.amazonaws.com/USER_POOL_ID
NEXUS_OIDC_AUDIENCE=APP_CLIENT_ID
NEXUS_OIDC_JWKS_URL=https://cognito-idp.eu-north-1.amazonaws.com/USER_POOL_ID/.well-known/jwks.json
NEXUS_AUTHORIZATION_REGISTRY=APPROVED_REGISTRY_JSON
POSTGRES_DB=nexus
POSTGRES_USER=nexus
POSTGRES_PASSWORD=URL_SAFE_PASSWORD
```

Never commit this file or paste it into chat. Use a URL-safe database
password, or URL-encode credentials when constructing a PostgreSQL URL.

Validate without printing the environment:

```sh
docker compose -f deploy/vps/docker-compose.yml \
  --env-file deploy/vps/.env config --quiet
```

### 4. Start and verify the stack

```sh
docker compose -f deploy/vps/docker-compose.yml \
  --env-file deploy/vps/.env up -d

docker compose -f deploy/vps/docker-compose.yml \
  --env-file deploy/vps/.env ps

curl --fail https://platform.example.com/health
curl --fail https://platform.example.com/ready
```

The application runs migrations before starting. PostgreSQL must be healthy
before the application starts, and Caddy obtains the certificate only after
the domain resolves to the instance and ports 80/443 are reachable.

Install systemd supervision after manual startup succeeds:

```sh
sudo cp deploy/vps/nexus-platform.service \
  /etc/systemd/system/nexus-platform.service
sudo systemctl daemon-reload
sudo systemctl enable --now nexus-platform
```

### 5. Configure Cognito authorization

The runtime verifies Cognito JWTs using the issuer, audience, and JWKS URL.
The verified token must also contain the governed Nexus claims:

```text
tenant_id
worker_role_id
human_owner_id
nexus_principal_type=digital_worker
nexus_permissions=nexus:dispatch
```

The pilot used a Cognito Pre Token Generation Lambda and the canonical worker
ID `DW-AMIS-REGISTRAR-01`. The tenant ID must match the runtime pattern
`TNT-XXXXXXXX`. The worker subject must be present in
`NEXUS_AUTHORIZATION_REGISTRY`.

Do not place a Cognito client secret in the VPS environment. It is only needed
by a confidential OAuth client during local token exchange.

### 6. Verify authenticated use

Send a bearer JWT and accountability headers to:

```text
POST /v1/orchestration/dispatch
```

Required request elements:

```text
Authorization: Bearer JWT
X-Nexus-Tenant-ID: TNT-XXXXXXXX
X-Digital-Worker-ID: DW-...
X-Human-Owner-ID: approved-owner
X-Trace-ID: request-trace-id
```

The JSON body contains `worker_role_id`, `confidence_threshold`, and a
worker-specific `payload`. A successful pilot dispatch returned HTTP 200 and
persisted a completed execution record in PostgreSQL.

### 7. Configure backup and recovery

Create a PostgreSQL custom-format dump from the database container:

```sh
docker compose -f deploy/vps/docker-compose.yml \
  --env-file deploy/vps/.env \
  exec -T postgres sh -c \
  'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > /var/backups/nexus-platform/nexus-YYYYMMDD.dump
```

Store dumps in a private, versioned, encrypted S3 bucket. The verified
deployment uses an EC2 IAM role restricted to the backup bucket and a daily
systemd timer. Always restore a dump into an isolated database before treating
it as recovery evidence. See [recovery-runbook.md](./recovery-runbook.md).

### 8. Replace SSH with Session Manager

Attach `AmazonSSMManagedInstanceCore` to the EC2 instance role, confirm a
Session Manager shell, then remove public SSH from the security group.

From an operator workstation with the AWS CLI and Session Manager Plugin:

```powershell
aws ssm start-session `
  --target INSTANCE_ID `
  --region eu-north-1
```

The operator workstation uses its own AWS identity. It does not use the EC2
role, the deployment `.pem` key, or a Cognito client secret.

## Verified evidence

The live deployment verified:

- DNS and public ports 80/443.
- Caddy certificate acquisition and HTTPS proxying.
- Migration-gated application startup.
- Healthy application, PostgreSQL, and Caddy containers.
- systemd Compose supervision.
- Cognito JWT validation and governed authenticated dispatch.
- PostgreSQL execution persistence.
- S3 backup upload and isolated PostgreSQL restore.
- Daily backup timer.
- Session Manager access after public SSH removal.

## Remaining limitations

This is a single VPS reference deployment. It does not yet prove:

- multi-instance or failover behavior;
- managed worker sandbox isolation;
- external authorization-registry availability and failover;
- point-in-time recovery;
- measured RTO/RPO;
- production monitoring and alerting;
- a complete user-facing application or dashboard;
- the full multi-sector Nexus platform.
