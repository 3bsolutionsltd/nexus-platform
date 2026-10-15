# Deployment

The reference runtime can be built as a non-root Node.js container:

```powershell
docker build -t nexus-platform:local .
docker run --rm -p 3000:3000 --env-file .env nexus-platform:local
```

Production deployments must provide `DATABASE_URL`, the OIDC issuer, audience,
and JWKS URL, and `NEXUS_AUTHORIZATION_REGISTRY` or an institution-managed
authorization adapter. Run `npm run db:migrate` as a migration step before
starting application instances. The application verifies the migrated schema
at startup and does not mutate it automatically.

For local container validation, `docker compose up --build` starts PostgreSQL,
waits for its health check, runs the migrations, and starts the application.
The application health check uses `/ready`, so it only becomes healthy after
the database schema is available.

The Compose application container runs as the non-root `node` user with a
read-only root filesystem, a temporary `/tmp`, all Linux capabilities dropped,
`no-new-privileges`, and bounded process, memory, and CPU resources. PostgreSQL
retains its writable named volume. These settings provide local container
hardening evidence; managed deployment isolation and policy enforcement still
require validation in the target platform.

Run `npm run verify:container` to validate the rendered Compose hardening profile.
The check asserts the read-only root, dropped capabilities, privilege
restriction, resource bounds, health probe, and read-only Canon mount. It does
not prove managed worker sandbox isolation.

The Kubernetes deployment profile at
`deploy/kubernetes/nexus-platform.yaml` provides a non-root, restricted
two-replica application Deployment, a ClusterIP Service, a PodDisruptionBudget,
memory-backed `/tmp`, externalized configuration, and a required pinned Canon
ConfigMap mount. `NEXUS_CANON_RELEASE` must be present in the external
`nexus-platform-config` Secret and must match the mounted manifest version.
Run `npm run verify:kubernetes` to validate the required profile fields offline.
Apply it only after supplying the image, secret, `nexus-canon-release` ConfigMap,
database, ingress, and network policy for the target cluster; this repository
does not claim live cluster deployment evidence.

The container health check calls `/health`. Route TLS termination, ingress
authentication, distributed rate limiting, private database networking,
horizontal scaling, and rollback remain responsibilities of the deployment
platform and are not provided by the native HTTP server.