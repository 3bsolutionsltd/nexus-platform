---
name: postgres-backup-restore
description: "Create, encrypt, upload, schedule, and restore Nexus PostgreSQL backups"
user-invocable: true
disable-model-invocation: true
---

# PostgreSQL backup and restore

Use this skill for Nexus production backup, restore, and recovery evidence.

## Procedure

1. Confirm the production Compose stack is healthy.
2. Create a custom-format `pg_dump` from the PostgreSQL container.
3. Upload to private, versioned, encrypted off-host storage.
4. Verify the object size and upload metadata.
5. Restore only into an isolated database.
6. Verify the Nexus tables and migration ledger.
7. Run application checks against the restored database when the environment
   permits it.
8. Record backup ID, timestamps, migration version, restore duration, and
   observed data-loss window.
9. Remove only the temporary restore database.
10. Schedule recurring backups with a systemd timer and verify one automated
    run.

Prefer an EC2 IAM role restricted to the backup bucket over static AWS access
keys. Never restore directly over the production database during a verification
exercise and never commit backup files or credentials.
