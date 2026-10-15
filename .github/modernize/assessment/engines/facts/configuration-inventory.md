# Configuration & Externalized Settings Inventory

The platform has a small file-based configuration surface supplemented by environment variables, Docker Compose, a Docker image, and an offline Kubernetes deployment profile. Secrets are currently supplied through environment variables or a Kubernetes Secret reference; no external configuration server or managed secret-store integration is present in this repository.

> Note: This inventory is based on the checked-in Node.js runtime, deployment manifests, CI workflow, and documentation. External cluster, database, identity-provider, vector-provider, and secret-manager settings are not available in this repository.

## Configuration Sources

| Source | Type | Path/Location | Notes |
|---|---|---|---|
| Local environment template | Environment template | `.env.example` | Documents `PORT`, development token, OIDC settings, Canon path, authorization registry, and a masked PostgreSQL URL. It is not loaded automatically by the runtime. |
| Runtime package manifest | Node/npm configuration | `package.json` | Declares ES modules, scripts, Node `>=20`, runtime dependencies, and the test/release commands. |
| Runtime lockfile | npm dependency lock | `package-lock.json` | Locks the npm dependency graph; consumed by `npm ci` in the image and CI. |
| Docker Compose | Local multi-service configuration | `docker-compose.yml` | Defines the app and PostgreSQL services, environment values, health checks, dependency order, resource limits, hardening, ports, and the PostgreSQL named volume. |
| Container image | Build/runtime configuration | `Dockerfile` | Uses `node:20-alpine`, sets `NODE_ENV=production`, installs production dependencies, runs as user `node`, exposes port `3000`, and defines a health check. |
| Kubernetes deployment profile | Offline deployment configuration | `deploy/kubernetes/nexus-platform.yaml` | Defines a two-replica Deployment, ServiceAccount, ClusterIP Service, PodDisruptionBudget, probes, resource bounds, security context, external Secret, and Canon ConfigMap mount. It is not a live cluster configuration. |
| CI workflow | Build/test environment | `.github/workflows/runtime-ci.yml` | GitHub Actions on push and pull request; uses Node 20, PostgreSQL 16, a test `DATABASE_URL`, and Canon release `1.1.0`. |
| Canon manifest | External runtime contract input | `../nexus-canon/06-implementations/workers/digital-registrar.json`, or `NEXUS_CANON_PATH` | Runtime loads the Digital Registrar manifest and optionally enforces `NEXUS_CANON_RELEASE`. Production requires a pinned semantic release. |
| Runtime environment | Externalized settings | `process.env` in `src/*.js` | Controls environment mode, persistence adapter, identity provider, Canon location, capacity scheduling, revocation retention, and Knowledge providers. |
| Migration directory | Database schema configuration | `migrations/001_*.sql` through `migrations/018_*.sql` | Applied explicitly by `npm run db:migrate`; startup verifies the schema but does not automatically mutate it. |
| Documentation/runbooks | Operational configuration guidance | `README.md`, `docs/deployment.md`, `docs/operations-runbook.md`, `docs/postgres-pgadmin.md`, `docs/recovery-runbook.md` | Documents required production settings, local database setup, backup/restore, and deployment responsibilities. |

Not found: Spring `application.*` or `bootstrap.*`, .NET `appsettings.*`/`web.config`, `config/*.js` or `config/*.ts`, external config repository URLs, Spring Cloud Config, Azure App Configuration, AWS AppConfig, Consul KV, Vault, Key Vault, AWS Secrets Manager, or Kubernetes ConfigMap data containing application properties. The Kubernetes Canon ConfigMap is a required mounted contract artifact, not a general application configuration store.

## Build Profiles

| Profile | Activation | Purpose | Key Dependencies/Plugins |
|---|---|---|---|
| Default npm runtime | `npm start` or `node src/server.js` | Starts the native Node HTTP runtime. | `pg` and `jose` at runtime. |
| Database migration | `npm run db:migrate` | Applies pending PostgreSQL migrations before a database-backed run. | `pg`; requires `DATABASE_URL`. |
| Runtime test | `npm test` | Runs the native Node test suites without requiring PostgreSQL. | Node built-in test runner. |
| PostgreSQL test | `npm run test:postgres` | Runs live adapter tests against the configured database. | `pg`; requires migrated PostgreSQL. |
| Contract validation | `npm run validate:contract` | Validates the Canon OpenAPI document and revocation permission metadata. | `@apidevtools/swagger-parser`. |
| Release validation | `npm run release:check` | Checks required files, Node 20 support, Canon manifest/release compatibility, contract validation, and AMIS certification. | Node scripts; Canon checkout. |
| AMIS certification | `npm run certify:amis` | Runs the Digital Registrar reference certification. | Node built-ins and runtime modules. |
| Container hardening verification | `npm run verify:container` | Renders and checks the Compose hardening profile. | Docker Compose CLI. |
| Kubernetes profile verification | `npm run verify:kubernetes` | Checks required offline manifest entries. | Node built-ins; no cluster connection. |
| Container production install | Docker build | Installs only production dependencies with `npm ci --omit=dev`. | `node:20-alpine`; npm. |
| CI verification | GitHub Actions push/pull request | Runs syntax, migrations, runtime tests, PostgreSQL tests, audit, and offline deployment checks. | `actions/checkout@v4`, `actions/setup-node@v4`, Node 20, PostgreSQL 16. |

