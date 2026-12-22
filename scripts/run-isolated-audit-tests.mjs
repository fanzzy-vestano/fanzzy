import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync, createWriteStream } from 'node:fs';
import { resolve, join, relative, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { buildSanitizedLocalTestEnv } from './dev-test.mjs';

const root = process.cwd();
const base = resolve(root, 'work/application-audit');
const target = join(base, `test-project-${Date.now()}`);
if (relative(base, target).startsWith('..') || existsSync(target)) throw Error('Expected a new isolated test directory.');
mkdirSync(target, { recursive: true });
for (const entry of ['app', 'lib', 'public', 'scripts', 'worker', 'supabase', 'config', 'tests']) {
  cpSync(join(root, entry), join(target, entry), { recursive: true, filter: source => !source.split(/[\\/]/).includes('node_modules') });
}
for (const name of readdirSync(root)) {
  if (/^(package\.json|tsconfig.*\.json|next-env\.d\.ts|next\.config\..*|vite\.config\..*|postcss\.config\..*|drizzle\.config\..*|wrangler.*\.jsonc?)$/.test(name)) cpSync(join(root, name), join(target, name));
}
symlinkSync(join(root, 'node_modules'), join(target, 'node_modules'), 'junction');
const env = buildSanitizedLocalTestEnv({
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:3035/local-db', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-audit-public',
  SUPABASE_SERVICE_ROLE_KEY: 'synthetic-audit-service', RAZORPAY_KEY_ID: 'rzp_test_isolated_audit', RAZORPAY_KEY_SECRET: 'synthetic-audit-only',
  CUSTOMER_AUTH_SECRET: 'synthetic-audit-only-no-production', LOCAL_TEST_OTP_CODE: '123456',
  FANZZY_DATA_MODE: 'test-fixtures', NEXT_PUBLIC_FANZZY_DATA_MODE: 'test-fixtures', FANZZY_PO_DB_TEST: '0',
});
env.NODE_OPTIONS = `--require "${join(root, 'scripts/live-readonly-network.cjs').replaceAll('\\', '/')}"`;
const log = createWriteStream(join(base, 'complete-npm-test.log'));
const npm = join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
if (!existsSync(npm)) throw Error('npm CLI missing');
writeFileSync(join(base, 'build-test-directory.json'), JSON.stringify({ target, originalDocsPreserved: true }, null, 2));
console.log(`Running npm test in isolated source copy: ${target}`);
const child = spawn(process.execPath, [npm, 'test'], { cwd: target, env, windowsHide: true });
child.stdout.pipe(log); child.stderr.pipe(log);
child.once('error', error => { console.error(error.message); process.exitCode = 1; });
child.once('exit', code => { log.end(); console.log(`Isolated npm test exited ${code}; log: work/application-audit/complete-npm-test.log`); process.exitCode = code ?? 1; });
