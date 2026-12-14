# Nexus Platform Runtime

This repository is the executable reference implementation for the 3B Nexus platform. It consumes the Canon from the sibling `nexus-canon` repository.

## Current Slice

The first slice implements the Digital Registrar contract:

- `POST /v1/identity/authenticate`
- `POST /v1/orchestration/dispatch`
- tenant and worker identity checks
- standard enrollment completion
- human escalation for low confidence and policy exceptions
- durable execution records through an injected execution-store boundary
- tenant-scoped audit retrieval
- optional tenant-scoped `X-Idempotency-Key` replay protection
- `GET /v1/executions/{execution_id}` audit lookup
- `GET /ready` database readiness probe

See [docs/production-readiness-roadmap.md](docs/production-readiness-roadmap.md) for the complete platform roadmap and application catalog. See [docs/next-session-handoff.md](docs/next-session-handoff.md) before resuming implementation work.

The default Canon path is `../nexus-canon`. Set `NEXUS_CANON_PATH` when consuming a pinned checkout elsewhere. Set `NEXUS_DEV_TOKEN` for local authentication tests. Production validates bearer JWTs through the configured OIDC issuer, audience, and JWKS endpoint.

## Using Nexus in an organization

The current live deployment is a Digital Registrar pilot/reference slice. It
is used by an integrating client or operator application through the secured
HTTP API; there is not yet a general-purpose Nexus web UI.

Start with the [operator usage guide](docs/operator-usage-guide.md) for the
authentication, tenant and worker governance, accountability headers,
dispatch body, execution lookup, idempotency, and error handling. The
[VPS production deployment guide](docs/vps-production-deployment.md) explains
how the AWS-hosted runtime, Cognito, PostgreSQL, TLS, backups, and Session
Manager are operated.

An organization onboards by defining a tenant, assigning a governed human
owner and Digital Registrar worker subject, configuring the Cognito claims,
and placing the subject in the authorization registry. A client then
authenticates, dispatches an enrollment payload, stores the returned
`execution_id`, and performs a tenant-scoped audit lookup. The current static
registry and single-VPS topology are pilot boundaries; institution-managed
authorization, multi-instance failover, monitoring, and a user-facing
workflow remain future work.

## Container Image and Cloud Deployment Preparation

With the sibling `nexus-canon` checkout available at release `1.3.0`, build the shared dev/QA image locally:

```powershell
npm run build:aca-image
```

This creates `nexus-platform:devqa` and packages the pinned Canon Digital Registrar manifest and authorization catalog required by runtime startup. The image can be used with Cloud Run or Azure Container Apps. It has been pushed to the existing Azure ACR; those Azure resources are being retained temporarily while the Google Cloud path is prepared.

Google Cloud Run is the selected shared dev/QA target. See [the Google Cloud deployment guide](deploy/google-cloud/README.md) for the Artifact Registry, Cloud SQL, Secret Manager, and migration-gated rollout procedure. The guide is preparation only and does not provision Google Cloud resources. The previous Azure preparation is retained in [deploy/azure-container-apps/README.md](deploy/azure-container-apps/README.md) until the Google deployment is verified.

## Run

```powershell
npm test
npm start
```

`/health` reports that the process is alive. `/ready` verifies that the configured execution store is available and should be used by load balancers and deployment health checks.

To validate the PostgreSQL adapter locally, you can use either an existing PostgreSQL installation managed through pgAdmin or the optional Docker setup.

With an existing PostgreSQL server, create or select a database in pgAdmin, then set `DATABASE_URL` using that server's real username, password, host, port, and database name:

```powershell
$env:DATABASE_URL = 'postgres://YOUR_USER:YOUR_PASSWORD@localhost:5432/YOUR_DATABASE'
npm run db:migrate
npm run test:postgres
```

The migration user must be able to create tables. The runtime verifies that migrations have been applied; it does not change the schema automatically.

The normal `npm test` command does not require PostgreSQL. The database check is intentionally separate as `npm run test:postgres`.

The Docker route is optional:

```powershell
docker compose up -d --wait postgres
$env:DATABASE_URL = 'postgres://nexus:nexus@127.0.0.1:55432/nexus'
npm run db:migrate
npm run test:postgres
docker compose down
```

Docker publishes PostgreSQL on host port `55432` so it does not conflict with a Windows PostgreSQL service on port `5432`. The application container continues to use `postgres:5432` over the Compose network.

The Docker error `open //./pipe/docker_engine: The system cannot find the file specified` means Docker Desktop is not running. It is unrelated to PostgreSQL and can be avoided when using pgAdmin.

The CI workflow runs syntax checks, the local suite, PostgreSQL integration tests, and a high-severity dependency audit on every push and pull request.

Dispatch requests require the headers defined by the Canon and a JSON body containing `worker_role_id`, `payload`, and `confidence_threshold`. Supplying `X-Idempotency-Key` makes retries return the original execution for that tenant without repeating the side effect. Audit lookups require the matching `X-Nexus-Tenant-ID` header.

When `DATABASE_URL` is set, the runtime uses the PostgreSQL execution store and verifies the versioned schema on startup. The adapter enforces tenant-scoped idempotency uniqueness. Without `DATABASE_URL`, the file-backed execution store remains available for local reference runs only; it must not be used for multiple production instances.

When `NODE_ENV=production`, startup fails unless `DATABASE_URL`, `NEXUS_OIDC_ISSUER`, `NEXUS_OIDC_AUDIENCE`, and `NEXUS_OIDC_JWKS_URL` are configured. Dispatch also requires an `Authorization: Bearer <JWT>` header.

In production, tenant and worker identity are derived from verified JWT claims (`tenant_id` and `worker_role_id`, or the first `nexus_worker_roles` entry). The token must identify a `digital_worker` principal, include `human_owner_id`, and grant `nexus:dispatch` for dispatch or `nexus:execution:read` for audit access. Caller headers may provide accountability and tracing context, but conflicting tenant or worker headers are rejected.

Production dispatch also requires the worker subject and human owner to be present in the configured authorization registry. The current reference adapter accepts `NEXUS_AUTHORIZATION_REGISTRY` as JSON; an institution-managed database registry is required for a multi-tenant deployment.
