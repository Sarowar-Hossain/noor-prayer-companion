// Local development PostgreSQL: a private cluster inside server/.dev (gitignored),
// on port 54329, trusting local connections only. It never touches other
// PostgreSQL installs or their passwords.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dataDir = join(root, '.dev', 'pgdata');
const logFile = join(root, '.dev', 'postgres.log');
const port = process.env.NOOR_DEV_PG_PORT ?? '54329';
const bin = process.env.PG_BIN ?? (process.platform === 'win32' ? 'C:/Program Files/PostgreSQL/17/bin' : '/usr/lib/postgresql/17/bin');
const exe = (name) => join(bin, process.platform === 'win32' ? `${name}.exe` : name);

function run(name, args, { allowFail = false, quiet = false } = {}) {
  // The server started by pg_ctl inherits our handles: keep them detached so callers never hang.
  const result = spawnSync(exe(name), args, { stdio: quiet ? 'ignore' : 'inherit' });
  if (result.status !== 0 && !allowFail) process.exit(result.status ?? 1);
  return result.status;
}

const command = process.argv[2];
if (command === 'start') {
  if (!existsSync(join(dataDir, 'PG_VERSION'))) {
    mkdirSync(join(root, '.dev'), { recursive: true });
    run('initdb', ['-D', dataDir, '-U', 'noor', '--auth=trust', '--encoding=UTF8', '--locale=C']);
  }
  const running = spawnSync(exe('pg_ctl'), ['status', '-D', dataDir]).status === 0;
  if (!running) run('pg_ctl', ['start', '-D', dataDir, '-l', logFile, '-w', '-o', `-p ${port} -c listen_addresses=127.0.0.1`], { quiet: true });
  for (const db of ['noor', 'noor_test']) {
    run('psql', ['-h', '127.0.0.1', '-p', port, '-U', 'noor', '-d', 'postgres', '-v', 'ON_ERROR_STOP=0', '-q', '-c', `CREATE DATABASE ${db}`], { allowFail: true, quiet: true });
  }
  console.log(`dev postgres on 127.0.0.1:${port} (databases noor, noor_test)`);
} else if (command === 'stop') {
  run('pg_ctl', ['stop', '-D', dataDir, '-m', 'fast'], { allowFail: true });
} else {
  console.error('usage: dev-db.mjs start|stop');
  process.exit(2);
}
