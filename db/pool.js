import pg from 'pg';

const { Pool } = pg;

const connectionString = process.env.DATABASE_URL;
const useSsl =
  process.env.DATABASE_SSL === 'true' ||
  (typeof connectionString === 'string' && connectionString.includes('render.com'));

export const pool = new Pool({
  connectionString,
  ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
});
