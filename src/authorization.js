export const PERMISSIONS = Object.freeze({
  dispatch: 'nexus:dispatch',
  executionRead: 'nexus:execution:read',
  tokenRevocationAdmin: 'nexus:token-revocation:admin'
});

export class MemoryAuthorizationRegistry {
  #workers;
  #owners;
  #institutionOwners;
  #roles;

  constructor({ workers = [], owners = [], roles = [] } = {}) {
    this.#workers = new Set(workers.map(worker => `${worker.tenantId}:${worker.workerRoleId}:${worker.subject}`));
    this.#owners = new Set(owners.filter(owner => !owner.institutionId).map(owner => `${owner.tenantId}:${owner.ownerId}`));
    this.#institutionOwners = new Set(owners.filter(owner => owner.institutionId).map(owner => `${owner.tenantId}:${owner.institutionId}:${owner.ownerId}`));
    this.#roles = new Set(roles.map(role => `${role.tenantId ?? '*'}:${role.principalType}:${role.subject}:${role.roleId}`));
  }

  async authorize({ tenantId, workerRoleId, subject, humanOwnerId, institutionId }) {
    const ownerAuthorized = this.#owners.has(`${tenantId}:${humanOwnerId}`)
      || (institutionId && this.#institutionOwners.has(`${tenantId}:${institutionId}:${humanOwnerId}`));
    return this.#workers.has(`${tenantId}:${workerRoleId}:${subject}`) && ownerAuthorized;
  }

  async authorizeRole({ tenantId, principalType, subject, roleId, scope }) {
    const assignmentTenant = scope === 'global' ? '*' : tenantId;
    return this.#roles.has(`${assignmentTenant}:${principalType}:${subject}:${roleId}`);
  }
}

export class FailClosedAuthorizationRegistry {
  async authorize() {
    return false;
  }

  async authorizeRole() {
    return false;
  }
}

function configuredRegistry() {
  const raw = process.env.NEXUS_AUTHORIZATION_REGISTRY;
  if (!raw) {
    return null;
  }
  try {
    return new MemoryAuthorizationRegistry(JSON.parse(raw));
  } catch {
    throw new Error('NEXUS_AUTHORIZATION_REGISTRY must contain valid JSON');
  }
}

export function createAuthorizationRegistry(environment) {
  if (environment !== 'production') {
    return new MemoryAuthorizationRegistry();
  }
  return configuredRegistry() || new FailClosedAuthorizationRegistry();
}

function claimList(claims, name) {
  const value = claims[name];
  if (Array.isArray(value)) {
    return value.filter(item => typeof item === 'string');
  }
  return typeof value === 'string' ? [value] : [];
}

export function createAuthorizationContext(claims) {
  const permissions = claimList(claims, 'nexus_permissions');
  const workerRoles = claimList(claims, 'nexus_worker_roles');
  return {
    subject: claims.sub || claims.subject,
    tenantId: claims.tenant_id,
    workerRoleId: claims.worker_role_id || workerRoles[0],
    humanOwnerId: claims.human_owner_id,
    institutionId: claims.institution_id,
    principalType: claims.nexus_principal_type,
    permissions,
    roles: claimList(claims, 'nexus_roles')
  };
}

export async function resolveRolePermissions({ context, catalog, authorizationRegistry, production }) {
  if (!production || context.roles.length === 0) {
    return context;
  }
  if (!catalog || !Array.isArray(catalog.permissions) || !Array.isArray(catalog.roles)) {
    return { ...context, authorizationError: 'AUTHORIZATION_CATALOG_UNAVAILABLE' };
  }

  const permissionById = new Map(catalog.permissions.map(permission => [permission.id, permission]));
  const roleById = new Map(catalog.roles.map(role => [role.id, role]));
  const resolvedPermissions = new Set(context.permissions);
  for (const roleId of context.roles) {
    const role = roleById.get(roleId);
    if (!role || !role.principal_types.includes(context.principalType) || !role.permissions.every(permissionId => permissionById.has(permissionId))) {
      return { ...context, authorizationError: 'ROLE_CLAIM_INVALID' };
    }
    if (role.scope === 'tenant' && !context.tenantId) {
      return { ...context, authorizationError: 'ROLE_TENANT_REQUIRED' };
    }
    if (role.scope === 'tenant' && role.permissions.some(permissionId => permissionById.get(permissionId).scope !== 'tenant')) {
      return { ...context, authorizationError: 'ROLE_SCOPE_INVALID' };
    }
    let assigned = false;
    try {
      assigned = await authorizationRegistry.authorizeRole({
        tenantId: context.tenantId,
        institutionId: context.institutionId,
        principalType: context.principalType,
        subject: context.subject,
        roleId,
        scope: role.scope
      });
    } catch {
      assigned = false;
    }
    if (!assigned) {
      return { ...context, authorizationError: 'ROLE_ASSIGNMENT_DENIED' };
    }
    role.permissions.forEach(permissionId => resolvedPermissions.add(permissionId));
  }
  return { ...context, permissions: [...resolvedPermissions] };
}

export function hasPermission(authentication, permission) {
  return !authentication.authorizationError && (!authentication.production || authentication.permissions.includes(permission));
}

export function validateProductionClaims(authentication) {
  if (!authentication.tenantId) {
    return 'TENANT_CLAIM_REQUIRED';
  }
  if (!authentication.workerRoleId) {
    return 'WORKER_CLAIM_REQUIRED';
  }
  if (authentication.principalType !== 'digital_worker') {
    return 'WORKER_PRINCIPAL_TYPE_INVALID';
  }
  if (!authentication.humanOwnerId) {
    return 'HUMAN_OWNER_CLAIM_REQUIRED';
  }
  return null;
}