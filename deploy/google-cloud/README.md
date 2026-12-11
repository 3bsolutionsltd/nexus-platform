# Google Cloud Run dev/QA deployment

The selected shared dev/QA target is Cloud Run with Artifact Registry, Cloud SQL for PostgreSQL, and Secret Manager. The suggested region is `africa-south1` (Johannesburg), subject to confirming that the required products and database tier are available for the selected project.

This guide prepares a deployment; it does not provision Google Cloud resources. Keep the existing Azure resource group and ACR until the Google deployment has been verified. Do not put credentials, database URLs, secret values, or service-account keys in source control or chat.

## Cost and account safeguards

- Confirm the Google Cloud project is linked to the intended billing account and inspect any available credit and expiration date before creating resources. Do not assume Azure credit applies to Google Cloud.
- Create a Google Cloud Billing budget with email alerts. Budgets are alerts, not hard spending caps.
- Cloud Run request-based services can scale to zero. Google's published free grant currently includes 180,000 vCPU-seconds, 360,000 GiB-seconds, and 2 million requests per subscription per month; usage and region pricing can change.
- Cloud SQL compute is charged while the instance runs, even when the app is idle. Review the current `africa-south1` estimate, storage, backup, and networking charges in the Google Cloud Pricing Calculator before creating the instance. For a temporary QA environment, stop the database when it is not being tested; storage and retained backups can still incur charges.
- Artifact Registry storage and network transfer can also incur charges. Use one regional repository and remove obsolete image tags after confirming they are no longer needed.

## Prerequisites

- An active Google Cloud project with billing enabled and an owner who can grant required IAM roles.
- Google Cloud CLI (`gcloud`) and Docker installed locally, with the correct project selected using `gcloud config set project PROJECT_ID`.
- The existing local `nexus-platform:devqa` image, built from the pinned Canon `1.3.0` release.
- The production OIDC issuer, audience, and JWKS URL. The Cloud Run service is internet-reachable over HTTPS, but application endpoints still require the runtime's OIDC/JWT authorization. Do not configure Cloud Run IAM to bypass application authorization assumptions.

Enable the APIs in the selected project:

```powershell
gcloud services enable run.googleapis.com artifactregistry.googleapis.com sqladmin.googleapis.com secretmanager.googleapis.com --project=PROJECT_ID
```

Confirm `africa-south1` availability and pricing for Cloud Run, Artifact Registry, Cloud SQL for PostgreSQL, and Secret Manager before provisioning.

## Publish the image

Create a regional Docker repository, configure Docker's credential helper, and push the already-built image:

```powershell
gcloud artifacts repositories create nexus-devqa --repository-format=docker --location=africa-south1 --project=PROJECT_ID
gcloud auth configure-docker africa-south1-docker.pkg.dev
docker tag nexus-platform:devqa africa-south1-docker.pkg.dev/PROJECT_ID/nexus-devqa/nexus-platform:devqa
docker push africa-south1-docker.pkg.dev/PROJECT_ID/nexus-devqa/nexus-platform:devqa
```

After pushing, record the image digest and use the immutable `@sha256:...` reference for the migration Job and Cloud Run service. Do not rely on a mutable `devqa` tag for a release.

## Database and secrets

1. In Cloud SQL, create a PostgreSQL instance in `africa-south1`, with high availability disabled for this temporary shared dev/QA environment. Select the least expensive supported compute and storage settings only after reviewing the estimate. Use PostgreSQL 16 to match the local/tested runtime.
2. Create the `nexus` database and a dedicated runtime database user. The migration Job and runtime initially use the same database principal because current migrations do not grant privileges to a separate runtime role. Separate migration/runtime database privileges require a deliberate schema-grant change and tests.
3. Configure the Cloud Run Cloud SQL integration for the instance. The integration exposes the Unix socket at `/cloudsql/PROJECT_ID:africa-south1:INSTANCE_ID`; the application does not need a raw database IP connection. Do not add broad authorized networks. Cloud SQL access is granted to the service identities using IAM.
4. Create two service accounts: one for the Cloud Run service and one for the migration Job. Grant each `roles/cloudsql.client`. Grant `roles/secretmanager.secretAccessor` only on the secret(s) each identity needs. Do not use service-account key files.
5. Add Secret Manager versions for `DATABASE_URL` and `NEXUS_AUTHORIZATION_REGISTRY`. Use a database URL whose host query parameter is the URL-encoded Cloud SQL socket directory, for example:

   `postgresql://DB_USER:URL_ENCODED_PASSWORD@/nexus?host=%2Fcloudsql%2FPROJECT_ID%3Aafrica-south1%3AINSTANCE_ID`

   The password must be URL-encoded. Store the complete URL only in Secret Manager. Do not put it in shell history, a checked-in parameter file, or logs. Grant the migration and runtime service accounts access to the database URL secret; grant only the runtime account access to the authorization-registry secret.

