import pg from 'pg';
import { runMigrations } from '../src/database-migrations.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required to run migrations');
}

const pool = new pg.Pool({ connectionString });
try {
  await runMigrations(pool);
  console.log('Database migrations applied');
} finally {
  await pool.end();
}
