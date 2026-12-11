targetScope = 'resourceGroup'

@description('Azure region shared by the existing Container Apps environment.')
param location string

@description('Resource ID of the existing Container Apps environment with network access to the private PostgreSQL server.')
param environmentId string

@description('Container App resource name.')
param appName string

@description('Manual migration Job resource name.')
param migrationJobName string

@description('Immutable ACR image reference, preferably pinned by digest.')
param image string

@description('ACR login server, for example nexusdevqa-gncbh7fcdva6h0es.azurecr.io.')
param registryServer string

@description('User-assigned identity with repository-scoped Container Registry Repository Reader access.')
param registryPullIdentityResourceId string

@description('Dedicated user-assigned identity with Key Vault Secrets User access for the runtime.')
param appKeyVaultIdentityResourceId string

@description('Dedicated user-assigned identity with Key Vault Secrets User access for the migration Job.')
param migrationKeyVaultIdentityResourceId string

@description('Key Vault secret URI containing the PostgreSQL connection string.')
param databaseUrlSecretUri string

@description('Key Vault secret URI containing the JSON authorization registry.')
param authorizationRegistrySecretUri string

@description('OIDC issuer URL used by the runtime.')
param oidcIssuer string

@description('OIDC audience expected by the runtime.')
param oidcAudience string

@description('OIDC JWKS URL used by the runtime.')
param oidcJwksUrl string

@description('Pinned Canon release packaged in the image.')
param canonRelease string = '1.3.0'

@description('Create or update the runtime app only after the migration Job has succeeded.')
param deployRuntime bool = false

@description('Expose the runtime through public HTTPS ingress after it is enabled.')
param publicIngress bool = true

@minValue(0)
@maxValue(10)
@description('Minimum runtime replica count. Zero allows scale-to-zero for the shared dev/QA environment.')
param minReplicas int = 0

@minValue(1)
@maxValue(10)
@description('Maximum runtime replica count.')
param maxReplicas int = 2

@description('Resource tags applied to the app and migration Job.')
param tags object = {}

resource migrationJob 'Microsoft.App/jobs@2026-07-01' = {
  name: migrationJobName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${migrationKeyVaultIdentityResourceId}': {}
      '${registryPullIdentityResourceId}': {}
    }
  }
  properties: {
    environmentId: environmentId
    configuration: {
      triggerType: 'Manual'
      manualTriggerConfig: {
        parallelism: 1
        replicaCompletionCount: 1
      }
      replicaRetryLimit: 0
      replicaTimeout: 1800
      registries: [
        {
          server: registryServer
          identity: registryPullIdentityResourceId
        }
      ]
      secrets: [
        {
          name: 'database-url'
          keyVaultUrl: databaseUrlSecretUri
          identity: migrationKeyVaultIdentityResourceId
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'migration'
          image: image
          command: [
            'node'
            'scripts/migrate.js'
          ]
          env: [
            {
              name: 'NODE_ENV'
              value: 'production'
            }
            {
              name: 'DATABASE_URL'
              secretRef: 'database-url'
            }
          ]
          resources: {
            cpu: any('0.5')
            memory: '1Gi'
          }
        }
      ]
    }
  }
}

resource runtimeApp 'Microsoft.App/containerApps@2026-07-01' = if (deployRuntime) {
  name: appName
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${appKeyVaultIdentityResourceId}': {}
      '${registryPullIdentityResourceId}': {}
    }
  }
  properties: {
    environmentId: environmentId
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: publicIngress
        allowInsecure: false
        targetPort: 3000
        transport: 'auto'
        traffic: [
          {
            latestRevision: true
            weight: 100
          }
        ]
      }
      registries: [
        {
          server: registryServer
          identity: registryPullIdentityResourceId
        }
      ]
      secrets: [
        {
          name: 'database-url'
          keyVaultUrl: databaseUrlSecretUri
          identity: appKeyVaultIdentityResourceId
        }
        {
          name: 'authorization-registry-json'
          keyVaultUrl: authorizationRegistrySecretUri
          identity: appKeyVaultIdentityResourceId
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'nexus-platform'
          image: image
          resources: {
            cpu: any('0.5')
            memory: '1Gi'
          }
          env: [
            {
              name: 'NODE_ENV'
              value: 'production'
            }
            {
              name: 'PORT'
              value: '3000'
            }
            {
              name: 'NEXUS_CANON_RELEASE'
              value: canonRelease
            }
            {
              name: 'NEXUS_OIDC_ISSUER'
              value: oidcIssuer
            }
            {
              name: 'NEXUS_OIDC_AUDIENCE'
              value: oidcAudience
            }
            {
              name: 'NEXUS_OIDC_JWKS_URL'
              value: oidcJwksUrl
            }
            {
              name: 'DATABASE_URL'
              secretRef: 'database-url'
            }
            {
              name: 'NEXUS_AUTHORIZATION_REGISTRY'
              secretRef: 'authorization-registry-json'
            }
          ]
          probes: [
            {
              type: 'Startup'
              httpGet: {
                path: '/health'
                port: 3000
              }
              initialDelaySeconds: 1
              periodSeconds: 5
              timeoutSeconds: 5
              failureThreshold: 12
            }
            {
              type: 'Liveness'
              httpGet: {
                path: '/health'
                port: 3000
              }
              periodSeconds: 30
              timeoutSeconds: 5
              failureThreshold: 3
            }
            {
              type: 'Readiness'
              httpGet: {
                path: '/ready'
                port: 3000
              }
              periodSeconds: 10
              timeoutSeconds: 5
              failureThreshold: 3
            }
          ]
        }
      ]
      scale: {
        minReplicas: minReplicas
        maxReplicas: maxReplicas
      }
    }
  }
}

output migrationJobName string = migrationJob.name
output runtimeDeploymentEnabled bool = deployRuntime
