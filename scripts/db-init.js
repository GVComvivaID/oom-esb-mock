// Creates the database and loads schema + seed. Needs a MySQL login that can create databases.
// Local:  MYSQL_ADMIN_USER=root MYSQL_ADMIN_PASSWORD=... node scripts/db-init.js   (also creates the app user DB_USER)
// Cloud:  DB_SSL=true DB_INIT_CREATE_USER=false DB_USER=... DB_PASSWORD=... node scripts/db-init.js
//         (TiDB Cloud and most free hosts give you one user: the app reuses it, no extra user is created)
const fs = require('fs'); const path = require('path'); const mysql = require('mysql2/promise');
const yes = (v) => /^(1|true|on|yes)$/i.test(v || '');
(async () => {
  const createUser = process.env.DB_INIT_CREATE_USER ? yes(process.env.DB_INIT_CREATE_USER) : true;
  const db = process.env.DB_NAME || 'oom_esb_mock', u = process.env.DB_USER || 'oom', p = process.env.DB_PASSWORD || 'oom_pass';
  const c = await mysql.createConnection({ host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306),
    user: createUser ? (process.env.MYSQL_ADMIN_USER || 'root') : u,
    password: createUser ? (process.env.MYSQL_ADMIN_PASSWORD || '') : p,
    ssl: yes(process.env.DB_SSL) ? { minVersion: 'TLSv1.2', rejectUnauthorized: true } : undefined,
    multipleStatements: true, charset: 'utf8mb4' });
  const sql = (f) => fs.readFileSync(path.join(__dirname, '..', 'db', f), 'utf8').replace(/oom_esb_mock/g, db);
  await c.query(`DROP DATABASE IF EXISTS \`${db}\``);
  for (const f of ['01_schema.sql', '02_seed.sql']) await c.query(sql(f));
  if (createUser) await c.query(`CREATE USER IF NOT EXISTS '${u}'@'%' IDENTIFIED WITH mysql_native_password BY '${p}'; ALTER USER '${u}'@'%' IDENTIFIED WITH mysql_native_password BY '${p}'; GRANT ALL ON \`${db}\`.* TO '${u}'@'%'; FLUSH PRIVILEGES;`);
  const [[n]] = await c.query(`SELECT COUNT(*) n FROM \`${db}\`.subscriptions`);
  console.log(`Database ${db} ready: ${n.n} subscriptions${createUser ? `, user ${u}` : ''}`); await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
