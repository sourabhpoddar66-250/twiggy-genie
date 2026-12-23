import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { config } from "../config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const schemaPath = path.resolve(__dirname, "./schema.sql");

export interface DbQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<DbQueryResult<T>>;
}

export interface Database extends DbClient {
  mode: "postgres" | "pglite";
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

let dbInstance: Database | null = null;
let initPromise: Promise<Database> | null = null;

function createPostgresDb(connectionString: string): Database {
  const pool = new pg.Pool({
    connectionString,
    ssl: /localhost|127\.0\.0\.1/.test(connectionString)
      ? undefined
      : { rejectUnauthorized: false },
  });

  return {
    mode: "postgres",
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      const res = await pool.query(sql, params);
      return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
    },
    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const tx: DbClient = {
          async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
            const res = await client.query(sql, params);
            return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
          },
        };
        const result = await fn(tx);
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

async function createPgliteDb(dataDir: string): Promise<Database> {
  if (dataDir !== "memory://") {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const pgLite = dataDir === "memory://" ? new PGlite() : new PGlite(dataDir);
  await pgLite.waitReady;

  // Serialize concurrent transactions cleanly on single-connection PGlite
  let txLock: Promise<void> = Promise.resolve();

  return {
    mode: "pglite",
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      const res = await pgLite.query<T>(sql, params);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    },
    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      const prev = txLock;
      let release!: () => void;
      txLock = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;
      try {
        await pgLite.query("BEGIN");
        const tx: DbClient = {
          async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
            const res = await pgLite.query<R>(sql, params);
            return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
          },
        };
        const result = await fn(tx);
        await pgLite.query("COMMIT");
        return result;
      } catch (err) {
        await pgLite.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        release();
      }
    },
    async close() {
      await pgLite.close();
    },
  };
}

export async function runSchema(db: Database): Promise<void> {
  const schemaSql = fs.readFileSync(schemaPath, "utf8");
  const statements = schemaSql
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const stmt of statements) {
    await db.query(stmt);
  }
}

export async function getDb(options?: { memory?: boolean }): Promise<Database> {
  if (dbInstance) return dbInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const db =
      !options?.memory && config.databaseUrl
        ? createPostgresDb(config.databaseUrl)
        : await createPgliteDb(options?.memory ? "memory://" : config.pgliteDir);
    await runSchema(db);
    dbInstance = db;
    return db;
  })();

  return initPromise;
}

export async function resetDbForTests(): Promise<Database> {
  if (dbInstance) {
    await dbInstance.close().catch(() => {});
    dbInstance = null;
  }
  initPromise = null;
  return getDb({ memory: true });
}
