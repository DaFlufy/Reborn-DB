#!/usr/bin/env node
// Builds public/data/wiki-move-speeds.json: each unit form's move speed type from the Brave Frontier wiki
// (bravefrontierglobal.fandom.com). Reborn's own data has no move speeds, so this fills the gap.
//   node wiki-speeds.js          -> refresh from the wiki (falls back to ../teambuilfrt/raw.json if offline)
//   node wiki-speeds.js --local  -> only use ../teambuilfrt/raw.json
// Speed types run 1 (slowest) to 5 (fastest). Keyed by the game's unit archive id, which Reborn's forms share.
const fs = require('fs');
const path = require('path');

const API = 'https://bravefrontierglobal.fandom.com/api.php';
const OUT = path.join(__dirname, 'public', 'data', 'wiki-move-speeds.json');
const LOCAL = path.join(__dirname, '..', 'teambuilfrt', 'raw.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const field = (text, key) => {
  const m = text.match(new RegExp(`\\|\\s*${key}\\s*=([^\\n|]*)`));
  return m ? m[1].trim() : null;
};
const speed = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null; };

// Pull the fields we need out of each unit page's wikitext
function extract(pages) {
  const forms = {};
  for (const [title, text] of Object.entries(pages)) {
    const id = field(text, 'id');
    const a = speed(field(text, 'speedtype_attack')), s = speed(field(text, 'speedtype_skill'));
    if (!id || !/^\d+$/.test(id) || (!a && !s)) continue;
    forms[id] = { a: a || s, s: s || a, name: title };
  }
  return forms;
}

async function fromWiki() {
  const pages = {};
  let cont = {}, batch = 0;
  for (;;) {
    const params = new URLSearchParams({
      action: 'query', format: 'json', generator: 'categorymembers', gcmtitle: 'Category:Unit', gcmlimit: '50', gcmnamespace: '0',
      prop: 'revisions', rvprop: 'content', rvslots: 'main', ...cont,
    });
    let json;
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(`${API}?${params}`, { headers: { 'User-Agent': 'reborn-db-community-tool' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        json = await res.json();
        break;
      } catch (e) {
        if (attempt >= 4) throw e;
        await sleep(2000 * (attempt + 1));
      }
    }
    for (const p of Object.values(json.query?.pages ?? {})) {
      const text = p.revisions?.[0]?.slots?.main?.['*'];
      if (text != null) pages[p.title] = text;
    }
    process.stdout.write(`\r  wiki batch ${++batch}, ${Object.keys(pages).length} unit pages`);
    if (!json.continue) break;
    cont = json.continue;
    await sleep(300); // be gentle with the wiki
  }
  process.stdout.write('\n');
  return pages;
}

async function main() {
  let pages, source;
  if (!process.argv.includes('--local')) {
    try { pages = await fromWiki(); source = 'wiki'; } catch (e) { console.log(`\n  couldn't reach the wiki (${e.message}), trying the local copy`); }
  }
  if (!pages && fs.existsSync(LOCAL)) { pages = JSON.parse(fs.readFileSync(LOCAL, 'utf8')); source = 'teambuilfrt/raw.json'; }
  if (!pages) throw new Error('No wiki data available (offline and no ../teambuilfrt/raw.json)');
  const forms = extract(pages);
  if (Object.keys(forms).length < 100) throw new Error(`Only ${Object.keys(forms).length} units had move speeds; keeping the old file`);
  const out = { source, from: 'https://bravefrontierglobal.fandom.com', fetchedAt: new Date().toISOString(), forms: Object.fromEntries(Object.entries(forms).map(([id, x]) => [id, [x.a, x.s]])) };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log(`  move speeds for ${Object.keys(forms).length} units (from ${source}) -> public/data/wiki-move-speeds.json`);
}

if (require.main === module) main().catch((e) => { console.error('  ' + e.message); process.exit(1); });
module.exports = { main, OUT };
