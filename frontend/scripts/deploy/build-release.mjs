#!/usr/bin/env node
// Build the production shell and every configured remote into one static site.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const fail = (message) => { console.error(message); process.exit(1); };

const outputIndex = process.argv.indexOf('--output');
if (outputIndex < 0 || !process.argv[outputIndex + 1]) fail('Usage: build-release.mjs --output <new directory>');
const target = resolve(process.argv[outputIndex + 1]);

if (existsSync(target)) fail('Output already exists; choose a new release directory.');

// Public, referrer-restricted Maps JavaScript key for Google address autocomplete.
// Optional: without it the address form keeps typed addresses only.
const mapsKey = (process.env.NIGSON_GOOGLE_MAPS_BROWSER_KEY ?? '').trim();
if (mapsKey && !/^[A-Za-z0-9_-]{20,100}$/.test(mapsKey)) fail('NIGSON_GOOGLE_MAPS_BROWSER_KEY is not a valid Google API key.');
const gtmId = (process.env.NIGSON_GTM_CONTAINER_ID ?? '').trim();
if (gtmId && !/^GTM-[A-Z0-9]{4,12}$/.test(gtmId)) fail('NIGSON_GTM_CONTAINER_ID must look like GTM-XXXXXXX.');

// CloudFront serves assets/*.webp in place of PNG/JPEG to browsers that accept WebP, so every
// page image needs its sibling (generate with: python3 scripts/assets/webp.py).
const missingWebp = [];
const findMissingWebp = (directory) => {
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) findMissingWebp(path);
    else if (/\.(png|jpe?g)$/i.test(entry) && !existsSync(path.replace(/\.(png|jpe?g)$/i, '.webp'))) missingWebp.push(relative(root, path));
  }
};
findMissingWebp(join(root, 'projects/shell/public/assets'));
if (missingWebp.length) fail(`Missing WebP siblings (run python3 scripts/assets/webp.py): ${missingWebp.join(', ')}`);

const manifest = JSON.parse(readFileSync(join(root, 'projects/shell/public/federation.manifest.json'), 'utf8'));
const projects = JSON.parse(readFileSync(join(root, 'angular.json'), 'utf8')).projects;
const remotes = Object.keys(manifest).sort();
if (!remotes.length || remotes.some((name) => !(name in projects) || name.includes('/') || name === 'shell')) {
  fail('Federation manifest contains unknown remote projects.');
}

mkdirSync(dirname(target), { recursive: true });
const staging = mkdtempSync(join(dirname(target), 'nigson-frontend-'));
try {
  const site = join(staging, 'site');
  for (const name of ['shell', ...remotes]) {
    const output = join(staging, 'builds', name);
    const base = name === 'shell' ? '/' : `/remotes/${name}/`;
    execFileSync('node', ['node_modules/@angular/cli/bin/ng.js', 'build', name, '--configuration', 'production',
      '--base-href', base, '--output-path', relative(root, output)], { cwd: root, stdio: 'inherit' });
    const browser = join(output, 'browser');
    if (!existsSync(join(browser, 'remoteEntry.json'))) fail(`Missing federation output for ${name}`);
    cpSync(browser, name === 'shell' ? site : join(site, 'remotes', name), { recursive: true });
  }
  writeFileSync(join(site, 'federation.manifest.json'),
    JSON.stringify(Object.fromEntries(remotes.map((name) => [name, `/remotes/${name}/remoteEntry.json`])), null, 2) + '\n');

  const index = join(site, 'index.html');
  // The production HTML optimiser may drop quotes or an empty value, so accept every form.
  let html = readFileSync(index, 'utf8');
  const setMeta = (name, value) => {
    const tag = new RegExp(`<meta\\s+name="?${name}"?\\s+content(?:=(?:"[^"]*"|[^\\s>]*))?\\s*\\/?>`, 'g');
    if ((html.match(tag) ?? []).length !== 1) fail(`Shell index must contain exactly one ${name} meta tag.`);
    html = html.replace(tag, `<meta name="${name}" content="${value}" />`);
  };
  setMeta('google-maps-browser-key', mapsKey);
  setMeta('gtm-container-id', gtmId);
  // The inline globals exist for federated dev serving; release bundles are optimised, so mark them production.
  html = html.replace(/ngDevMode\s*=\s*(?:true|!0)/g, 'ngDevMode=false');
  if (/ngDevMode\s*=\s*(?:true|!0)/.test(html)) fail('Shell index still enables Angular dev mode.');
  writeFileSync(index, html);
  console.log(mapsKey ? 'Address autocomplete enabled.' : 'NIGSON_GOOGLE_MAPS_BROWSER_KEY not set; address autocomplete disabled.');
  console.log(gtmId ? 'Google Tag Manager enabled.' : 'NIGSON_GTM_CONTAINER_ID not set; tag manager and consent banner disabled.');

  // Local account fixtures are never deployment assets.
  const removeFixtures = (directory) => {
    for (const entry of readdirSync(directory)) {
      const path = join(directory, entry);
      if (statSync(path).isDirectory()) removeFixtures(path);
      else if (entry === 'local-distributor-fixtures.json') unlinkSync(path);
    }
  };
  removeFixtures(site);
  renameSync(site, target);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
console.log(`Built production shell and ${remotes.length} remotes: ${target}`);
