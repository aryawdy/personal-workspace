import pg from 'pg';
import type { Config } from './config.ts';

export type Sql = <T = unknown>(text: string, params?: unknown[]) => Promise<T[]>;
export type Database = {
  sql: Sql;
  transaction: <T>(work: (sql: Sql) => Promise<T>) => Promise<T>;
  close: () => Promise<void>;
};

/** Dates travel as ISO strings, the same way the browser receives them. */
export const parseTimestamp = (value: string) => new Date(value).toISOString();

// PostgreSQL text cannot hold NUL, which command output may contain.
export const cleanParams = (params: unknown[] = []) => params.map((p) => (typeof p === 'string' ? p.replaceAll('\0', '') : p));

export function connect(options: pg.PoolConfig): Database {
  const types = new pg.TypeOverrides();
  types.setTypeParser(pg.types.builtins.TIMESTAMPTZ, parseTimestamp);
  const pool = new pg.Pool({ connectionTimeoutMillis: 5000, ...options, types });
  // Without a listener, PostgreSQL restarting would crash the website.
  pool.on('error', (error) => console.error(`Database connection lost: ${error.message}`));
  // The pool does not listen while a transaction holds a connection; the failing query reports the error.
  pool.on('connect', (client) => client.on('error', () => {}));

  const bind = (client: pg.Pool | pg.PoolClient): Sql => async <T>(text: string, params?: unknown[]) =>
    (await client.query(text, cleanParams(params))).rows as T[];

  return {
    sql: bind(pool),
    async transaction(work) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query('BEGIN');
        const result = await work(bind(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch((e: Error) => (broken = e));
        throw error;
      } finally {
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

export const connectFromConfig = ({ db }: Config) => connect(db);
