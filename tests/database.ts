import { PGlite } from '@electric-sql/pglite';
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api';

/**
 * Puts an empty in-memory PostgreSQL with the app's tables behind src/db/index.ts.
 * Call it before importing anything that uses the database.
 */
export async function useTestDatabase(): Promise<PGlite> {
  const pg = await PGlite.create();
  const schema = await import('../src/db/schema.ts');
  for (const statement of await generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema))) {
    await pg.exec(statement);
  }
  // Drizzle expects dates as text, like it gets them from the pg driver
  const asText = (value: string) => value;
  const parsers = { 1082: asText, 1114: asText, 1184: asText };
  const pool = {
    query: (q: { text: string; rowMode?: 'array' }, params?: unknown[]) =>
      pg.query(q.text, params, { rowMode: q.rowMode, parsers }),
  };
  global._postgresPool = pool as unknown as typeof global._postgresPool;
  return pg;
}
