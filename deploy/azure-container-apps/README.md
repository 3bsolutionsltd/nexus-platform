# Azure Container Apps dev/QA deployment

This template deploys the Nexus runtime configuration into an existing Azure Container Apps environment. It does not create the environment, managed PostgreSQL server, Key Vault, network, or identities.

The migration Job is always present and is manual-only. The runtime Container App is conditional and deployRuntime defaults to false, so the first deployment cannot start the app before the database migration has succeeded.

## Prerequisites

- Review the current Azure credit balance and portal cost estimates before creating or starting resources. A budget alert does not cap spending.
- Use an existing Container Apps environment whose VNet and DNS configuration can reach the managed PostgreSQL private endpoint.
- Store DATABASE_URL and the JSON value for NEXUS_AUTHORIZATION_REGISTRY in Key Vault. The parameter file contains only their Key Vault secret URIs, never secret values.
- Assign the runtime identity and the migration identity the Key Vault Secrets User role on the Key Vault. Use separate user-assigned identities for runtime secrets, migration secrets, and ACR image pulls.
- Assign the image-pull identity Container Registry Repository Reader access for the nexus-platform repository. Keep registry admin credentials disabled.
- Ensure the identities are attached to the app or Job, as configured by main.bicep, and the Key Vault uses Azure RBAC authorization.
- Set the OIDC issuer, audience, and JWKS URL to the values for the selected identity provider.
- Pin image to the immutable image digest in ACR and keep canonRelease at the Canon release packaged into that image.

Copy parameters.devqa.example.bicepparam to parameters.devqa.bicepparam, then replace every placeholder with the resource IDs, secret URIs, and OIDC values for the approved environment. The local parameter file is ignored by Git.

## Migration-gated rollout

Use the default deployRuntime = false for the first deployment and for every release that changes the database schema. Deploy in **Incremental** mode; do not use Complete mode. In Incremental mode, setting deployRuntime to false updates the migration Job while leaving an already deployed runtime app unchanged.

First review the proposed deployment:

    az deployment group what-if --resource-group rg-nexus-devqa --template-file deploy/azure-container-apps/main.bicep --parameters deploy/azure-container-apps/parameters.devqa.bicepparam --mode Incremental

After reviewing cost and the what-if result, create the deployment with the same parameters:

    az deployment group create --resource-group rg-nexus-devqa --template-file deploy/azure-container-apps/main.bicep --parameters deploy/azure-container-apps/parameters.devqa.bicepparam --mode Incremental

Start the migration Job manually. It runs one replica, has no automatic retries, and exits with the migration command's status:

    az containerapp job start --name nexus-platform-migrations --resource-group rg-nexus-devqa
    az containerapp job execution list --name nexus-platform-migrations --resource-group rg-nexus-devqa --output table

Inspect the newest execution and its logs in the Azure portal. Continue only after it reports **Succeeded**. If it fails, leave deployRuntime false, inspect the migration logs, correct the issue, and rerun the Job.

After a successful migration, set deployRuntime = true in the local parameter file, rerun what-if, review the change, and then run the incremental deployment. This creates the app on the first rollout or updates the existing app on later releases. The app uses HTTPS-only ingress, /health for liveness, and /ready for readiness so it does not receive traffic until the database is ready.

This template and runbook are deployment preparation only. They do not prove ACA startup, private networking, Key Vault access, migration execution, ingress, scaling, or failover until those checks are completed in the Azure environment.
