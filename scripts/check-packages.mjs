#!/usr/bin/env node
// Checks the publishable packages the way npm consumers get them:
//   1. builds them (npm run build:packages),
//   2. packs each with `npm pack` (runs the prepack / postpack manifest scripts) into a temp folder,
//   3. lints each tarball with publint (--strict) and @arethetypeswrong/cli (ESM-only profile),
//   4. imports the built output in plain Node and renders with react-dom/server (scripts/smoke-dist.mjs).
// Exits non-zero on the first category of failure.
import { execSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGES = ['@rsc-gl/gpu', '@rsc-gl/core', '@rsc-gl/react', '@rsc-gl/3d'];
const bin = (name) => JSON.stringify(join(root, 'node_modules', '.bin', name));
const run = (cmd, cwd = root) => execSync(cmd, { cwd, stdio: 'inherit' });

const out = mkdtempSync(join(tmpdir(), 'rsc-gl-pack-'));
let failed = 0;
try {
  run('npm run build:packages');
  for (const name of PACKAGES) run(`npm pack -w ${name} --pack-destination ${JSON.stringify(out)} --silent`);
  for (const tgz of readdirSync(out).filter((f) => f.endsWith('.tgz'))) {
    const file = JSON.stringify(join(out, tgz));
    console.log(`\n--- ${tgz}`);
    try {
      run(`${bin('publint')} run ${file} --strict`);
      run(`${bin('attw')} ${file} --profile esm-only --format table-flipped`);
    } catch {
      failed++;
    }
  }
  try {
    run('node scripts/smoke-dist.mjs');
  } catch {
    failed++;
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}
if (failed) {
  console.error(`\ncheck:packages: ${failed} failure(s)`);
  process.exit(1);
}
console.log('\ncheck:packages: all packages pass publint, attw and the dist smoke test');
