# Authorization Role Claims

This document defines the runtime claim boundary for Canon role mappings. It does not enable role-derived permissions by itself.

## Claim Source

The identity provider is the only trusted source of authorization claims. Production claims must come from a JWT whose signature, issuer, audience, and key identity have been verified by the configured identity provider. HTTP headers and request bodies must never supply roles or permissions.

## Canonical Claims

- `nexus_principal_type`: required principal type. Allowed values are `human` and `digital_worker`.
- `nexus_roles`: optional array of Canon role IDs. Each value must match `nexus:role:<slug>` and must resolve to a role in the pinned Canon authorization catalog.
- `nexus_permissions`: optional array of explicit Canon permission IDs. Existing runtime authorization continues to enforce these permissions until role resolution is deliberately enabled.
- `tenant_id`: required tenant context for tenant-scoped authorization.
- `sub`: required stable subject identifier for audit and registry lookups.
- `institution_id`: optional institution context for institution-specific human-owner assignments.

Role and permission claims are normalized from verified provider payloads into the authorization context. A role claim is not itself a permission and must not bypass Canon role validation.

## Normalization Rules

- The canonical wire shape for `nexus_roles` and `nexus_permissions` is an array of strings.
- Empty, non-string, unknown, or malformed values are ignored during context construction and cannot grant access.
- A missing or empty role claim produces no role-derived permissions.
- Unknown role IDs, principal-type mismatches, tenant assignment failures, and scope violations must fail closed when role resolution is enabled.
- Role claims do not override explicit permission denial or tenant isolation.

## Assignment and Scope Rules

- A tenant-scoped role is assigned to the verified `tenant_id` context and applies only to that tenant.
- A global-scoped role may authorize a global-scoped permission across request tenants, but the request must still carry a verified `tenant_id` for audit, registry, and data-isolation checks.
- A role claim does not create a tenant assignment, change the verified tenant, or grant access to another tenant.
- An institution-specific owner assignment must match both the verified `tenant_id` and `institution_id`; request headers cannot replace a verified institution claim when the registry requires one.
- A role's declared scope must be compatible with every permission it grants. A tenant-scoped role cannot grant a global permission.
- Multiple valid roles contribute the union of their canonical permissions. There are no deny permissions; absence of a required permission remains a denial.
- Unknown roles, duplicate or malformed assignments, and scope mismatches fail closed.
- Cross-tenant assignments, delegated assignments, expiration, and institutional ownership registries require a separate trusted authorization-provider contract; they are not inferred from JWT role strings.

## Digital Worker Global Authority

Digital Workers may hold global token-revocation authority through the Canon `nexus:role:security-worker` role. This is an intentional delegated-security policy, not a default capability of the `digital_worker` principal type.

The role may be effective only when all of the following are true:

- the verified principal type is `digital_worker`;
- the role is present in the pinned Canon catalog and permits `nexus:token-revocation:admin`;
- a trusted authorization or ownership registry confirms the delegated assignment and human accountability;
- the mutation records the Digital Worker subject, human owner, reason, target token, and audit timestamp.

Without those checks, the request must fail closed. The current runtime continues to require the explicit permission claim and does not yet perform this role resolution.

## Compatibility Boundary

The current runtime uses `nexus_permissions` for production authorization. `nexus_roles` is captured for future resolution but is not currently converted into permissions. Any implementation that enables role-derived permissions must first define role assignment, scope, conflict, and delegation rules and add focused fail-closed tests.

The pinned Canon release remains the source of truth for role IDs, allowed principal types, scopes, permissions, and audit requirements. Identity providers may map provider-native groups or roles to these canonical IDs, but they must not invent role semantics.
