# Recovery Runbook

This runbook covers the PostgreSQL-backed Digital Registrar reference runtime.
Production operators must adapt the commands to their managed PostgreSQL service,
credential policy, and approved backup system.

## Backup

Create a compressed logical backup with a role that can read the application
schema:

```powershell
pg_dump --format=custom --file=nexus-executions.dump "$env:DATABASE_URL"
```

Store the dump in approved encrypted backup storage. Record the backup timestamp,
source database, migration version, and retention expiry with the backup metadata.

## Restore Verification

Restore into an isolated database, then apply migrations and run the application
checks against that database:

```powershell
createdb nexus_restore_check
pg_restore --clean --if-exists --dbname=nexus_restore_check nexus-executions.dump
$env:DATABASE_URL = "postgres://USER:PASSWORD@HOST:5432/nexus_restore_check"
npm run db:migrate
npm run check
npm test
```

Do not restore directly over the production database during a verification
exercise. Capture the restored migration version and the result of the smoke
checks as recovery evidence.

## Service Recovery

1. Stop traffic at the deployment gateway.
2. Restore the latest approved backup to the selected recovery database.
3. Run `npm run db:migrate` with the migration role.
4. Start the application with the runtime role and verify `/health` and `/ready`.
5. Run a tenant-scoped execution lookup and a representative dispatch smoke test.
6. Re-enable traffic only after audit access and idempotency behavior are verified.

## Migration Rollback

Migrations are forward-only in this reference runtime. A failed migration must
be handled by restoring the last known-good database backup, correcting the
migration, and deploying the corrected forward migration. Never edit an applied
migration in place or remove rows from `nexus_schema_migrations` in production.

## Required Evidence

For each recovery exercise, retain:

- Backup identifier, timestamp, source, and migration version.
- Restore start and completion timestamps.
- `/health` and `/ready` responses.
- Smoke-test request IDs and outcomes.
- Observed recovery time and estimated data-loss window.
- Operator approval and any follow-up actions.

The repository does not claim backup, restore, point-in-time recovery, or
high-availability evidence until an exercise has been completed against the
production target database service.
