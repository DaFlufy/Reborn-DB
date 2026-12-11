#!/usr/bin/env node
// Downloads Brave Frontier: Reborn data bundles, daily stats and art packs into ./public
// so the site can be served (and the art self-hosted) as the data rules require.
//   node sync.js            -> data + stats + thumbnails, item and sphere icons
//   node sync.js --sprites  -> also the ~185 MB unit sprite sheets
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const DATA = 'https://data.rebornbf.com';
const PACKS = 'https://packs.rebornbf.com';
const OUT = path.join(__dirname, 'public');
const DATA_DIR = path.join(OUT, 'data');
const ART_DIR = path.join(OUT, 'art');
const CACHE = path.join(__dirname, '.cache');
const withSprites = process.argv.includes('--sprites');

for (const d of [DATA_DIR, ART_DIR, CACHE]) fs.mkdirSync(d, { recursive: true });

async function get(url, as = 'json') {
  const res = await fetch(url, { headers: { 'User-Agent': 'reborn-db-community-tool' } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return as === 'json' ? res.json() : Buffer.from(await res.arrayBuffer());
}
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const writeJson = (file, obj) => fs.writeFileSync(path.join(DATA_DIR, file), JSON.stringify(obj));

async function syncBundles() {
  const manifest = await get(`${DATA}/v1/manifest.json`);
  const current = { contentVersion: manifest.contentVersion, generatedAt: manifest.generatedAt, files: {} };
  for (const f of manifest.files) {
    const name = path.basename(f.path); // hashed, immutable name
    const dest = path.join(DATA_DIR, name);
    if (!fs.existsSync(dest)) {
      process.stdout.write(`  fetching ${name} (${(f.bytes / 1e6).toFixed(1)} MB)... `);
      const buf = await get(DATA + f.path, 'buf');
      if (sha256(buf) !== f.sha256) throw new Error(`sha256 mismatch for ${name}`);
      fs.writeFileSync(dest, buf);
      console.log('ok');
    } else console.log(`  ${name} up to date`);
    current.files[f.kind] = name;
  }
  // Slim mission index (the full missions bundle is ~9 MB; the site only needs names for "where to get").
  const missions = JSON.parse(fs.readFileSync(path.join(DATA_DIR, current.files.missions), 'utf8'));
  const by = (arr) => Object.fromEntries(arr.map((x) => [x.archiveId, x]));
  const lands = by(missions.lands), areas = by(missions.areas), dungeons = by(missions.dungeons);
  const index = {};
  for (const m of missions.missions) {
    const dg = dungeons[m.dungeon], ar = dg && areas[dg.area], ld = ar && lands[ar.land];
    index[m.archiveId] = { name: m.name, dungeon: dg?.name, area: ar?.name, areaType: ar?.type, land: ld?.name, energy: m.energy, battles: m.battles };
  }
  writeJson('missions-index.json', index);
  current.files.missionsIndex = 'missions-index.json';
  return current;
}

// Reborn's data has no release dates, so remember the day each unit first showed up in a sync.
// The first time, older units-*.json bundles still in public/data are used to date units already known.
function updateUnitHistory(current) {
  const file = path.join(DATA_DIR, 'unit-history.json');
  const hist = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { firstSeen: {} };
  const day = (ms) => new Date(ms).toISOString().slice(0, 16); // date and time (UTC), so same-day updates still sort apart
  if (!fs.existsSync(file)) {
    const bundles = fs.readdirSync(DATA_DIR).filter((f) => /^units.[0-9a-f]+.json$/.test(f))
      .map((f) => ({ f, t: fs.statSync(path.join(DATA_DIR, f)).mtimeMs })).sort((a, b) => a.t - b.t);
    for (const { f, t } of bundles) {
      for (const u of JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8')).units) hist.firstSeen[u.id] ||= day(t);
    }
    hist.note = 'Units dated on the first sync were already in the game then; only later dates are real "added" dates.';
    hist.started = Object.values(hist.firstSeen).sort()[0] || day(Date.now());
  }
  const units = JSON.parse(fs.readFileSync(path.join(DATA_DIR, current.files.units), 'utf8')).units;
  let added = 0;
  for (const u of units) if (!hist.firstSeen[u.id]) { hist.firstSeen[u.id] = day(Date.now()); added++; }
  fs.writeFileSync(file, JSON.stringify(hist));
  current.files.unitHistory = 'unit-history.json';
  console.log(`  unit history: ${Object.keys(hist.firstSeen).length} units${added ? `, ${added} new today` : ''}`);
}

async function syncStats(current) {
  const latest = await get(`${DATA}/v1/stats/latest.json`);
  const day = latest.days[0];
  current.stats = { date: day.date, files: {} };
  for (const f of day.files) {
    const name = path.basename(f.path);
    const dest = path.join(DATA_DIR, name);
    if (!fs.existsSync(dest)) fs.writeFileSync(dest, await get(DATA + f.path, 'buf'));
    current.stats.files[f.name] = name;
  }
  console.log(`  stats for ${day.date}: ${day.files.length} files`);
}

async function syncArt() {
  const manifest = await get(`${PACKS}/packs/manifest.json`);
  const stampFile = path.join(ART_DIR, '.packs.json');
  const stamp = fs.existsSync(stampFile) ? JSON.parse(fs.readFileSync(stampFile, 'utf8')) : {};
  for (const pack of manifest.packs) {
    if (pack.id === 'unit-sprites' && !withSprites) { console.log('  skipping unit-sprites (use --sprites)'); continue; }
    for (const part of pack.parts) {
      const zipName = path.basename(part.path);
      if (stamp[zipName]) { console.log(`  ${zipName} up to date`); continue; }
      const zipPath = path.join(CACHE, zipName);
      if (!fs.existsSync(zipPath)) {
        process.stdout.write(`  downloading ${zipName} (${(part.bytes / 1e6).toFixed(1)} MB)... `);
        const buf = await get(PACKS + part.path, 'buf');
        if (sha256(buf) !== part.sha256) throw new Error(`sha256 mismatch for ${zipName}`);
        fs.writeFileSync(zipPath, buf);
        console.log('ok');
      }
      const dest = path.join(ART_DIR, pack.id);
      fs.mkdirSync(dest, { recursive: true });
      // bsdtar handles zip on Windows 10+ and macOS; on Windows use the system copy, not Git Bash's GNU tar.
      // Linux (the GitHub daily update) has GNU tar, which can't read zip, so use unzip there.
      if (process.platform === 'linux') execFileSync('unzip', ['-o', '-q', zipPath, '-d', dest], { stdio: 'inherit' });
      else {
        const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
        execFileSync(tar, ['-xf', zipPath, '-C', dest], { stdio: 'inherit' });
      }
      stamp[zipName] = true;
      fs.writeFileSync(stampFile, JSON.stringify(stamp));
      fs.unlinkSync(zipPath);
    }
  }
}

(async () => {
  console.log('Data bundles:');
  const current = await syncBundles();
  updateUnitHistory(current);
  console.log('Daily stats:');
  await syncStats(current);
  writeJson('current.json', current);
  console.log('Art packs:');
  await syncArt();
  // Move speeds aren't in Reborn's data; take them from the Brave Frontier wiki about once a week.
  console.log('Wiki move speeds:');
  const speeds = require('./wiki-speeds.js');
  const age = fs.existsSync(speeds.OUT) ? Date.now() - fs.statSync(speeds.OUT).mtimeMs : Infinity;
  if (age < 7 * 864e5 && !process.argv.includes('--speeds')) console.log('  up to date (refreshed weekly, or run with --speeds)');
  else await speeds.main().catch((e) => console.log('  skipped: ' + e.message));
  console.log('Done. Run "node serve.js" and open http://localhost:5173');
})().catch((e) => { console.error(e); process.exit(1); });
