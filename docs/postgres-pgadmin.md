# PostgreSQL Setup Through pgAdmin

Docker is not required for the Nexus runtime.

1. In pgAdmin, create or select a PostgreSQL database for the runtime.
2. Confirm the database user has permission to connect and create tables in that database.
3. From `nexus-platform`, set `DATABASE_URL` with the real connection details:

```powershell
$env:DATABASE_URL = 'postgres://YOUR_USER:YOUR_PASSWORD@localhost:5432/YOUR_DATABASE'
```

4. Validate the persistence adapter:

```powershell
npm run test:postgres
```

The adapter creates `nexus_executions` automatically. The integration test writes a uniquely named tenant record, verifies persistence and tenant-scoped idempotency, and closes its database connection.

Do not commit the connection string or place a real password in `.env.example`. For deployed environments, provide `DATABASE_URL` through the platform's secret-management system.