There are no Maven, Gradle, .NET, webpack, Vite, esbuild, or conditional dependency-resolution profiles. `package.json` has no environment-specific build profile beyond the named scripts above.

## Runtime Profiles

| Profile | Activation Method | Config Files | Key Overrides |
|---|---|---|---|
| Local/non-production | `NODE_ENV` unset or any value other than `production` | `.env.example`; caller environment | Uses the development token identity provider, in-memory authorization registry, and file-backed execution store when `DATABASE_URL` is absent. |
| Compose development | `NODE_ENV=development` in `docker-compose.yml` | `docker-compose.yml` | Uses PostgreSQL at the internal Compose hostname, mounted Canon at `/nexus-canon`, and Canon release `1.1.0`. Migrations run before the app command. |
| Production | `NODE_ENV=production` in the caller environment or Docker image | `Dockerfile`; external environment/Secret | Requires PostgreSQL, OIDC issuer/audience/JWKS settings, an authorization registry or institution adapter, and a pinned Canon release. Uses verified JWTs and rejects the deterministic Knowledge embedding fallback. |
| Kubernetes deployment profile | No application profile flag; Deployment receives `envFrom` from `nexus-platform-config` | `deploy/kubernetes/nexus-platform.yaml` plus external Secret/ConfigMap | Sets Canon path explicitly; imports the remaining application settings from the external Secret. Database and ingress/network policy are supplied outside this repository. |
| CI | GitHub Actions job environment | `.github/workflows/runtime-ci.yml` | Sets test PostgreSQL URL and `NEXUS_CANON_RELEASE=1.1.0`; does not configure production OIDC. |

Profiles do not compose through Spring-style profile names. `NODE_ENV=production` is the main runtime branch; individual provider and capacity features are independently enabled by environment-variable presence or value.

## Properties Inventory

### Core Runtime and Persistence

| Property Key | Default | Profiles | Source |
|---|---|---|---|
| `NODE_ENV` | Unset locally; `production` in `Dockerfile`; `development` in Compose | Local, Compose, production, CI | Process environment. Selects authentication and production safeguards. |
| `PORT` | `3000` | All | Process environment; server parses it as a number. |
| `DATABASE_URL` | Unset | Optional local file adapter; required for production and PostgreSQL adapters | Process environment; contains sensitive credentials when used. |
| `NEXUS_EXECUTION_STORE` | `data/executions.json` resolved from the working directory | Local only when `DATABASE_URL` is absent | Process environment; selects the file-backed execution store path. Must not be used for multiple production instances. |
| `NEXUS_CANON_PATH` | Sibling `../nexus-canon` relative to the runtime source, or `/nexus-canon` in Compose/Kubernetes | All | Process environment. |
| `NEXUS_CANON_RELEASE` | Unset outside production; `1.1.0` in Compose and CI | Required and semver-pinned in production; optional elsewhere | Process environment; compared with the mounted Canon Digital Registrar manifest. |

### Identity and Authorization

| Property Key | Default | Profiles | Source |
|---|---|---|---|
| `NEXUS_DEV_TOKEN` | Unset; `.env.example` contains a replacement placeholder | Non-production only | Process environment; development authentication token. Never a production credential. |
| `NEXUS_OIDC_ISSUER` | None | Required in production | Process environment; OIDC issuer URL. |
| `NEXUS_OIDC_AUDIENCE` | None | Required in production | Process environment; expected JWT audience. |
| `NEXUS_OIDC_JWKS_URL` | None | Required in production | Process environment; remote signing-key URL. |
| `NEXUS_OIDC_JWKS_COOLDOWN_MS` | `30000` | Production OIDC | Process environment; must be a positive integer. |
| `NEXUS_OIDC_JWKS_CACHE_MAX_AGE_MS` | `600000` | Production OIDC | Process environment; must be a positive integer. |
| `NEXUS_AUTHORIZATION_REGISTRY` | Empty/unset; production then uses a fail-closed registry | Production reference authorization | Process environment containing JSON registry data. Sensitive identity/authorization data; production should replace it with an institution-managed adapter. |

