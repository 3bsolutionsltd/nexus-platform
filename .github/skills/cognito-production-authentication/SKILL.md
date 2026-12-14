---
name: cognito-production-authentication
description: "Configure and verify AWS Cognito JWT claims for Nexus production dispatch"
user-invocable: true
disable-model-invocation: true
---

# Cognito production authentication

Use this skill when configuring Cognito for a Nexus production or pilot
deployment.

## Procedure

1. Record the pool region, user-pool ID, app-client ID, issuer, and JWKS URL.
2. Configure a confidential OAuth client without placing its client secret in
   the runtime `.env`.
3. Use a Pre Token Generation trigger with the appropriate Cognito event
   version and add only approved Nexus claims.
4. Use a tenant ID matching `TNT-XXXXXXXX` and the canonical worker ID from
   the pinned Canon manifest.
5. Add the immutable Cognito subject to the runtime authorization registry.
6. Obtain a token through the Hosted UI or approved client flow without
   printing the token.
7. Verify `/v1/identity/authenticate`, then dispatch with accountability
   headers.
8. Record only status codes, trace IDs, and sanitized outcomes.

Never share passwords, client secrets, authorization codes, JWTs, or full
claim payloads. Treat Cognito authentication as identity verification only;
the Nexus authorization registry remains the governance boundary.
