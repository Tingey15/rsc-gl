#!/usr/bin/env node
// Prepares a workspace package for `npm pack` / `npm publish`, then undoes it.
//
//   node ../../scripts/pack-manifest.mjs prepack    (run from the package directory)
//   node ../../scripts/pack-manifest.mjs postpack
//   node ../../scripts/pack-manifest.mjs clean       (deletes dist/ and the build info so stale files never ship)
//
// prepack: saves package.json, strips the workspace-only "@rsc-gl/source" export condition (it points at
// src/, which is not published) and copies the repository LICENSE into the package.
// postpack: restores package.json and removes the copied LICENSE.
import { copyFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE_CONDITION = '@rsc-gl/source';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkgDir = process.cwd();
const manifest = join(pkgDir, 'package.json');
const backup = join(pkgDir, 'package.json.prepack');
const license = join(pkgDir, 'LICENSE');
const licenseMarker = join(pkgDir, '.license-copied');

/** Removes the source condition from an exports map (any depth), keeping key order. */
function stripSource(value) {
  if (Array.isArray(value)) return value.map(stripSource);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) if (k !== SOURCE_CONDITION) out[k] = stripSource(v);
    return out;
  }
  return value;
}

function prepack() {
  if (existsSync(backup)) throw new Error(`${backup} exists: a previous pack did not finish; restore it first`);
  const text = readFileSync(manifest, 'utf8');
  writeFileSync(backup, text);
  const pkg = JSON.parse(text);
  if (pkg.exports) pkg.exports = stripSource(pkg.exports);
  writeFileSync(manifest, `${JSON.stringify(pkg, null, 2)}\n`);
  if (!existsSync(license)) {
    copyFileSync(join(root, 'LICENSE'), license);
    writeFileSync(licenseMarker, '');
  }
}

function postpack() {
  if (existsSync(backup)) renameSync(backup, manifest);
  if (existsSync(licenseMarker)) {
    rmSync(license, { force: true });
    rmSync(licenseMarker, { force: true });
  }
}

function clean() {
  rmSync(join(pkgDir, 'dist'), { recursive: true, force: true });
  rmSync(join(pkgDir, 'tsconfig.tsbuildinfo'), { force: true });
}

const cmd = process.argv[2];
if (cmd === 'prepack') prepack();
else if (cmd === 'clean') clean();
else if (cmd === 'postpack') postpack();
else if (cmd) {
  console.error('usage: pack-manifest.mjs prepack|postpack|clean');
  process.exit(1);
}
