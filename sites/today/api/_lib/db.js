// One small pool per running copy. The tables set themselves up on first use: every entry in
// migrations.js that is not in schema_migrations yet is applied once, in order, under a lock.
const postgres = require('postgres');
const config = require('./config');
const migrations = require('./migrations');

/* The address is taken apart by hand for two reasons. This library reads "sslmode=require" as "do not check
   the certificate", and sends options it does not know (Neon adds channel_binding) to the server, which refuses them. */
function options(address) {
  const url = new URL(address), local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return {
    host: url.hostname, port: Number(url.port) || 5432, database: decodeURIComponent(url.pathname.slice(1)),
    username: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    ssl: local ? false : 'verify-full',
    prepare: false, // works behind a pooler
    max: 3, idle_timeout: 20, connect_timeout: 10, onnotice: () => {},
  };
}

async function migrate(sql) {
  const names = Object.keys(migrations);
  const applied = async (tx) => new Set((await tx`select name from schema_migrations`).map((row) => row.name));
  try {
    const done = await applied(sql);
    if (names.every((name) => done.has(name))) return;
  } catch (error) { if (error.code !== '42P01') throw error; } // the very first use: no table yet
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(727001)`;
    await tx`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
    const done = await applied(tx);
    for (const name of names) {
      if (done.has(name)) continue;
      await tx.unsafe(migrations[name]);
      await tx`insert into schema_migrations (name) values (${name})`;
    }
  });
}

let pool = null;
async function db() {
  const address = config.databaseUrl();
  if (!pool || pool.address !== address) {
    const sql = postgres(options(address));
    pool = { address, sql, ready: migrate(sql) };
    pool.ready.catch(() => { if (pool?.sql === sql) pool = null; sql.end({ timeout: 1 }).catch(() => {}); }); // the next request tries again
  }
  const { sql, ready } = pool;
  await ready;
  return sql;
}
async function close() { const old = pool; pool = null; await old?.sql.end({ timeout: 1 }); }

module.exports = { db, close, options };