### Capacity and Retention

| Property Key | Default | Profiles | Source |
|---|---|---|---|
| `NEXUS_CAPACITY_SCHEDULING` | Disabled unless exactly `true` | Optional local/distributed capacity scheduling | Process environment. Production requires `DATABASE_URL` when enabled. |
| `NEXUS_INSTANCE_ID` | `null` | Capacity scheduling | Process environment; identifies a runtime instance. |
| `NEXUS_WORKER_CAPACITY` | `1` | Capacity scheduling | Process environment; parsed as a number. |
| `NEXUS_CAPACITY_HEARTBEAT_MS` | `15000` | Capacity scheduling | Process environment; heartbeat interval parsed as a number. |
| `NEXUS_TOKEN_REVOCATION_CLEANUP_INTERVAL_MS` | `900000` (15 minutes) | PostgreSQL revocation retention | Process environment; scheduler interval parsed as a number. |
| `NEXUS_TOKEN_REVOCATION_CLEANUP_BATCH_SIZE` | `1000` | PostgreSQL revocation retention | Process environment; bounded cleanup batch size parsed as a number. |

### Knowledge Embedding Provider

| Property Key | Default | Profiles | Source |
|---|---|---|---|
| `NEXUS_KNOWLEDGE_EMBEDDING_ENDPOINT` | Unset; deterministic local provider is selected when absent | Optional local provider; required when selecting the HTTP provider | Process environment. Production rejects the deterministic fallback unless an explicit provider is injected. |
| `NEXUS_KNOWLEDGE_EMBEDDING_MODEL` | `null` | HTTP embedding provider | Process environment; optional model name. |
| `NEXUS_KNOWLEDGE_EMBEDDING_ALLOW_INSECURE_HTTP` | `false` | Local development exception | Process environment; only exact `true` allows non-HTTPS endpoints. |
| `NEXUS_KNOWLEDGE_EMBEDDING_TIMEOUT_MS` | `30000` | HTTP embedding provider | Process environment; positive integer milliseconds. |
| `NEXUS_KNOWLEDGE_EMBEDDING_DIMENSIONS` | `null` | HTTP/PostgreSQL Knowledge store | Process environment; optional positive integer. |
| `NEXUS_KNOWLEDGE_EMBEDDING_MAX_ATTEMPTS` | `1` | HTTP embedding provider | Process environment; positive integer. |
| `NEXUS_KNOWLEDGE_EMBEDDING_RETRY_DELAY_MS` | `0` | HTTP embedding provider | Process environment; non-negative integer milliseconds. |
| `NEXUS_KNOWLEDGE_EMBEDDING_MAX_RETRY_DELAY_MS` | `30000` | HTTP embedding provider | Process environment; non-negative integer milliseconds. |

### Knowledge Vector Index Provider

| Property Key | Default | Profiles | Source |
|---|---|---|---|
| `NEXUS_KNOWLEDGE_VECTOR_INDEX_ENDPOINT` | Unset; provider is injected when configured in code | Optional HTTP vector-index provider | Process environment. |
| `NEXUS_KNOWLEDGE_VECTOR_INDEX_ALLOW_INSECURE_HTTP` | `false` | Local development exception | Process environment; only exact `true` allows non-HTTPS endpoints. |
| `NEXUS_KNOWLEDGE_VECTOR_INDEX_TIMEOUT_MS` | `30000` | HTTP vector-index provider | Process environment; positive integer milliseconds. |
| `NEXUS_KNOWLEDGE_VECTOR_INDEX_DIMENSIONS` | `null` | HTTP vector-index provider | Process environment; optional positive integer. |
| `NEXUS_KNOWLEDGE_VECTOR_INDEX_MAX_ATTEMPTS` | `1` | HTTP vector-index provider | Process environment; positive integer. |
| `NEXUS_KNOWLEDGE_VECTOR_INDEX_RETRY_DELAY_MS` | `0` | HTTP vector-index provider | Process environment; non-negative integer milliseconds. |
| `NEXUS_KNOWLEDGE_VECTOR_INDEX_MAX_RETRY_DELAY_MS` | `30000` | HTTP vector-index provider | Process environment; non-negative integer milliseconds. |
| `NEXUS_KNOWLEDGE_VECTOR_INDEX_OVERFETCH` | `2`; valid range `1`-`10` | PostgreSQL Knowledge store with a vector index | Process environment; bounds remote candidate retrieval. |

