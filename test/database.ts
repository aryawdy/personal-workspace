import { randomUUID } from 'node:crypto';
import { after } from 'node:test';
import { PGlite, types } from '@electric-sql/pglite';
import { openStore, type Store } from '../server/db.ts';
import { cleanParams, connect, parseTimestamp, type Database, type Sql } from '../server/postgres.ts';

const url = process.env.TEST_DATABASE_URL;
const embedded = url ? undefined : new PGlite({ parsers: { [types.TIMESTAMPTZ]: parseTimestamp } });
const cleanup: (() => Promise<unknown>)[] = [];
after(async () => {
  for (const step of cleanup.reverse()) await step();
  await embedded?.close();
});

/** An empty database in a schema of its own. Set TEST_DATABASE_URL to use a real server. */
export async function emptyDatabase(): Promise<Database> {
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  if (embedded) {
    await embedded.exec(`CREATE SCHEMA ${schema}; SET search_path TO ${schema}`);
    const bind = (q: Pick<PGlite, 'query'>): Sql => async <T>(text: string, params?: unknown[]) =>
      (await q.query<T>(text, cleanParams(params))).rows;
    return {
      sql: bind(embedded),
      transaction: (work) => embedded.transaction((tx) => work(bind(tx as unknown as PGlite))),
      close: async () => {},
    };
  }
  const admin = connect({ connectionString: url });
  await admin.sql(`CREATE SCHEMA ${schema}`);
  const database = connect({ connectionString: url, options: `-c search_path=${schema}` });
  cleanup.push(async () => {
    await database.close();
    await admin.sql(`DROP SCHEMA ${schema} CASCADE`);
    await admin.close();
  });
  return database;
}

export const emptyStore = async (): Promise<Store> => openStore(await emptyDatabase());
