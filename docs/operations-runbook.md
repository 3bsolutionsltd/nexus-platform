# Nexus Platform Operations Runbook

## Startup

Set `DATABASE_URL`, `NEXUS_OIDC_ISSUER`, `NEXUS_OIDC_AUDIENCE`, and `NEXUS_OIDC_JWKS_URL` before starting with `NODE_ENV=production`. The process must fail closed if any required setting is missing.

## Probes

- `GET /health` confirms the process is alive.
- `GET /ready` confirms the execution store can be reached.

Route traffic only to instances returning `200` from `/ready`.

## Troubleshooting

1. Check the structured `http_request` logs and correlate with the `x-request-id` response header.
2. Check `/ready` before investigating application payloads.
3. Verify PostgreSQL connectivity and permissions for the configured database user.
4. Verify the OIDC issuer, audience, and JWKS endpoint when bearer tokens fail validation.

## Edge Controls

Terminate TLS, enforce request rate limits, and apply network-level access controls at the API gateway or ingress layer. These controls should be distributed and shared across runtime instances; the reference Node process does not provide an in-memory rate limiter.

## Shutdown

Send `SIGTERM` for a graceful shutdown. The server stops accepting connections and closes the execution-store connection before exiting.