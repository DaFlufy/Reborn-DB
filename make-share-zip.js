#!/usr/bin/env node
// Makes share/Reborn-DB-<date>.zip: everything a friend needs to run Reborn DB, without your personal files.
// Left out: .claude (your editor settings), .cache, old data bundles no longer in use, earlier share zips.
// Your collection, teams and tier lists live in your browser, so they're never in the zip.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = __dirname;
const DATA = path.join(ROOT, 'public', 'data');
const OUT_DIR = path.join(ROOT, 'share');

// Data files the site actually uses (current bundles, daily stats, indexes); older hashed bundles are skipped.
const current = JSON.parse(fs.readFileSync(path.join(DATA, 'current.json'), 'utf8'));
const keepData = new Set(['current.json', ...Object.values(current.files), ...Object.values(current.stats?.files || {})]);
for (const f of ['wiki-move-speeds.json', 'unit-history.json']) if (fs.existsSync(path.join(DATA, f))) keepData.add(f);

const files = ['START HERE.txt', 'README.md', 'Start Reborn DB.bat', 'serve.js', 'sync.js', 'wiki-speeds.js', 'make-share-zip.js', 'Make share zip.bat'];
(function walk(rel) {
  for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
    const r = path.posix.join(rel, e.name);
    if (e.isDirectory()) walk(r);
    else if (rel !== 'public/data' || keepData.has(e.name)) files.push(r);
  }
})('public');

for (const f of files) if (!fs.existsSync(path.join(ROOT, f))) throw new Error(`Missing ${f}`);
fs.mkdirSync(OUT_DIR, { recursive: true });
const zip = path.join(OUT_DIR, `Reborn-DB-${new Date().toISOString().slice(0, 10)}.zip`);
if (fs.existsSync(zip)) fs.unlinkSync(zip);

// Windows 10+ ships bsdtar, which writes zip files (-a picks the format from the .zip name).
const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
const list = path.join(OUT_DIR, '.files.txt');
fs.writeFileSync(list, files.join('\n'));
try { execFileSync(tar, ['-a', '-c', '-f', zip, '-C', ROOT, '-T', list], { stdio: 'inherit' }); }
finally { fs.unlinkSync(list); }

const mb = (fs.statSync(zip).size / 1e6).toFixed(1);
console.log(`Made ${path.relative(ROOT, zip)} (${files.length} files, ${mb} MB).`);
console.log('Send it to your friend; they unzip it and double-click "Start Reborn DB.bat" (see START HERE.txt).');