## Migration-gated deployment

Set these PowerShell variables for the commands below. Replace every placeholder with non-secret resource names/values. Do not paste secrets into these commands:

```powershell
$Project = 'PROJECT_ID'
$Region = 'africa-south1'
$Image = 'africa-south1-docker.pkg.dev/PROJECT_ID/nexus-devqa/nexus-platform@sha256:IMAGE_DIGEST'
$Instance = 'PROJECT_ID:africa-south1:INSTANCE_ID'
$MigrationIdentity = 'nexus-migrator@PROJECT_ID.iam.gserviceaccount.com'
$RuntimeIdentity = 'nexus-runtime@PROJECT_ID.iam.gserviceaccount.com'
```

Deploy a single-task Cloud Run Job with no automatic retry. Pin the secret version to the reviewed version number:

```powershell
gcloud run jobs deploy nexus-platform-migrations `
  --project=$Project --region=$Region --image=$Image `
  --service-account=$MigrationIdentity `
  --set-cloudsql-instances=$Instance `
  --set-secrets=DATABASE_URL=nexus-database-url:SECRET_VERSION `
  --set-env-vars=NODE_ENV=production `
  --command=node --args=scripts/migrate.js `
  --tasks=1 --parallelism=1 --max-retries=0 --task-timeout=30m
```

Run the migration and inspect its execution. Do not deploy the service unless the Job succeeds:

```powershell
gcloud run jobs execute nexus-platform-migrations --project=$Project --region=$Region --wait
gcloud run jobs executions list --job=nexus-platform-migrations --project=$Project --region=$Region
```

After confirming migration success, deploy the Cloud Run service. `--allow-unauthenticated` allows HTTPS requests to reach the app; the runtime's OIDC/JWT authorization remains responsible for protecting application APIs. Keep `--min=0` for scale-to-zero dev/QA and set a small maximum replica limit:

```powershell
gcloud run deploy nexus-platform-devqa `
  --project=$Project --region=$Region --image=$Image `
  --service-account=$RuntimeIdentity `
  --add-cloudsql-instances=$Instance `
  --set-secrets=DATABASE_URL=nexus-database-url:SECRET_VERSION,NEXUS_AUTHORIZATION_REGISTRY=nexus-authorization-registry:SECRET_VERSION `
  --set-env-vars=NODE_ENV=production,NEXUS_CANON_RELEASE=1.3.0,NEXUS_OIDC_ISSUER=OIDC_ISSUER,NEXUS_OIDC_AUDIENCE=OIDC_AUDIENCE,NEXUS_OIDC_JWKS_URL=OIDC_JWKS_URL `
  --port=3000 --cpu=1 --memory=512Mi --min=0 --max=2 `
  --allow-unauthenticated
```

Verify `/health`, `/ready`, authenticated dispatch, tenant isolation, logs, database connectivity, and a second deployment/restart before considering the Google path verified. Remove or stop temporary services when testing is complete, while accounting for Cloud SQL storage and backup charges. Keep Azure resources until the Google path is verified and cleanup is explicitly approved.

This runbook is deployment preparation only. It does not prove Google Cloud service availability in the chosen project, actual pricing, IAM propagation, migration success, Cloud Run behavior, multi-instance operation, or failover.

## References

- [Cloud Run pricing and free grant](https://cloud.google.com/run/pricing)
- [Cloud Run billing behavior](https://docs.cloud.google.com/run/docs/about-instance-autoscaling)
- [Connect Cloud Run to Cloud SQL for PostgreSQL](https://docs.cloud.google.com/sql/docs/postgres/connect-run)
- [Cloud SQL pricing](https://cloud.google.com/sql/pricing)
- [Artifact Registry image push/pull](https://docs.cloud.google.com/artifact-registry/docs/docker/pushing-and-pulling)
- [Secret Manager pricing](https://cloud.google.com/secret-manager/pricing)
- [Google Cloud budget alerts](https://docs.cloud.google.com/billing/docs/how-to/budgets)
