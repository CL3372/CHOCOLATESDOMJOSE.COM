import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

// NEON_DATABASE_URL comes from the Vercel ↔ Neon integration (the current
// database). DATABASE_URL is the old Replit-era database, kept as a fallback.
const connectionString = process.env.NEON_DATABASE_URL ?? process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error(
    "NEON_DATABASE_URL (or DATABASE_URL) must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({ connectionString });
export const db = drizzle(pool, { schema });

// Creates the shop's tables if they don't exist yet, so a brand-new database
// works straight away without a separate migration step. Runs once per
// server instance; safe to call before every query.
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS pending_orders (
  order_key text PRIMARY KEY,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS processed_payments (
  payment_id text PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS rate_limits (
  id text PRIMARY KEY,
  count integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL
);`;

let schemaReady: Promise<void> | undefined;
export function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = pool.query(SCHEMA_SQL).then(
      () => undefined,
      (err) => {
        schemaReady = undefined; // retry on the next call
        throw err;
      },
    );
  }
  return schemaReady;
}

export * from "./schema";
