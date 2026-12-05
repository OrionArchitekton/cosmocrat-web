import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const ROOT = join(import.meta.dirname, '..');

function collectCodeFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectCodeFiles(full, out);
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

test('vercel-env-allowed-keys.json strictly bounds all runtime and build env variables', () => {
  const allowlist = JSON.parse(readFileSync(join(ROOT, 'vercel-env-allowed-keys.json'), 'utf8'));
  assert.equal(allowlist.schema_version, 1);
  assert.equal(allowlist.project, 'cosmocrat-web');
  assert.equal(allowlist.doppler_project, 'cosmocrat-web');

  const groups = [
    allowlist.required_production,
    allowlist.optional_runtime,
    allowlist.allowed_platform_or_build,
  ];
  const allAllowed = groups.flat();
  assert.equal(allAllowed.length, new Set(allAllowed).size, 'Allowed env keys must be unique');
  assert.ok(allowlist.required_production.includes('IP_HASH_SALT'));
  assert.ok(allowlist.required_production.includes('SITE_ENV'));

  const forbiddenPrefixes = [
    'BINANCEUS_',
    'AWS_',
    'PG_',
    'NEO4J_',
    'VAULT_',
    'STRIPE_',
    'COSMOCRAT_GOVERNOR_',
    'NICHE_YT_',
    'OA_YT_',
    'SLACK_BOT_',
    'TS_AUTHKEY',
    'OFFSITE_',
  ];
  for (const key of allAllowed) {
    for (const prefix of forbiddenPrefixes) {
      assert.equal(
        key.startsWith(prefix),
        false,
        `Forbidden estate secret prefix ${prefix} in allowlist key ${key}`
      );
    }
  }

  const allowedSet = new Set(allAllowed);
  const codeFiles = [...collectCodeFiles(join(ROOT, 'src')), join(ROOT, 'next.config.js')];
  const discoveredEnvKeys = new Set();

  for (const file of codeFiles) {
    const content = readFileSync(file, 'utf8');
    assert.equal(
      content.includes('change-me'),
      false,
      `Hardcoded 'change-me' placeholder found in ${file}`
    );
    for (const match of content.matchAll(/process\.env\.([A-Z0-9_]+)/g)) {
      discoveredEnvKeys.add(match[1]);
    }
    for (const match of content.matchAll(/process\.env\[(['"])([A-Z0-9_]+)\1\]/g)) {
      discoveredEnvKeys.add(match[2]);
    }
    for (const match of content.matchAll(/process\.env\[([^'"\]]+)\]/g)) {
      assert.fail(`Dynamic process.env[${match[1]}] access in ${file} bypasses static allowlist checks`);
    }
    for (const match of content.matchAll(/\{([^}]+)\}\s*=\s*process\.env\b/g)) {
      for (const part of match[1].split(',')) {
        const key = part.trim().split(':')[0].trim();
        if (key) {
          assert.match(key, /^[A-Z0-9_]+$/, `Unsupported destructured process.env key '${key}' in ${file}`);
          discoveredEnvKeys.add(key);
        }
      }
    }
  }

  for (const key of discoveredEnvKeys) {
    assert.ok(
      allowedSet.has(key),
      `Unregistered process.env.${key} must be added to vercel-env-allowed-keys.json`
    );
  }

  const legacyExampleKeys = new Set(['SITE_STAGE', 'DOCS_URL']);
  for (const key of [...allowlist.required_production, ...allowlist.optional_runtime]) {
    if (!legacyExampleKeys.has(key)) {
      assert.ok(
        discoveredEnvKeys.has(key),
        `Allowlisted key ${key} is no longer referenced in src/ or next.config.js`
      );
    }
  }

  const envExample = readFileSync(join(ROOT, '.env.example'), 'utf8');
  assert.equal(envExample.includes('change-me'), false, '.env.example must not hardcode change-me');
  for (const line of envExample.split(/\r?\n/)) {
    const m = line.match(/^([A-Z][A-Z0-9_]*)=/);
    if (m) {
      assert.ok(allowedSet.has(m[1]), `.env.example key ${m[1]} missing from allowlist`);
    }
  }

  const dopplerYaml = readFileSync(join(ROOT, 'doppler.yaml'), 'utf8');
  const projectLines = dopplerYaml
    .split(/\r?\n/)
    .map((line) => line.match(/^\s*project:\s*(\S+)\s*$/))
    .filter(Boolean)
    .map((m) => m[1]);
  assert.ok(projectLines.length >= 1, 'doppler.yaml must declare project: cosmocrat-web');
  for (const project of projectLines) {
    assert.equal(project, 'cosmocrat-web', `Unexpected Doppler project '${project}' in doppler.yaml`);
  }
});
