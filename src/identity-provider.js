import { createRemoteJWKSet, jwtVerify } from 'jose';

export function createIdentityProvider({ env = process.env, createRemoteJWKSetImpl = createRemoteJWKSet, jwtVerifyImpl = jwtVerify, isTokenRevoked = null } = {}) {
  if (isTokenRevoked !== null && typeof isTokenRevoked !== 'function') {
    throw new TypeError('isTokenRevoked must be a function when provided');
  }
  if (env.NODE_ENV !== 'production') {
    const expectedToken = env.NEXUS_DEV_TOKEN;
    return {
      async verify(token) {
        if (!expectedToken || token !== expectedToken) {
          throw new Error('Authentication failed');
        }
        return { subject: 'local-development-user' };
      }
    };
  }

  const issuer = env.NEXUS_OIDC_ISSUER;
  const audience = env.NEXUS_OIDC_AUDIENCE;
  const jwksUrl = env.NEXUS_OIDC_JWKS_URL;
  if (!issuer || !audience || !jwksUrl) {
    throw new Error('NEXUS_OIDC_ISSUER, NEXUS_OIDC_AUDIENCE, and NEXUS_OIDC_JWKS_URL are required in production');
  }

  const jwks = createRemoteJWKSetImpl(new URL(jwksUrl), {
    cooldownDuration: parseEnvironmentInteger(env.NEXUS_OIDC_JWKS_COOLDOWN_MS, 30_000, 'NEXUS_OIDC_JWKS_COOLDOWN_MS'),
    cacheMaxAge: parseEnvironmentInteger(env.NEXUS_OIDC_JWKS_CACHE_MAX_AGE_MS, 600_000, 'NEXUS_OIDC_JWKS_CACHE_MAX_AGE_MS')
  });
  return {
    async verify(token) {
      const { payload } = await jwtVerifyImpl(token, jwks, { issuer, audience });
      if (isTokenRevoked) {
        let revoked;
        try {
          revoked = await isTokenRevoked({ token, claims: payload });
        } catch {
          throw new Error('Authentication failed');
        }
        if (revoked) {
          throw new Error('Authentication failed');
        }
      }
      return payload;
    }
  };
}

function parseEnvironmentInteger(value, fallback, name) {
  if (value === undefined || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return parsed;
}