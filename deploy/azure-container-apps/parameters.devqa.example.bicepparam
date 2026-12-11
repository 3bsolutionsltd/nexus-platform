using './main.bicep'

param location = 'southafricanorth'
param environmentId = '/subscriptions/<subscription-id>/resourceGroups/<resource-group>/providers/Microsoft.App/managedEnvironments/<environment-name>'
param appName = 'nexus-platform-devqa'
param migrationJobName = 'nexus-platform-migrations'
param image = 'nexusdevqa-gncbh7fcdva6h0es.azurecr.io/nexus-platform@sha256:<image-digest>'
param registryServer = 'nexusdevqa-gncbh7fcdva6h0es.azurecr.io'
param registryPullIdentityResourceId = '/subscriptions/<subscription-id>/resourceGroups/<resource-group>/providers/Microsoft.ManagedIdentity/userAssignedIdentities/<registry-pull-identity>'
param appKeyVaultIdentityResourceId = '/subscriptions/<subscription-id>/resourceGroups/<resource-group>/providers/Microsoft.ManagedIdentity/userAssignedIdentities/<runtime-secrets-identity>'
param migrationKeyVaultIdentityResourceId = '/subscriptions/<subscription-id>/resourceGroups/<resource-group>/providers/Microsoft.ManagedIdentity/userAssignedIdentities/<migration-secrets-identity>'
param databaseUrlSecretUri = 'https://<key-vault-name>.vault.azure.net/secrets/nexus-database-url'
param authorizationRegistrySecretUri = 'https://<key-vault-name>.vault.azure.net/secrets/nexus-authorization-registry'
param oidcIssuer = 'https://<oidc-issuer>/'
param oidcAudience = '<oidc-audience>'
param oidcJwksUrl = 'https://<oidc-issuer>/.well-known/jwks.json'
param deployRuntime = false
param publicIngress = true
