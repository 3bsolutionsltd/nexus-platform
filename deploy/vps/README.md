# VPS deployment profile

This profile runs the Nexus Platform behind Caddy on a Linux VPS. For the
verified AWS deployment history and operator workflow, see
[`docs/vps-production-deployment.md`](../../docs/vps-production-deployment.md)
and [`docs/operator-usage-guide.md`](../../docs/operator-usage-guide.md).
The profile remains a template for other environments; the linked documents
record the current reference deployment evidence.

## Required host layout

```text
/opt/nexus-platform/
  deploy/vps/
  nexus-canon/
```

The `nexus-canon` directory must contain the pinned Canon `1.3.0` release and
must be read-only for the application container. Do not put credentials in the
repository or in the Canon directory.

## First deployment

Install Docker Engine and the Compose plugin on a supported Linux VPS. Open
only TCP ports `80` and `443` to the Internet. Restrict SSH to an
administrator-controlled source range, and do not publish application or
PostgreSQL ports.

```sh
cd /opt/nexus-platform
cp deploy/vps/.env.example deploy/vps/.env
chmod 600 deploy/vps/.env
$EDITOR deploy/vps/.env

docker compose -f deploy/vps/docker-compose.yml --env-file deploy/vps/.env config
docker compose -f deploy/vps/docker-compose.yml --env-file deploy/vps/.env up -d
docker compose -f deploy/vps/docker-compose.yml --env-file deploy/vps/.env ps
curl --fail https://platform.example.com/health
curl --fail https://platform.example.com/ready
```

The application container runs migrations before starting the server. Caddy
obtains and renews TLS certificates for `NEXUS_DOMAIN`; DNS must point to the
VPS before the first start. The `NEXUS_AUTHORIZATION_REGISTRY` value must be
the approved provider configuration, not a development placeholder.

## systemd supervision

Install the included unit after reviewing its paths:

```sh
sudo install -m 0644 deploy/vps/nexus-platform.service /etc/systemd/system/nexus-platform.service
sudo systemctl daemon-reload
sudo systemctl enable --now nexus-platform
sudo systemctl status nexus-platform
```

## Administrative access through Systems Manager

After attaching an instance role with `AmazonSSMManagedInstanceCore` and
confirming a Session Manager shell, remove the public SSH rule from the
instance security group. Keep only the public HTTP and HTTPS rules. The
instance can then be administered without depending on an administrator's
changing public IP address.

Use the AWS Console at **Systems Manager → Session Manager → Start session**,
or start a session from Windows PowerShell with the AWS CLI and Session Manager
Plugin installed and an operator identity permitted to call
`ssm:StartSession`:

```powershell
aws ssm start-session `
  --target INSTANCE_ID `
  --region eu-north-1
```

The EC2 instance role is not used by the local PowerShell terminal. Do not use
the deployment `.pem` key, Cognito client secret, or EC2 role credentials on
the administrator workstation. Verify access from the session with:

```sh
whoami
hostname
cd /opt/nexus-platform
curl --fail https://platform.example.com/ready
```

## Release and rollback

Pull and verify the approved image and Canon release before changing
`NEXUS_IMAGE` or `NEXUS_CANON_RELEASE`. Run the Compose `config` check, then
start the new release. Keep the previous image available until `/health`,
`/ready`, authenticated dispatch, and audit access have been checked. Database
migrations are forward-only; recover from a database backup rather than
removing applied migration records.

## Backup and recovery

Back up PostgreSQL to encrypted off-host storage at an approved interval. At
minimum, run a scheduled `pg_dump --format=custom` against the `postgres`
service, retain the migration version with the backup metadata, and regularly
restore into an isolated database. A backup that has not been restored is not
recovery evidence.

## Current evidence boundary

The repository validates this profile offline. A live VPS is not claimed until
the deployment has demonstrated DNS/TLS, migration-gated startup, authenticated
health and readiness, tenant-scoped dispatch, audit access, backup/restore,
restart recovery, disk/resource monitoring, and firewall/private-port checks.