No other property files, property placeholder chains, or profile-specific overrides were found. Provider API keys are not read from a named environment variable; the HTTP provider accepts an injected `apiKeyProvider`, allowing an external resolver to supply the secret at request time.

## Startup Parameters & Resource Requirements

| Service | JVM/Runtime Options | Memory | Instance Count |
|---|---|---|---|
| Native runtime | `node src/server.js`; `PORT` defaults to `3000`; no JVM options | Host-managed when run directly | Host-managed |
| Docker app | `CMD ["node", "src/server.js"]`; `NODE_ENV=production`; non-root `node` user; read-only root; `/tmp` tmpfs in Compose | Compose: `512m`, `1.0` CPU, `pids_limit=128`; Dockerfile does not set a memory limit | One Compose app container |
| Compose PostgreSQL | `postgres:16-alpine`; `pg_isready` health command | No explicit CPU/memory limit | One container with named volume `nexus-postgres-data` |
| Kubernetes app | Container image `nexus-platform:0.1.0`; no JVM settings | Requests: `250m` CPU/`256Mi`; limits: `1` CPU/`512Mi`; `/tmp` memory-backed `64Mi` | `2` replicas |
| CI PostgreSQL service | PostgreSQL 16 service container | GitHub-hosted runner allocation | One service container per job |

No JVM heap flags, `-D` system properties, autoscaling resource, or replica scaling policy is defined. Kubernetes uses a PodDisruptionBudget with `minAvailable: 1`; HPA and cluster autoscaling are absent.

## Startup Dependency Chain

1. **PostgreSQL -> application migration step**: Compose `depends_on` waits for the PostgreSQL health check (`pg_isready -U nexus -d nexus`). The app command then runs `npm run db:migrate`.
2. **Migration step -> application process**: Compose starts `node src/server.js` only after the migration command succeeds. Direct Docker and Kubernetes startup require migrations to have been run separately.
3. **Canon checkout/mount -> application module initialization**: `src/registrar.js` loads the Canon Digital Registrar manifest during module initialization. The path is the sibling checkout by default, or the configured/mounted `NEXUS_CANON_PATH`; production can require the pinned `NEXUS_CANON_RELEASE`.
4. **Application -> readiness**: Compose probes `/ready` every 10 seconds after a 10-second start period. Kubernetes readiness probes `/ready` every 10 seconds with a 5-second timeout and six failures allowed. The Dockerfile health check probes `/health` every 30 seconds.
5. **Application -> external production dependencies**: Production authentication requires the configured OIDC issuer, audience, and JWKS URL. PostgreSQL, authorization registry, embedding provider, vector index, ingress, and network policy are supplied by the deployment environment where enabled.
6. **Kubernetes external configuration -> application**: The Deployment imports `nexus-platform-config` through `envFrom`; `NEXUS_CANON_RELEASE` is also read explicitly from that Secret. The required `nexus-canon-release` ConfigMap is mounted read-only at `/nexus-canon`.

There is no `dockerize`, Spring Config retry, service discovery, or startup wait for external OIDC/vector providers. Provider health is handled by runtime behavior and optional readiness composition rather than a declared startup ordering mechanism.

## Secrets & Sensitive Configuration

| Secret Reference | Type | Storage (masked) |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string and credentials | Environment variable or Kubernetes Secret; examples use `[MASKED]` credentials. |
| `NEXUS_DEV_TOKEN` | Local bearer token | Environment variable from a local-only setup; `.env.example` contains a replacement placeholder. |
| `NEXUS_OIDC_ISSUER`, `NEXUS_OIDC_AUDIENCE`, `NEXUS_OIDC_JWKS_URL` | Identity-provider configuration | Environment variable or Kubernetes Secret; URLs are configuration, not embedded credentials. |
| `NEXUS_AUTHORIZATION_REGISTRY` | Authorization registry JSON | Environment variable or Kubernetes Secret; may contain tenant, worker, subject, and owner identifiers. |
| Embedding provider API key | Provider credential | Not read from a fixed environment variable; supplied through the injected `apiKeyProvider` resolver. |
| Vector-index API key | Provider credential | Not read from a fixed environment variable; supplied through the injected `apiKeyProvider` resolver. |
| `POSTGRES_PASSWORD` | Compose PostgreSQL development password | Fixed local/CI test credential in Compose/workflow configuration; value intentionally omitted here and not suitable for production. |
| `NEXUS_CANON_RELEASE` | Release pin | Kubernetes Secret key and CI/Compose environment value; integrity/configuration control rather than a credential. |

