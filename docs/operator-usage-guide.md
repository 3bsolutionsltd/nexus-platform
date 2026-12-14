# Nexus Platform operator usage guide

The current deployment exposes a secured API, not a user interface. An
integrating application or operator client authenticates through Cognito and
calls the runtime API with a bearer JWT.

## Endpoints

```text
GET  https://platform.3bs.ltd/health
GET  https://platform.3bs.ltd/ready
POST https://platform.3bs.ltd/v1/identity/authenticate
POST https://platform.3bs.ltd/v1/orchestration/dispatch
GET  https://platform.3bs.ltd/v1/executions/{execution_id}
```

`/health` proves that the process is alive. `/ready` proves that the database
and required runtime stores are available.

## Authentication model

The client obtains a Cognito JWT through the configured OAuth flow. The runtime
validates the token signature, issuer, audience, expiry, and JWKS key. It then
requires governed claims for production dispatch:

```text
tenant_id
worker_role_id
human_owner_id
nexus_principal_type=digital_worker
nexus_permissions=nexus:dispatch
```

The token subject must also be listed for the matching tenant and worker in
the runtime authorization registry. Never paste JWTs, passwords, or client
secrets into source control or support conversations.

## Dispatch workflow

1. Authenticate a controlled user or service through Cognito.
2. Obtain a bearer JWT without logging it.
3. Send the JWT and accountability headers.
4. Submit a worker-specific dispatch payload.
5. Record the returned `execution_id`.
6. Use an authorized audit token to retrieve the execution record.

Example request shape:

```json
{
  "worker_role_id": "DW-AMIS-REGISTRAR-01",
  "confidence_threshold": 0.95,
  "payload": {
    "student_id": "STUDENT-001",
    "program_code": "PROGRAM-001",
    "course_code": "COURSE-001"
  }
}
```

Required accountability headers:

```text
Authorization: Bearer <JWT>
X-Nexus-Tenant-ID: TNT-XXXXXXXX
X-Digital-Worker-ID: DW-...
X-Human-Owner-ID: approved-owner
X-Trace-ID: unique-trace-id
```

Add `X-Idempotency-Key` for a tenant-scoped retry-safe request. Reusing the
same key for the same tenant returns the original execution rather than
repeating the side effect.

## Response interpretation

A successful dispatch returns an execution record with an `execution_id`,
worker ID, tenant ID, state, result, validation results, warnings, approvals,
and escalation information. A completed enrollment returns
`enrollment_status: REGISTERED`. Low-confidence or policy-sensitive requests
may return a human-approval or escalation outcome instead.

Common failures:

| Error | Meaning |
|---|---|
| `AUTHENTICATION_REQUIRED` | Missing or invalid bearer JWT |
| `DISPATCH_PERMISSION_REQUIRED` | Token lacks `nexus:dispatch` |
| `TENANT_ID_INVALID` | Tenant does not match the Canon format |
| `WORKER_ID_INVALID` | Worker is not the pinned Canon worker |
| `ACCOUNTABILITY_HEADERS_REQUIRED` | Owner or trace context is missing |
| `AUTHORIZATION_REGISTRY_DENIED` | Subject/tenant/worker governance failed |
| `ONTOLOGY_VIOLATION` | Dispatch body does not satisfy the worker contract |

Responses include request and trace identifiers. Preserve them in client logs
for troubleshooting without logging credentials or tokens.

## Current product boundary

The deployed production path is the Digital Registrar vertical slice. It
supports governed enrollment dispatch and durable execution records. It is not
yet a general-purpose Nexus user interface, multi-sector production service,
or managed multi-instance platform. A frontend, broader worker workflows,
audit-read role, monitoring, and external authorization management are
separate follow-on capabilities.
