import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const repoRequire = createRequire(new URL('../package.json', import.meta.url));
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const outDir = mkdtempSync(join(tmpdir(), 'cosmocrat-sec-unit-'));

for (const name of ['requestMeta', 'waitlist']) {
  const source = readFileSync(join(repoRoot, `src/lib/${name}.ts`), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const text = compiled.outputText.replace(
    /require\(["']zod["']\)/g,
    `require(${JSON.stringify(repoRequire.resolve('zod'))})`
  );
  writeFileSync(join(outDir, `${name}.cjs`), text, 'utf8');
}

const requestMeta = require(join(outDir, 'requestMeta.cjs'));
const waitlist = require(join(outDir, 'waitlist.cjs'));

test.after(() => {
  rmSync(outDir, { recursive: true, force: true });
});

function withEnv(overrides, fn) {
  const keys = ['IP_HASH_SALT', 'SITE_ENV', 'VERCEL_ENV', 'NODE_ENV'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) {
    if (overrides[k] === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = overrides[k];
    }
  }
  try {
    return fn();
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = saved[k];
      }
    }
  }
}

test('hashIp fails closed in production when IP_HASH_SALT is missing, short, or placeholder', () => {
  for (const envCase of [
    { SITE_ENV: 'production', VERCEL_ENV: 'production', IP_HASH_SALT: undefined },
    { SITE_ENV: 'production', VERCEL_ENV: 'production', IP_HASH_SALT: '   ' },
    { SITE_ENV: 'production', VERCEL_ENV: 'production', IP_HASH_SALT: 'short-salt-123' },
    { SITE_ENV: 'production', VERCEL_ENV: 'production', IP_HASH_SALT: 'change-me' },
    { SITE_ENV: 'staging', VERCEL_ENV: 'production', IP_HASH_SALT: undefined },
    { SITE_ENV: 'development', VERCEL_ENV: 'development', IP_HASH_SALT: 'change-me' },
    { SITE_ENV: 'staging', VERCEL_ENV: 'preview', IP_HASH_SALT: 'CHANGE-ME' },
  ]) {
    withEnv(envCase, () => {
      assert.throws(() => requestMeta.assertIpHashConfig());
      assert.throws(() => requestMeta.hashIp('192.0.2.1'));
    });
  }
});

test('hashIp uses explicit salt cleanly and uses ephemeral salt (never change-me) in dev', () => {
  withEnv({ SITE_ENV: 'production', VERCEL_ENV: 'production', IP_HASH_SALT: 'prod-salt-value-123' }, () => {
    assert.equal(
      requestMeta.hashIp('192.0.2.1'),
      createHash('sha256').update('192.0.2.1|prod-salt-value-123').digest('hex')
    );
    assert.equal(requestMeta.hashIp(undefined), undefined);
  });

  withEnv({ SITE_ENV: 'development', VERCEL_ENV: 'development', NODE_ENV: 'development', IP_HASH_SALT: undefined }, () => {
    const devHash = requestMeta.hashIp('192.0.2.1');
    assert.match(devHash, /^[a-f0-9]{64}$/);
    const insecureHash = createHash('sha256').update('192.0.2.1|change-me').digest('hex');
    assert.notEqual(devHash, insecureHash);
  });
});

test('WaitlistSignupSchema rejects whitespace-only required fields and trims valid fields', () => {
  for (const bad of [
    { email: 'user@example.com', company: '   ', role: 'CTO' },
    { email: 'user@example.com', company: 'Acme', role: '\t\n ' },
    { email: '   ', company: 'Acme', role: 'CTO' },
  ]) {
    const parsed = waitlist.WaitlistSignupSchema.safeParse(bad);
    assert.equal(parsed.success, false);
  }

  const good = waitlist.WaitlistSignupSchema.safeParse({
    email: '  User@Example.com  ',
    company: '  Acme Corp  ',
    role: '  VP Engineering  ',
  });
  assert.equal(good.success, true);
  assert.equal(good.data.email, 'User@Example.com');
  assert.equal(good.data.company, 'Acme Corp');
  assert.equal(good.data.role, 'VP Engineering');
});