### Secrets Provisioning Workflow

- **Local development**: The operator copies the documented environment values into the process environment or uses an env file supplied to Docker. `.env.example` contains placeholders only. Local Compose intentionally uses fixed development PostgreSQL credentials and should not be promoted to production.
- **CI**: GitHub Actions supplies fixed non-production PostgreSQL service credentials and a Canon release pin in the job environment. No production identity or provider secret is used by the workflow.
- **Kubernetes**: The deployment platform must create `nexus-platform-config` as a Secret containing the application environment values. The Deployment imports it with `envFrom`, and reads `NEXUS_CANON_RELEASE` explicitly from the same Secret. The platform must separately provide the `nexus-canon-release` ConfigMap and external database, identity, ingress, and network configuration.
- **Provider credentials**: Embedding and vector-index credentials are intentionally resolved through injected functions rather than read directly from environment variables. The repository does not implement the resolver, managed identity, RBAC policy, rotation, or secret-store binding.
- **Access model**: No Vault, Key Vault, AWS Secrets Manager, sealed-secrets, workload identity, managed identity, or service-principal binding is defined in the repository. Production secret access and rotation therefore remain deployment responsibilities.

Actual secret values were not copied into this inventory.

## Feature Flags

| Flag Name | Default | Controlled By |
|---|---|---|
| Production authentication mode | Non-production development token mode | `NODE_ENV=production` switches to OIDC/JWKS verification. |
| PostgreSQL persistence | File-backed execution store when unset | Presence of `DATABASE_URL`; production requires it. |
| Distributed capacity scheduling | Disabled | `NEXUS_CAPACITY_SCHEDULING=true`. |
| HTTP embedding provider | Deterministic local embedding fallback | Presence of `NEXUS_KNOWLEDGE_EMBEDDING_ENDPOINT` or explicit provider injection. Production rejects the deterministic fallback. |
| Insecure embedding HTTP | Disabled | `NEXUS_KNOWLEDGE_EMBEDDING_ALLOW_INSECURE_HTTP=true`; intended for local development only. |
| HTTP vector-index provider | No provider unless configured/injected | Presence of `NEXUS_KNOWLEDGE_VECTOR_INDEX_ENDPOINT` or explicit provider injection. |
| Insecure vector-index HTTP | Disabled | `NEXUS_KNOWLEDGE_VECTOR_INDEX_ALLOW_INSECURE_HTTP=true`; intended for local development only. |
| Canon release enforcement | Optional outside production | `NEXUS_CANON_RELEASE`; mandatory pinned semver in production. |
| Authorization registry | Empty registry locally; fail-closed registry in production when unset | `NEXUS_AUTHORIZATION_REGISTRY` JSON or an injected institution-managed adapter. |

No LaunchDarkly, Unleash, OpenFeature, .NET FeatureManagement, Spring conditional-bean, A/B testing, or remote feature-flag service was found. Several constructor-injection options are code-level composition switches rather than externally managed flags.

## Framework & Runtime Versions

| Component | Version | Source |
|---|---|---|
| Node.js runtime | `>=20` | `package.json` engines; `node:20-alpine` Docker base; Node 20 CI setup. |
| npm | Lockfile/package-manager runtime; exact CLI version not pinned in repository | `package-lock.json`, Docker/CI npm commands. |
| HTTP server | Native Node `node:http` | `src/server.js`; no Express or Fastify dependency. |
| JWT/OIDC library | `jose ^6.2.12` | `package.json`. |
| PostgreSQL client | `pg ^8.23.0` | `package.json`. |
| OpenAPI validator | `@apidevtools/swagger-parser ^13.0.0` | `package.json` devDependencies. |
| PostgreSQL local image | `postgres:16-alpine` | `docker-compose.yml`. |
| PostgreSQL CI image | `postgres:16` | `.github/workflows/runtime-ci.yml`. |
| Application image | `node:20-alpine` | `Dockerfile`. |
| GitHub Actions checkout | `actions/checkout@v4` | CI workflow. |
| GitHub Actions Node setup | `actions/setup-node@v4` | CI workflow. |
| Canon contract release | `1.0.0` in Compose/CI and production pin validation | `docker-compose.yml`, CI workflow, Canon manifest, release scripts. |
| Kubernetes API resources | `v1`, `apps/v1`, `policy/v1` | `deploy/kubernetes/nexus-platform.yaml`. |

No Spring Boot, Spring Cloud, ASP.NET Core, Hibernate, EF Core, Maven, Gradle, or other framework configuration is present.
