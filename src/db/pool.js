import pg from 'pg';
import { env } from '../config/env.js';
const { Pool } = pg;
export const db = new Pool({
    connectionString: env.databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ...(process.env.NODE_ENV === 'production' ? { ssl: { rejectUnauthorized: env.databaseSslRejectUnauthorized } } : {}),
});
db.on('error', (error) => {
    console.error(JSON.stringify({ level: 'error', message: 'postgres_pool_error', event: 'postgres_pool_error', error: error.message }));
});
