const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'oom',
  password: process.env.DB_PASSWORD || 'oom_pass',
  database: process.env.DB_NAME || 'oom_esb_mock',
  charset: 'utf8mb4',
  connectionLimit: 10,
  dateStrings: true,
  decimalNumbers: true,
  // DB_SSL=true for cloud MySQL (TiDB Cloud, Aiven, PlanetScale…): TLS 1.2+, certificate verified
  ssl: /^(1|true|on)$/i.test(process.env.DB_SSL || '') ? { minVersion: 'TLSv1.2', rejectUnauthorized: true } : undefined,
});

async function q(sql, params = []) { const [rows] = await pool.query(sql, params); return rows; }
async function one(sql, params = []) { const rows = await q(sql, params); return rows[0] || null; }
async function tx(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const run = async (sql, params = []) => (await conn.query(sql, params))[0];
    const out = await fn(run);
    await conn.commit();
    return out;
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}
module.exports = { pool, q, one, tx };
