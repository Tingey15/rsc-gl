#!/usr/bin/env node
// Adds file extensions to the relative imports tsc emits into packages/*/dist.
//
// The sources use extensionless specifiers (`./chart/chart`), which bundlers resolve but Node's ESM
// loader does not. This rewrites `./chart/chart` to `./chart/chart.js` (or `./dir/index.js`) in every
// emitted .js and .d.ts file so the published packages import in plain Node and type-check under
// `moduleResolution: node16`. Idempotent: specifiers that already resolve are left alone.
//
// Usage: node scripts/fix-dist-imports.mjs [packageDir ...]   (default: every packages/*/ with a dist)
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const pkgDirs = args.length
  ? args.map((a) => resolve(a))
  : readdirSync(join(root, 'packages')).map((d) => join(root, 'packages', d));

/** `from '…'`, `import '…'`, `import('…')` and `export … from '…'` with a relative specifier. */
const SPEC = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]*)\2/g;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.js') || name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

function fixSpecifier(fromFile, spec) {
  if (/\.(m?js|cjs|json|css)$/.test(spec)) return spec;
  const base = resolve(dirname(fromFile), spec);
  if (existsSync(`${base}.js`) || existsSync(`${base}.d.ts`)) return `${spec}.js`;
  if (existsSync(join(base, 'index.js')) || existsSync(join(base, 'index.d.ts'))) return `${spec.replace(/\/$/, '')}/index.js`;
  return spec;
}

let files = 0;
let rewrites = 0;
for (const pkg of pkgDirs) {
  const dist = join(pkg, 'dist');
  if (!existsSync(dist)) continue;
  for (const file of walk(dist)) {
    const src = readFileSync(file, 'utf8');
    let n = 0;
    const out = src.replace(SPEC, (m, lead, q, spec) => {
      const fixed = fixSpecifier(file, spec);
      if (fixed === spec) return m;
      n++;
      return `${lead}${q}${fixed}${q}`;
    });
    if (n) {
      writeFileSync(file, out);
      files++;
      rewrites += n;
    }
  }
}
console.error(`fix-dist-imports: ${rewrites} specifier(s) in ${files} file(s)`);
