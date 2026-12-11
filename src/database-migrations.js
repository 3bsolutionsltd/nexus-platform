import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const migrationsDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

export async function runMigrations(pool, directory = migrationsDirectory) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS nexus_schema_migrations (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const files = (await fs.readdir(directory))
    .filter(file => /^\d+_.+\.sql$/.test(file))
    .sort();

  for (const file of files) {
    const version = file.split('_', 1)[0];
    const applied = await pool.query(
      'SELECT 1 FROM nexus_schema_migrations WHERE version = $1',
      [version]
    );
    if (applied.rowCount > 0) {
      continue;
    }

    const sql = await fs.readFile(path.join(directory, file), 'utf8');
    const client = await pool.connect();
    let transactionStarted = false;
    try {
      await client.query('BEGIN');
      transactionStarted = true;
      await client.query(sql);
      await client.query(
        'INSERT INTO nexus_schema_migrations (version) VALUES ($1)',
        [version]
      );
      await client.query('COMMIT');
      transactionStarted = false;
    } catch (error) {
      if (transactionStarted) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], 'Database migration failed and rollback could not complete', { cause: error });
        }
      }
      throw error;
    } finally {
      client.release();
    }
  }
}
