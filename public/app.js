'use strict';
// Reborn DB — a DokkanDB-style browser for the Brave Frontier: Reborn open data.
// All data is read from ./data (filled by `node sync.js`); art is served from ./art.

const $app = document.getElementById('app');
const ELEMENTS = ['fire', 'water', 'earth', 'thunder', 'light', 'dark'];
const RARITIES = [1, 2, 3, 4, 5, 6, 7, 'omni'];
const TARGETS = { party: 'all allies', self: 'self', enemies: 'all foes', enemy: 'one foe', ally: 'one ally', single: 'one ally' };
const BURST_LABEL = { bb: 'BB', sbb: 'SBB', ubb: 'UBB' };
const SOURCE_LABEL = {
  summon: 'Summon', evolution: 'Evolution', capture: 'Capture', 'level-up': 'Level-up reward', 'merit-exchange': 'Merit shop',
  'first-clear': 'First clear', 'hunter-rank': 'Hunter rank', drop: 'Drop', craft: 'Craft',
  'guild-exchange': 'Guild exchange', seasonal: 'Seasonal event',
};
// Sources Reborn's data doesn't list, added by hand. 'seasonal' is shown but doesn't count as obtainable.
const MANUAL_SOURCES = {
  'blaze-4': [{ kind: 'guild-exchange', cost: 6000 }],
  'sae-4': [{ kind: 'guild-exchange', cost: 6000 }],
  'dranoel-4': [{ kind: 'guild-exchange', cost: 6000 }],
  'cerise-4': [{ kind: 'guild-exchange', cost: 6000 }],
  'pumburkiny-2': [{ kind: 'seasonal' }],
};

const DB = {};        // raw bundles + indexes
const ui = {          // list state, kept while navigating
  q: '', elements: new Set(), rarities: new Set(), effect: '', sort: 'tier', desc: true, ubb: false,
  viewAt: '', viewLower: false, cmpWith: '', imps: true, // imps: add each form's imp caps to HP/ATK/DEF/REC // '' = each unit's highest form, otherwise show every unit at that rarity
};

// ---------- collection (saved in this browser's localStorage) ----------
const COLLECTION_KEY = 'rebornDb.collection.v1';
const Collection = {
  owned: new Set(),
  load() {
    try { this.owned = new Set(JSON.parse(localStorage.getItem(COLLECTION_KEY) || '{}').owned || []); } catch { this.owned = new Set(); }
  },
  save() {
    localStorage.setItem(COLLECTION_KEY, JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), owned: [...this.owned] }));
  },
  has(formId) { return this.owned.has(formId); },
  set(formId, on) { on ? this.owned.add(formId) : this.owned.delete(formId); this.save(); },
  toggle(formId) { this.set(formId, !this.has(formId)); return this.has(formId); },
};
const CVIEW_KEY = 'rebornDb.collectionView.v1'; // remembers the fodder / unobtainable toggles
const cstate = { q: '', elements: new Set(), rarities: new Set(), show: 'all', unobtainable: false, fodder: 'hide', sort: 'element' };
try { Object.assign(cstate, JSON.parse(localStorage.getItem(CVIEW_KEY) || '{}')); } catch {}
// fodder: 'hide' (default), 'show' (include it) or 'only' (just fodder). Older saves stored true/false.
cstate.fodder = cstate.fodder === true ? 'show' : ['show', 'only'].includes(cstate.fodder) ? cstate.fodder : 'hide';
const saveCview = () => { try { localStorage.setItem(CVIEW_KEY, JSON.stringify({ unobtainable: cstate.unobtainable, fodder: cstate.fodder, sort: cstate.sort })); } catch {} };
// Forms the collection counts. Fodder (units Reborn marks as stackable: nymphs, spirits, idols, imps, sprites...)
// is left out unless "Show fodder" is on. Forms with no known source are left out unless that toggle is on or you own them.
const collectible = (f) => {
  const fodder = !!DB.formById[f.id].unit.stackable;
  if ((cstate.fodder === 'hide' && fodder) || (cstate.fodder === 'only' && !fodder)) return false;
  return cstate.unobtainable || DB.obtainable.has(f.id) || Collection.has(f.id);
};
// When a unit first appeared in a sync (Reborn has no release dates), and whether that counts as "new"
const firstSeen = (u) => DB.unitHistory?.firstSeen?.[u.id] || '';
const baseArchive = (u) => Math.max(0, ...u.forms.map((f) => Number(f.archiveId) || 0));
const isNewUnit = (u) => { const t = firstSeen(u); return !!t && t > (DB.unitHistory.started || '') && Date.now() - Date.parse(t + 'Z') < 45 * 864e5; };
const COLL_SORTS = {
  element: ['Element, then name', (a, b) => ELEMENTS.indexOf(a.element) - ELEMENTS.indexOf(b.element) || a.name.localeCompare(b.name)],
  name: ['Name (A–Z)', (a, b) => a.name.localeCompare(b.name)],
  namedesc: ['Name (Z–A)', (a, b) => b.name.localeCompare(a.name)],
  newest: ['Newest added', (a, b) => firstSeen(b).localeCompare(firstSeen(a)) || baseArchive(b) - baseArchive(a) || a.name.localeCompare(b.name)],
};
const collForms = (u) => u.forms.filter((f) => collectible(f) && (!cstate.rarities.size || cstate.rarities.has(String(f.rarity))));

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString());
const rarityNum = (r) => (r === 'omni' ? 8 : Number(r));
const rarityText = (r) => (r === 'omni' ? 'Omni' : `${r}★`);
const stars = (r) => (r === 'omni' ? '<span class="stars">OMNI</span>' : `<span class="stars">${'★'.repeat(r)}</span>`);
const pct = (v) => `${+(v * 100).toFixed(2)}%`;
const titleCase = (s) => String(s).replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

async function loadJson(file) {
  const res = await fetch(`data/${file}`);
  if (!res.ok) throw new Error(`Could not load data/${file} (${res.status}). Run "node sync.js" first.`);
  return res.json();
}

function artUrl(entry) { return entry ? `art/${entry.pack}/${entry.path}` : ''; }
function unitThumb(form, unit) {
  const a = DB.artByForm[form?.id] || (unit && unit.forms.slice().reverse().map((f) => DB.artByForm[f.id]).find(Boolean));
  return artUrl(a?.thumbnail);
}
function thumbImg(unit, form, size = '', title = '') {
  const src = unitThumb(form, unit);
  const label = esc(title || form?.name || unit.name);
  if (!src) return `<span class="thumb ${size} el-${unit.element} noart" title="${label} (no art in the art packs)">?</span>`;
  return `<img class="thumb ${size} el-${unit.element}" loading="lazy" src="${src}" alt="${esc(form?.name || unit.name)}" title="${label}" onerror="this.outerHTML='<span class=&quot;thumb ${size} el-${unit.element} noart&quot;>?</span>'">`;
}
const finalForm = (u) => u.forms.reduce((a, b) => (rarityNum(b.rarity) >= rarityNum(a.rarity) ? b : a));

function tierOf(unitId) {
  const t = DB.tiers[unitId];
  if (!t || t.votes < 10) return null;
  const a = t.average;
  const letter = a >= 4.25 ? 'S' : a >= 3.75 ? 'A' : a >= 3 ? 'B' : a >= 2.25 ? 'C' : 'D';
  return { ...t, letter };
}

// ---------- effect text ----------
function describeEffect(e) {
  const tpl = DB.effects[e.id]?.template;
  const target = TARGETS[e.target] || e.target || '';
  const range = e.min != null && e.max != null;
  const valPct = range && !e.value ? `${pct(e.min)}–${pct(e.max)}` : pct(e.value ?? 0);
  const valRaw = range && !e.value ? `${fmt(e.min)}–${fmt(e.max)}` : fmt(e.value);
  let text;
  if (tpl) {
    text = tpl;
    if (e.turns == null) text = text.replace(/ for \{turns\} turns/g, '');
    text = text.replace(/\{value%\}/g, valPct).replace(/\{value\}/g, valRaw).replace(/\{turns\}/g, e.turns).replace(/\{target\}/g, target);
    // templates carry example numbers for these; swap in the real ones
    if (e.chance != null) text = text.replace(/^\d+% chance: /, `${e.chance}% chance: `);
    if (e.stat) text = text.replace(/\b(ATK|DEF|REC|HP)\b/, e.stat.toUpperCase());
  } else {
    text = `${titleCase(e.id.replace(/\./g, ' '))}: ${e.value ? (Math.abs(e.value) < 10 ? pct(e.value) : fmt(e.value)) : valRaw}` +
      (e.stat ? ` ${e.stat.toUpperCase()}` : '') + (e.turns ? ` for ${e.turns} turns` : '') + (target ? ` (${target})` : '');
  }
  const extra = [];
  if (e.flatAtk) extra.push(`+${e.flatAtk} flat ATK`);
  if (e.recBonus) extra.push(`+${pct(e.recBonus)} healer REC`);
  if (e.element) extra.push(titleCase(e.element));
  if (e.ailments) extra.push(e.ailments.join(', '));
  return text + (extra.length ? ` <span class="muted">(${esc(extra.join('; '))})</span>` : '');
}
function effectLabel(id) {
  const tpl = DB.effects[id]?.template;
  if (!tpl) return titleCase(id.replace(/\./g, ' '));
  return tpl.replace(/ ?\(\{target\}\)/g, '').replace(/ for \{turns\} turns/g, '').replace(/\{value%?\}/g, 'X').replace(/^\d+% chance: /, '').replace(/:\s*$/, '').trim();
}
function formEffects(f) {
  const ids = new Set();
  for (const b of Object.values(f.bursts || {})) b.effects?.forEach((e) => ids.add(e.id));
  f.leaderSkill?.effects?.forEach((e) => ids.add(e.id));
  f.extraSkill?.effects?.forEach((e) => ids.add(e.id));
  return ids;
}

// ---------- boot ----------
function setupTheme() {
  const sel = document.getElementById('theme');
  sel.value = document.documentElement.dataset.theme || 'reborn';
  sel.addEventListener('change', () => {
    const t = sel.value;
    if (t === 'reborn') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    try { localStorage.setItem('rebornDb.theme', t); } catch {}
  });
}

async function boot() {
  setupTheme();
  Collection.load();
  const current = await loadJson('current.json');
  const F = current.files;
  const [units, sources, art, effects, spheres, items, banners, missions, usage, tiers] = await Promise.all([
    loadJson(F.units), loadJson(F.sources), loadJson(F.art), loadJson(F.effects), loadJson(F.spheres), loadJson(F.items),
    loadJson(F.banners), loadJson(F.missionsIndex),
    current.stats?.files.usage ? loadJson(current.stats.files.usage) : {}, current.stats?.files.tiers ? loadJson(current.stats.files.tiers) : { units: [] },
  ]);
  DB.unitHistory = await fetch('data/unit-history.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  DB.wikiSpeeds = await fetch('data/wiki-move-speeds.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  Object.assign(DB, { current, units: units.units, spheres: spheres.spheres, items: items.items, banners: banners.banners, missions, usage });
  DB.unitById = Object.fromEntries(DB.units.map((u) => [u.id, u]));
  DB.formById = {};
  DB.units.forEach((u) => u.forms.forEach((f) => (DB.formById[f.id] = { unit: u, form: f })));
  DB.artByForm = Object.fromEntries(art.units.map((a) => [a.form, a]));
  DB.itemArt = Object.fromEntries(art.items.map((a) => [a.id, a.icon]));
  DB.sphereArt = Object.fromEntries(art.spheres.map((a) => [a.id, a.icon]));
  DB.effects = Object.fromEntries(effects.effects.map((e) => [e.id, e]));
  DB.unitSources = Object.fromEntries(sources.units.map((s) => [s.form, s.sources]));
  for (const [form, list] of Object.entries(MANUAL_SOURCES)) DB.unitSources[form] = [...(DB.unitSources[form] || []), ...list];
  DB.itemSources = Object.fromEntries(sources.items.map((s) => [s.id, s.sources]));
  DB.rawSources = sources;
  DB.itemById = Object.fromEntries(DB.items.map((i) => [i.id, i]));
  DB.sphereById = Object.fromEntries(DB.spheres.map((s) => [s.id, s]));
  DB.tiers = Object.fromEntries((tiers.units || []).map((t) => [t.unitId, t]));
  DB.battles = usage.unitBattles || {};
  DB.bannerById = Object.fromEntries(DB.banners.map((b) => [b.id, b]));
  // Forms you can actually get: any known source, or evolving from a form you can get
  DB.obtainable = new Set();
  for (let grew = true; grew;) {
    grew = false;
    for (const u of DB.units) for (const f of u.forms) {
      if (DB.obtainable.has(f.id)) continue;
      if ((DB.unitSources[f.id] || []).some((x) => x.kind !== 'seasonal' && (x.kind !== 'evolution' || DB.obtainable.has(x.from)))) { DB.obtainable.add(f.id); grew = true; }
    }
  }
  // effect ids that appear on any unit, for the skill-effect filter
  const eff = new Map();
  DB.units.forEach((u) => u.forms.forEach((f) => formEffects(f).forEach((id) => eff.set(id, effectLabel(id)))));
  DB.effectOptions = [...eff].sort((a, b) => a[1].localeCompare(b[1]));
  document.getElementById('version').textContent =
    `Data ${current.contentVersion.slice(0, 8)} · stats ${current.stats?.date || '—'}`;
  window.addEventListener('hashchange', route);
  route();
}

function route() {
  const [, page = '', a, b] = location.hash.split('/');
  document.querySelectorAll('[data-nav]').forEach((n) => n.classList.toggle('active',
    n.dataset.nav === (page === 'unit' || page === '' ? 'units' : page === 'material' || page === 'stage' ? 'materials' : page)));
  document.querySelector('.topbar nav a.active')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  document.body.classList.remove('tb-picking'); // phones: keep the current page visible in the sideways menu
  const views = { '': viewUnits, unit: () => viewUnit(decodeURIComponent(a), b && decodeURIComponent(b)), tiers: () => (a === 'mine' ? viewMyTiers() : viewTiers()),
    banners: viewBanners, spheres: viewSpheres, items: viewItems, rankings: () => viewRankings(a), collection: viewCollection, team: viewTeam, spark: viewSpark, arena: viewArena, damage: viewDamage,
    materials: viewMaterials, material: () => viewMaterial(decodeURIComponent(a)), stage: () => viewStage(a) };
  (views[page] || viewUnits)();
  if (page !== '') window.scrollTo(0, 0);
}

// ---------- units list ----------
// Stat used by the units list: max level, plus the form's imp caps when "Max imps" is on
const listStat = (f, k) => (f.stats?.max?.[k] || 0) + (ui.imps ? f.impCaps?.[k] || 0 : 0);
const SORTS = {
  tier: ['Tier score', (u) => DB.tiers[u.id]?.average ?? 0],
  usage: ['Usage (battles)', (u) => DB.battles[u.id] ?? 0],
  rarity: ['Rarity', (u, f) => rarityNum(f.rarity)],
  hp: ['HP', (u, f) => listStat(f, 'hp')],
  atk: ['ATK', (u, f) => listStat(f, 'atk')],
  def: ['DEF', (u, f) => listStat(f, 'def')],
  rec: ['REC', (u, f) => listStat(f, 'rec')],
  total: ['Total stats', (u, f) => ['hp', 'atk', 'def', 'rec'].reduce((n, k) => n + listStat(f, k), 0)],
  cost: ['Cost', (u, f) => f.cost ?? 0],
  name: ['Name', (u) => u.name.toLowerCase()],
  // when the unit first appeared in a sync (see unit-history.json), then game ID, so newest sorts first
  newest: ['Newest added', (u) => `${firstSeen(u)}|${String(baseArchive(u)).padStart(9, '0')}`],
};

function viewUnits() {
  $app.innerHTML = `
    <div class="filters">
      <input type="search" id="q" placeholder="Search units, skills, leader skills…" value="${esc(ui.q)}">
      <select id="sort">${Object.entries(SORTS).map(([k, [l]]) => `<option value="${k}" ${k === ui.sort ? 'selected' : ''}>Sort: ${l}</option>`).join('')}</select>
      <button class="chip" id="dir">${ui.desc ? '↓ Desc' : '↑ Asc'}</button>
      <select id="effect"><option value="">Any skill effect</option>${DB.effectOptions.map(([id, l]) => `<option value="${esc(id)}" ${id === ui.effect ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <div class="chips" id="els">${ELEMENTS.map((e) => `<button class="chip el el-${e} ${ui.elements.has(e) ? 'on' : ''}" data-el="${e}">${titleCase(e)}</button>`).join('')}</div>
      <div class="chips" id="rars">${RARITIES.map((r) => `<button class="chip ${ui.rarities.has(String(r)) ? 'on' : ''}" data-r="${r}">${rarityText(r)}</button>`).join('')}</div>
      <button class="chip ${ui.ubb ? 'on' : ''}" id="ubb">Has UBB</button>
      <button class="chip ${ui.imps ? 'on' : ''}" id="imps" title="Add each form's imp caps to HP/ATK/DEF/REC when sorting and showing stats">Max imps</button>
      <label class="viewat" title="Show every unit in one rarity form: its stats, leader skill, BB/SBB/UBB and the effect and search filters all use that form only">Show units at
        <select id="viewat"><option value="">their highest rarity</option>${RARITIES.map((r) => `<option value="${r}" ${String(r) === ui.viewAt ? 'selected' : ''}>${rarityText(r)} form</option>`).join('')}</select></label>
      <button class="chip ${ui.viewLower ? 'on' : ''}" id="viewlower" ${ui.viewAt ? '' : 'hidden'} title="Units that never reach this rarity are shown at their highest form instead of being hidden">+ units that max out lower</button>
      <label class="viewat" ${ui.viewAt ? '' : 'hidden'} title="List every unit that has both forms, with stat changes and the skill effects gained or lost">compare with
        <select id="cmpwith"><option value="">—</option>${RARITIES.filter((r) => String(r) !== ui.viewAt).map((r) => `<option value="${r}" ${String(r) === ui.cmpWith ? 'selected' : ''}>${rarityText(r)} form</option>`).join('')}</select></label>
      <span class="count" id="count"></span>
    </div>
    <div class="grid" id="grid"></div>`;
  const rerender = () => renderGrid();
  document.getElementById('q').addEventListener('input', (e) => { ui.q = e.target.value; rerender(); });
  document.getElementById('sort').addEventListener('change', (e) => { ui.sort = e.target.value; ui.desc = e.target.value !== 'name'; viewUnits(); }); // name starts A–Z, everything else (incl. newest) high-to-low
  document.getElementById('effect').addEventListener('change', (e) => { ui.effect = e.target.value; rerender(); });
  document.getElementById('dir').addEventListener('click', () => { ui.desc = !ui.desc; viewUnits(); });
  document.getElementById('ubb').addEventListener('click', (e) => { ui.ubb = !ui.ubb; e.target.classList.toggle('on'); rerender(); });
  document.getElementById('imps').addEventListener('click', (e) => { ui.imps = !ui.imps; e.target.classList.toggle('on'); rerender(); });
  document.getElementById('els').addEventListener('click', (e) => {
    const el = e.target.dataset.el; if (!el) return;
    ui.elements.has(el) ? ui.elements.delete(el) : ui.elements.add(el); e.target.classList.toggle('on'); rerender();
  });
  document.getElementById('viewat').addEventListener('change', (e) => { ui.viewAt = e.target.value; if (!ui.viewAt || ui.cmpWith === ui.viewAt) ui.cmpWith = ''; viewUnits(); });
  document.getElementById('cmpwith').addEventListener('change', (e) => { ui.cmpWith = e.target.value; renderGrid(); });
  document.getElementById('viewlower').addEventListener('click', () => { ui.viewLower = !ui.viewLower; viewUnits(); });
  document.getElementById('rars').addEventListener('click', (e) => {
    const r = e.target.dataset.r; if (!r) return;
    ui.rarities.has(r) ? ui.rarities.delete(r) : ui.rarities.add(r); e.target.classList.toggle('on'); rerender();
  });
  renderGrid();
}

function unitSearchText(u) {
  if (u._search) return u._search;
  const parts = [u.name, u.id];
  u.forms.forEach((f) => {
    parts.push(f.name, f.leaderSkill?.name, ...(f.leaderSkill?.text || []), f.extraSkill?.name, ...(f.extraSkill?.text || []));
    Object.values(f.bursts || {}).forEach((b) => parts.push(b.name, b.description));
  });
  return (u._search = parts.filter(Boolean).join(' ').toLowerCase());
}

// Search text for a single form (used when the list is pinned to one rarity)
function formSearchText(u, f) {
  if (f._search) return f._search;
  const parts = [u.name, u.id, f.name, f.leaderSkill?.name, ...(f.leaderSkill?.text || []), f.extraSkill?.name, ...(f.extraSkill?.text || [])];
  Object.values(f.bursts || {}).forEach((b) => parts.push(b.name, b.description));
  return (f._search = parts.filter(Boolean).join(' ').toLowerCase());
}
// Which form of a unit the list shows: its highest form, or its form at the chosen rarity (null = hide the unit)
function shownForm(u) {
  if (!ui.viewAt) return finalForm(u);
  const want = rarityNum(ui.viewAt);
  const exact = u.forms.find((f) => rarityNum(f.rarity) === want);
  if (exact) return exact;
  if (!ui.viewLower) return null;
  const top = finalForm(u);
  return rarityNum(top.rarity) < want ? top : null; // only units that stop below it
}

function renderGrid() {
  const q = ui.q.trim().toLowerCase();
  const [, key] = SORTS[ui.sort];
  const pinned = !!ui.viewAt, cmp = pinned && !!ui.cmpWith;
  const shown = new Map();
  let list = DB.units.filter((u) => {
    const f = shownForm(u);
    if (!f) return false;
    if (cmp && !formAt(u, ui.cmpWith)) return false;
    shown.set(u, f);
    const forms = pinned ? [f] : u.forms;
    if (ui.elements.size && !ui.elements.has(u.element)) return false;
    if (ui.rarities.size && !forms.some((x) => ui.rarities.has(String(x.rarity)))) return false;
    if (ui.ubb && !forms.some((x) => x.bursts?.ubb)) return false;
    if (ui.effect && !formEffects(f).has(ui.effect)) return false;
    if (q && !q.split(/\s+/).every((w) => (pinned ? formSearchText(u, f) : unitSearchText(u)).includes(w))) return false;
    return true;
  });
  list.sort((a, b) => {
    const x = key(a, shown.get(a)), y = key(b, shown.get(b));
    const c = typeof x === 'string' ? x.localeCompare(y) : x - y;
    return (ui.desc ? -c : c) || a.name.localeCompare(b.name);
  });
  document.getElementById('count').textContent = `${list.length} units${pinned ? ` · ${rarityText(ui.viewAt)} forms${cmp ? ` vs ${rarityText(ui.cmpWith)}` : ''}` : ''}`;
  const grid = document.getElementById('grid');
  if (!list.length) { grid.innerHTML = '<div class="empty">No units match these filters.</div>'; return; }
  if (cmp) { renderCompareTable(list, shown, grid); return; }
  grid.innerHTML = list.map((u) => {
    const top = shown.get(u), t = tierOf(u.id);
    const ownedN = u.forms.filter((f) => Collection.has(f.id)).length;
    let stat = '';
    if (['hp', 'atk', 'def', 'rec', 'cost', 'total'].includes(ui.sort)) stat = `${ui.sort === 'total' ? 'Total' : ui.sort.toUpperCase()} ${fmt(key(u, top))}${ui.imps && ui.sort !== 'cost' ? ' <span class="muted">imp</span>' : ''}`;
    else if (ui.sort === 'usage') stat = `${fmt(DB.battles[u.id] || 0)} battles`;
    else if (ui.sort === 'tier' && t) stat = `★ ${t.average.toFixed(2)}`;
    else if (ui.sort === 'newest' && firstSeen(u) > (DB.unitHistory?.started || '')) stat = `Added ${new Date(firstSeen(u) + 'Z').toLocaleDateString()}`;
    return `<a class="card el-${u.element}" href="#/unit/${encodeURIComponent(u.id)}${pinned ? '/' + encodeURIComponent(top.id) : ''}" title="${esc(top.name)} (${rarityText(top.rarity)})">
      ${thumbImg(u, top)}
      <span class="badge rar">${rarityText(top.rarity)}</span>
      ${t ? `<span class="badge tier t-${t.letter}">${t.letter}</span>` : ''}
      ${ownedN ? `<span class="badge owned-badge" title="You own ${ownedN} of ${u.forms.length} forms">✓ ${ownedN}/${u.forms.length}</span>` : ''}
      ${isNewUnit(u) ? `<span class="badge new-badge card-new" title="Added to Reborn around ${new Date(firstSeen(u) + 'Z').toLocaleDateString()}">NEW</span>` : ''}
      <span class="name">${esc(pinned ? top.name : u.name)}</span>
      ${stat ? `<span class="stat">${stat}</span>` : ''}
    </a>`;
  }).join('');
}

// ---------- unit page ----------
function hitsOf(attacks) {
  if (!attacks) return null;
  const list = Array.isArray(attacks) ? attacks : [attacks];
  return { hits: list.reduce((n, a) => n + (a.hitFrames?.length || 0), 0), drops: list.reduce((n, a) => n + (a.dropChecks || 0), 0),
    move: [...new Set(list.map((a) => a.moveType).filter(Boolean))].join('/') };
}

function skillBlock(cls, kind, skill, lines, facts = '') {
  if (!skill) return '';
  return `<div class="skill ${cls}"><div><span class="kind">${kind}</span><span class="title">${esc(skill.name || '')}</span></div>
    ${lines}${facts}</div>`;
}

function burstBlock(type, b) {
  const h = hitsOf(b.attacks);
  const desc = b.description ? `<div class="desc">${esc(b.description)}</div>` : '';
  const effects = `<ul>${(b.effects || []).map((e) => `<li>${describeEffect(e)}</li>`).join('')}</ul>`;
  const facts = `<div class="facts">
    <span class="fact">Cost <b>${b.cost ?? '—'} BC</b></span>
    ${h ? `<span class="fact">Hits <b>${h.hits}</b></span><span class="fact">BC drop checks <b>${h.drops}</b></span>${h.move ? `<span class="fact">${esc(h.move)}</span>` : ''}` : ''}
    ${b.type ? `<span class="fact">Type <b>${esc(b.type)}</b></span>` : ''}
  </div>`;
  const body = desc ? `${desc}<details><summary>Effect breakdown</summary>${effects}</details>` : effects;
  return skillBlock(type, BURST_LABEL[type], b, body, facts);
}

function statsTable(f) {
  const s = f.stats || {}, imp = f.impCaps || {};
  const keys = ['hp', 'atk', 'def', 'rec'];
  const cap = { hp: 12000, atk: 4500, def: 4500, rec: 4500 };
  return `<table><thead><tr><th>Stat</th><th class="num">Lv 1</th><th class="num">Lv ${f.maxLevel ?? 'max'}</th><th class="num">Imp cap</th><th class="num">Max + imps</th></tr></thead><tbody>
    ${keys.map((k) => {
      const total = (s.max?.[k] || 0) + (imp[k] || 0);
      return `<tr><td>${k.toUpperCase()}<div class="statbar"><i style="width:${Math.min(100, (total / cap[k]) * 100)}%"></i></div></td>
        <td class="num">${fmt(s.base?.[k])}</td><td class="num">${fmt(s.max?.[k])}</td><td class="num">${imp[k] ? '+' + fmt(imp[k]) : '—'}</td><td class="num"><b>${fmt(total)}</b></td></tr>`;
    }).join('')}</tbody></table>`;
}

function unitLink(unitId, formId, label) {
  const u = DB.unitById[unitId]; if (!u) return esc(unitId);
  const f = (formId && DB.formById[formId]?.form) || finalForm(u);
  return `<a class="mat" href="#/unit/${encodeURIComponent(u.id)}/${encodeURIComponent(f.id)}">${thumbImg(u, f, 'sm')}<span>${esc(label ?? u.name)}</span></a>`;
}

function missionText(id) {
  const m = DB.missions[id];
  if (!m) return `Mission ${id}`;
  return `<b>${esc(m.name)}</b> <span class="muted">· ${esc([m.dungeon, m.area, m.land].filter((x, i, a) => x && a.indexOf(x) === i).join(' · '))}${m.energy ? ` · ${m.energy} energy` : ''}</span>`;
}

function sourceLine(s) {
  const kind = `<span class="src-kind">${SOURCE_LABEL[s.kind] || esc(s.kind)}</span>`;
  switch (s.kind) {
    case 'summon': {
      const b = DB.bannerById[s.banner], t = b?.tiers.find((x) => x.id === s.tier);
      return `${kind}<a href="#/banners">${esc(b?.name || s.banner)}</a>${t ? ` <span class="muted">· ${esc(t.name)}${t.rateBp ? ` (${t.rateBp / 100}%)` : ''}</span>` : ''}`;
    }
    case 'evolution': { const x = DB.formById[s.from]; return `${kind}from ${x ? `<a href="#/unit/${x.unit.id}/${x.form.id}">${esc(x.form.name)} (${rarityText(x.form.rarity)})</a>` : esc(s.from)}`; }
    case 'capture': case 'first-clear': return `${kind}${missionText(s.mission)}${s.count > 1 ? ` ×${s.count}` : ''}`;
    case 'drop': return `${kind}${missionText(s.mission)} <span class="muted">· ${s.chance}% · ${s.perRun} per run</span>`;
    case 'level-up': return `${kind}Player level ${s.level}`;
    case 'merit-exchange': return `${kind}${fmt(s.cost)} merit`;
    case 'guild-exchange': return `${kind}${fmt(s.cost)} guild tokens`;
    case 'seasonal': return `${kind}<span class="muted">Unavailable (past seasonal event)</span>`;
    case 'hunter-rank': return `${kind}${esc(s.rank ?? s.level ?? '')}`;
    case 'craft': return `${kind}${esc(titleCase(s.facility || ''))} Lv ${s.level ?? '?'} · ${fmt(s.karma)} karma · ${s.materials.map((m) => `${esc(DB.itemById[m.id]?.name || DB.sphereById[m.id]?.name || m.id)} ×${m.count}`).join(', ')}`;
    default: return `${kind}${esc(JSON.stringify(s))}`;
  }
}

function sourcesList(list, limit = 12) {
  if (!list?.length) return '<div class="muted">No known sources.</div>';
  const sorted = list.slice().sort((a, b) => (b.chance ?? 0) - (a.chance ?? 0));
  const shown = sorted.slice(0, limit).map((s) => `<li>${sourceLine(s)}</li>`).join('');
  const rest = sorted.slice(limit).map((s) => `<li>${sourceLine(s)}</li>`).join('');
  return `<ul class="sources">${shown}</ul>${rest ? `<details><summary>${sorted.length - limit} more</summary><ul class="sources">${rest}</ul></details>` : ''}`;
}

function viewUnit(unitId, formId) {
  const u = DB.unitById[unitId];
  if (!u) { $app.innerHTML = '<div class="empty">Unit not found. <a href="#/">Back to units</a></div>'; return; }
  const f = u.forms.find((x) => x.id === formId) || finalForm(u);
  const i = u.forms.indexOf(f);
  const t = tierOf(u.id), battles = DB.battles[u.id];
  const sig = DB.spheres.filter((s) => s.signatureUnit === u.id);
  const tSpread = t ? `<span class="spread" title="Votes 1★→5★: ${t.spread.join(' / ')}">${t.spread.map((n) => `<i style="width:${(n / t.votes) * 100}%"></i>`).join('')}</span>` : '';

  $app.innerHTML = `
    <a href="#/" class="muted">← All units</a>
    <section class="hero el-${u.element}" style="margin-top:10px">
      ${thumbImg(u, f, 'lg')}
      <div>
        <div class="muted">${esc(u.name)}</div>
        <h1>${esc(f.name)}</h1>
        <div>${stars(f.rarity)} &nbsp;<span class="elem el-${u.element}">${u.element}</span>
          &nbsp;<button class="own-btn ${Collection.has(f.id) ? 'on' : ''}" id="own" data-form="${esc(f.id)}">${Collection.has(f.id) ? '✓ Owned' : '+ Mark as owned'}</button>
          <button class="own-btn" id="add-team">+ Add to team</button></div>
        <div class="meta">
          <span>Cost <b>${f.cost ?? '—'}</b></span>
          <span>Max Lv <b>${f.maxLevel ?? '—'}</b></span>
          <span>Sphere slots <b>${f.sphereSlots ?? 1}</b></span>
          ${f.gender ? `<span>Gender <b>${esc(titleCase(f.gender))}</b></span>` : ''}
          ${f.sellZel ? `<span>Sells for <b>${fmt(f.sellZel)} zel</b></span>` : ''}
          ${f.fusionExp ? `<span>Fusion EXP <b>${fmt(f.fusionExp)}</b></span>` : ''}
        </div>
        <div class="meta">
          ${t ? `<span>Community tier <b class="t-${t.letter}">${t.letter}</b> · <b>${t.average.toFixed(2)}</b>/5 from ${t.votes} votes</span> ${tSpread}` : '<span>Not enough tier votes yet</span>'}
          ${battles ? `<span>Used in <b>${fmt(battles)}</b> battles</span>` : ''}
        </div>
      </div>
    </section>
    ${u.forms.length > 1 ? `<div class="tabs">${u.forms.map((x) => `<a class="${x === f ? 'on' : ''} ${Collection.has(x.id) ? 'owned' : ''}" data-tab="${esc(x.id)}" href="#/unit/${encodeURIComponent(u.id)}/${encodeURIComponent(x.id)}">${thumbImg(u, x, 'sm')}${rarityText(x.rarity)}<i class="tick">✓</i></a>`).join('')}<button class="chip cmp-open ${unitCmp.unit === u.id ? 'on' : ''}" id="cmp-open">⇄ Compare forms</button></div>` : ''}
    <div id="cmp-slot"></div>
    <div class="cols">
      <div>
        <div class="panel"><h2>Skills</h2>
          ${skillBlock('ls', 'LS', f.leaderSkill, `<ul>${(f.leaderSkill?.text || f.leaderSkill?.effects?.map(describeEffect) || []).map((x) => `<li>${f.leaderSkill?.text ? esc(x) : x}</li>`).join('')}</ul>`)}
          ${skillBlock('es', 'ES', f.extraSkill, `<ul>${(f.extraSkill?.text || f.extraSkill?.effects?.map(describeEffect) || []).map((x) => `<li>${f.extraSkill?.text ? esc(x) : x}</li>`).join('')}</ul>`)}
          ${['bb', 'sbb', 'ubb'].map((k) => (f.bursts?.[k] ? burstBlock(k, f.bursts[k]) : '')).join('')}
          ${!f.leaderSkill && !f.extraSkill && !f.bursts ? '<div class="muted">This form has no skills.</div>' : ''}
        </div>
      </div>
      <div>
        <div class="panel"><h2>Stats</h2>${statsTable(f)}
        </div>
        <div class="panel" id="mv-panel">${movementPanel(u, f)}</div>
        <div class="panel"><h2>Evolution</h2>
          ${i > 0 ? `<div class="muted">Evolves from</div>${unitLink(u.id, u.forms[i - 1].id, `${u.forms[i - 1].name} (${rarityText(u.forms[i - 1].rarity)})`)}` : ''}
          ${f.evolution ? `<div class="muted" style="margin-top:8px">${u.forms[i + 1] ? `Evolves to <a href="#/unit/${u.id}/${u.forms[i + 1].id}">${esc(u.forms[i + 1].name)} (${rarityText(u.forms[i + 1].rarity)})</a> with` : 'Evolution materials'} · ${fmt(f.evolution.zel)} zel</div>
            <div>${f.evolution.units.map((m) => unitLink(m.unit, null, `${DB.unitById[m.unit]?.name || m.unit}${m.count > 1 ? ` ×${m.count}` : ''}`)).join('')}</div>` : (i === 0 ? '<div class="muted">Base form; does not evolve.</div>' : '<div class="muted" style="margin-top:8px">Final form.</div>')}
        </div>
        <div class="panel"><h2>How to obtain this form</h2>${sourcesList(DB.unitSources[f.id])}</div>
        ${sig.length ? `<div class="panel"><h2>Signature sphere</h2>${sig.map(sphereCard).join('')}</div>` : ''}
      </div>
    </div>`;
  document.getElementById('own').addEventListener('click', (e) => {
    const on = Collection.toggle(f.id);
    e.currentTarget.classList.toggle('on', on);
    e.currentTarget.textContent = on ? '✓ Owned' : '+ Mark as owned';
    document.querySelector(`.tabs [data-tab="${CSS.escape(f.id)}"]`)?.classList.toggle('owned', on);
  });
  document.getElementById('cmp-open')?.addEventListener('click', (e) => {
    if (unitCmp.unit === u.id) { unitCmp.unit = null; e.currentTarget.classList.remove('on'); document.getElementById('cmp-slot').innerHTML = ''; return; }
    const j = u.forms.indexOf(f);
    Object.assign(unitCmp, { unit: u.id, a: f.id, b: (u.forms[j + 1] || u.forms[j - 1]).id });
    e.currentTarget.classList.add('on'); renderUnitCompare(u);
  });
  if (unitCmp.unit === u.id) renderUnitCompare(u);
  bindMovement(u, f);
  document.getElementById('add-team').addEventListener('click', () => {
    ensureTeam();
    const empty = Team.slots.findIndex((s, i) => !s && i !== 5);
    if (empty < 0) { alert('Your team is full. Remove someone in Team Builder first.'); return; }
    placeForm(f.id, empty);
    location.hash = '#/team';
  });
}

// ---------- form comparison ----------
const unitCmp = { unit: null, a: null, b: null }; // unit page "Compare forms" state
const STAT_KEYS = ['hp', 'atk', 'def', 'rec'];
const formTotal = (f, k) => (f.stats?.max?.[k] || 0) + (f.impCaps?.[k] || 0);
const signed = (n) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : '±0');
const deltaCell = (n) => `<span class="${n > 0 ? 'up' : n < 0 ? 'down' : 'muted'}">${signed(n)}</span>`;

// Tag each effect as same / changed / new (in b only) / lost (in a only). Effects are matched by id, in order.
function effectDiff(listA = [], listB = []) {
  const keyed = (list) => { const seen = {}; return list.map((e) => ({ e, k: `${e.id}#${(seen[e.id] = (seen[e.id] || 0) + 1)}` })); };
  const A = keyed(listA), B = keyed(listB);
  const byK = (arr) => Object.fromEntries(arr.map((x) => [x.k, x.e]));
  const mA = byK(A), mB = byK(B);
  const tag = (x, other, missing) => (!other[x.k] ? missing : JSON.stringify(other[x.k]) === JSON.stringify(x.e) ? 'same' : 'changed');
  return { a: A.map((x) => ({ e: x.e, tag: tag(x, mB, 'lost') })), b: B.map((x) => ({ e: x.e, tag: tag(x, mA, 'new') })) };
}
const TAG_TEXT = { new: 'new', lost: 'gone', changed: 'changed' };
const effectLis = (rows) => rows.map(({ e, tag }) => `<li class="d-${tag}">${tag !== 'same' ? `<span class="dtag">${TAG_TEXT[tag]}</span> ` : ''}${describeEffect(e)}</li>`).join('') || '<li class="muted">—</li>';

// One skill (LS, ES, BB, SBB, UBB) side by side for two forms
function skillCompareRow(label, cls, sa, sb, burst) {
  if (!sa && !sb) return '';
  const d = effectDiff(sa?.effects, sb?.effects);
  const side = (sk, rows) => {
    if (!sk) return '<div class="muted">Not available at this rarity.</div>';
    const h = burst && hitsOf(sk.attacks);
    const facts = burst ? `<div class="facts"><span class="fact">Cost <b>${sk.cost ?? '—'} BC</b></span>${h ? `<span class="fact">Hits <b>${h.hits}</b></span><span class="fact">BC drops <b>${h.drops}</b></span>` : ''}</div>` : '';
    const body = sk.effects?.length ? `<ul>${effectLis(rows)}</ul>` : `<ul>${(sk.text || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    return `<div class="title">${esc(sk.name || '')}</div>${body}${facts}`;
  };
  const changed = !sa || !sb || JSON.stringify(sa.effects) !== JSON.stringify(sb.effects) || sa.cost !== sb.cost;
  return `<div class="cmp-row ${changed ? '' : 'unchanged'}"><div class="cmp-k skill ${cls}"><span class="kind">${label}</span>${changed ? '' : '<div class="muted small">no change</div>'}</div>
    <div class="cmp-a">${side(sa, d.a)}</div><div class="cmp-b">${side(sb, d.b)}</div></div>`;
}

function formCompareHtml(u, a, b) {
  const rows = STAT_KEYS.map((k) => `<tr><td>${k.toUpperCase()}</td><td class="num">${fmt(formTotal(a, k))}</td><td class="num">${fmt(formTotal(b, k))}</td><td class="num">${deltaCell(formTotal(b, k) - formTotal(a, k))}</td></tr>`).join('');
  const misc = [['Cost', 'cost'], ['Max Lv', 'maxLevel'], ['Sphere slots', 'sphereSlots']].map(([l, k]) => {
    const x = a[k] ?? (k === 'sphereSlots' ? 1 : 0), y = b[k] ?? (k === 'sphereSlots' ? 1 : 0);
    return `<tr><td>${l}</td><td class="num">${fmt(x)}</td><td class="num">${fmt(y)}</td><td class="num">${deltaCell(y - x)}</td></tr>`;
  }).join('');
  return `<table class="cmp-stats"><thead><tr><th>Stat (max + imps)</th><th class="num">${rarityText(a.rarity)}</th><th class="num">${rarityText(b.rarity)}</th><th class="num">Change</th></tr></thead><tbody>${rows}${misc}</tbody></table>
    <div class="cmp-skills">
      <div class="cmp-row cmp-head"><div></div><div>${thumbImg(u, a, 'sm')} <b>${esc(a.name)}</b> <span class="muted">${rarityText(a.rarity)}</span></div><div>${thumbImg(u, b, 'sm')} <b>${esc(b.name)}</b> <span class="muted">${rarityText(b.rarity)}</span></div></div>
      ${skillCompareRow('LS', 'ls', a.leaderSkill, b.leaderSkill)}
      ${skillCompareRow('ES', 'es', a.extraSkill, b.extraSkill)}
      ${['bb', 'sbb', 'ubb'].map((k) => skillCompareRow(BURST_LABEL[k], k, a.bursts?.[k], b.bursts?.[k], true)).join('')}
    </div>
    <div class="muted small" style="margin-top:8px"><span class="dtag">new</span> only in the right-hand form · <span class="dtag">changed</span> same effect, different numbers · <span class="dtag">gone</span> only in the left-hand form</div>`;
}

function renderUnitCompare(u) {
  const slot = document.getElementById('cmp-slot'); if (!slot) return;
  const a = DB.formById[unitCmp.a]?.form, b = DB.formById[unitCmp.b]?.form;
  if (!a || !b) { slot.innerHTML = ''; return; }
  const pick = (id, cur) => `<select id="${id}" class="inp">${u.forms.map((x) => `<option value="${esc(x.id)}" ${x === cur ? 'selected' : ''}>${rarityText(x.rarity)} · ${esc(x.name)}</option>`).join('')}</select>`;
  slot.innerHTML = `<div class="panel cmp"><h2>Compare forms</h2>
    <div class="filters">${pick('cmp-a', a)} <button class="chip" id="cmp-swap" title="Swap sides">⇄</button> ${pick('cmp-b', b)}</div>
    ${formCompareHtml(u, a, b)}</div>`;
  document.getElementById('cmp-a').onchange = (e) => { unitCmp.a = e.target.value; renderUnitCompare(u); };
  document.getElementById('cmp-b').onchange = (e) => { unitCmp.b = e.target.value; renderUnitCompare(u); };
  document.getElementById('cmp-swap').onclick = () => { [unitCmp.a, unitCmp.b] = [unitCmp.b, unitCmp.a]; renderUnitCompare(u); };
}

// Units list "compare with" table: every unit's form at one rarity against its form at another
function formAt(u, r) { const want = rarityNum(r); return u.forms.find((f) => rarityNum(f.rarity) === want) || null; }
function renderCompareTable(list, shown, grid) {
  const rows = list.map((u) => {
    const a = shown.get(u), b = formAt(u, ui.cmpWith);
    const d = effectDiff(
      [a.leaderSkill, a.extraSkill, ...Object.values(a.bursts || {})].flatMap((s) => s?.effects || []),
      [b.leaderSkill, b.extraSkill, ...Object.values(b.bursts || {})].flatMap((s) => s?.effects || []));
    const gained = [...new Set(d.b.filter((x) => x.tag === 'new').map((x) => effectLabel(x.e.id)))];
    const lost = [...new Set(d.a.filter((x) => x.tag === 'lost').map((x) => effectLabel(x.e.id)))];
    const changed = d.b.filter((x) => x.tag === 'changed').length;
    const newSkills = ['bb', 'sbb', 'ubb'].filter((k) => b.bursts?.[k] && !a.bursts?.[k]).map((k) => BURST_LABEL[k]);
    if (!a.leaderSkill && b.leaderSkill) newSkills.unshift('LS'); if (!a.extraSkill && b.extraSkill) newSkills.unshift('ES');
    return `<tr><td><a href="#/unit/${encodeURIComponent(u.id)}/${encodeURIComponent(b.id)}" class="cmp-unit" data-cmp="${esc(u.id)}|${esc(a.id)}|${esc(b.id)}">${thumbImg(u, b, 'sm')}<span>${esc(b.name)}<br><span class="muted small">${esc(a.name)} ${rarityText(a.rarity)} → ${rarityText(b.rarity)}</span></span></a></td>
      ${STAT_KEYS.map((k) => `<td class="num">${fmt(listStat(b, k))}<br>${deltaCell(listStat(b, k) - listStat(a, k))}</td>`).join('')}
      <td class="small">${newSkills.length ? `<div><span class="dtag">new</span> ${newSkills.join(', ')}</div>` : ''}
        ${gained.length ? `<div class="up">+ ${gained.map(esc).join(', ')}</div>` : ''}
        ${lost.length ? `<div class="down">− ${lost.map(esc).join(', ')}</div>` : ''}
        ${changed ? `<div class="muted">${changed} effect${changed > 1 ? 's' : ''} with new numbers</div>` : ''}
        ${!newSkills.length && !gained.length && !lost.length && !changed ? '<span class="muted">No skill changes</span>' : ''}</td></tr>`;
  }).join('');
  grid.innerHTML = `<div class="panel" style="grid-column:1/-1;overflow-x:auto"><table class="cmp-list"><thead><tr><th>Unit</th>${STAT_KEYS.map((k) => `<th class="num">${k.toUpperCase()}${ui.imps ? ' <span class="muted">+imps</span>' : ''}</th>`).join('')}<th>Skill changes (${rarityText(ui.viewAt)} → ${rarityText(ui.cmpWith)})</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  grid.querySelectorAll('[data-cmp]').forEach((el) => el.addEventListener('click', () => {
    const [unit, fa, fb] = el.dataset.cmp.split('|'); Object.assign(unitCmp, { unit, a: fa, b: fb });
  }));
}

// ---------- movement & attack timing (unit page) ----------
function movementPanel(u, f) {
  const list = [['Normal attack', 'normal', f.normalAttack && [f.normalAttack]], ...['bb', 'sbb', 'ubb'].map((k) => [BURST_LABEL[k], k, f.bursts?.[k]?.attacks])].filter(([, , a]) => a?.length);
  if (!list.length) return '<h2>Movement &amp; timing</h2><div class="muted">This form has no attacks.</div>';
  const own = MoveSpeed.get(u.id), wa = wikiSpeed(f, 'normal'), ws = wikiSpeed(f, 'sbb');
  const anyMelee = list.some(([, , atks]) => atks.some((a) => a.moveType === 'melee'));
  const SRC = { you: 'set by you', wiki: 'BF wiki', default: 'not on the wiki, assumed' };
  const rows = list.flatMap(([name, kind, atks]) => atks.map((a, j) => {
    const hf = a.hitFrames || [], sp = speedFor(u, f, kind);
    return `<tr><td>${name}${atks.length > 1 ? ` <span class="muted">#${j + 1}</span>` : ''}</td><td><span class="mv mv-${a.moveType}">${esc(a.moveType)}</span></td>
      <td class="num">${a.moveType === 'melee' ? `<span class="spd-${sp.src}" title="${SRC[sp.src]}">${sp.v}</span>` : '<span class="muted">—</span>'}</td>
      <td class="num">${a.startDelayFrames ?? 0}f</td><td class="num">${hf.length}</td><td class="num">${hf.length ? `${hf[0]}–${hf[hf.length - 1]}f` : '—'}</td><td class="num">${a.dropChecks ?? '—'}</td></tr>`;
  })).join('');
  // walking time from each squad position, once per distinct speed used by a melee attack
  const merged = new Map(); // speed -> label
  list.filter(([, , atks]) => atks.some((a) => a.moveType === 'melee')).forEach(([, kind]) => {
    const v = speedFor(u, f, kind).v, l = kind === 'normal' ? 'Normal attack' : 'Skills';
    const had = merged.get(v); merged.set(v, !had || had === l ? l : 'All attacks');
  });
  const walk = anyMelee ? `<table class="mini mv-walk"><tr><th>Walk time (frames)</th>${SP_POS.map((p) => `<th class="num">${p}</th>`).join('')}</tr>
      ${[...merged].map(([v, l]) => `<tr><td class="muted">${l} · speed ${v}</td>${SP_POS.map((p) => `<td class="num">${SP_MOVE[p][v - 1]}f</td>`).join('')}</tr>`).join('')}</table>` : '';
  const wikiText = wa ? (wa === ws ? `Wiki: ${SPEED_NAME[wa]}` : `Wiki: attack ${wa}, skills ${ws}`) : 'Not on the wiki (counts as 3)';
  return `<h2>Movement &amp; timing</h2>
    <table class="mv-table"><thead><tr><th>Attack</th><th>Move</th><th class="num" title="Move speed type, 1 slowest to 5 fastest">Speed</th><th class="num" title="Frames from the tap (after walking) until the attack starts">Start delay</th><th class="num">Hits</th><th class="num" title="Frames after the start delay">Hit frames</th><th class="num">BC drops</th></tr></thead><tbody>${rows}</tbody></table>
    ${anyMelee ? `<div class="mv-speed"><label>Move speed <select id="mv-speed" class="inp${own ? ' set' : ''}"><option value="">${wikiText}</option>${[1, 2, 3, 4, 5].map((v) => `<option value="${v}" ${own === v ? 'selected' : ''}>${SPEED_NAME[v]} (override)</option>`).join('')}</select></label>
      <span class="muted small">Speeds come from the Brave Frontier wiki (Reborn's data has none). Pick one to override it; Spark Squad and Arena use the same value.</span></div>${walk}`
      : '<div class="muted small" style="margin-top:8px">Every attack of this form is ranged or teleports, so it never walks and its squad position does not change its timing.</div>'}`;
}

function bindMovement(u, f) {
  document.getElementById('mv-speed')?.addEventListener('change', (e) => {
    MoveSpeed.set(u.id, +e.target.value || null);
    document.getElementById('mv-panel').innerHTML = movementPanel(u, f); bindMovement(u, f);
  });
}

// ---------- tier list ----------
function viewTiers() {
  const rows = { S: [], A: [], B: [], C: [], D: [] };
  DB.units.forEach((u) => { const t = tierOf(u.id); if (t) rows[t.letter].push([u, t]); });
  Object.values(rows).forEach((r) => r.sort((a, b) => b[1].average - a[1].average));
  $app.innerHTML = `${tierTabs('community')}<h1>Community tier list</h1>
    <p class="muted">Average of player votes (1–5) from the ${esc(DB.current.stats?.date || '')} export. Units with fewer than 10 votes are left out.
    S ≥ 4.25 · A ≥ 3.75 · B ≥ 3.0 · C ≥ 2.25 · D below.</p>
    ${Object.entries(rows).map(([l, list]) => `<div class="tier-row"><div class="label t-${l}">${l}</div><div class="units">
      ${list.map(([u, t]) => `<a href="#/unit/${encodeURIComponent(u.id)}" title="${esc(u.name)} · ${t.average.toFixed(2)} (${t.votes} votes)">${thumbImg(u, finalForm(u), '', `${u.name} · ${t.average.toFixed(2)} (${t.votes} votes)`)}<span class="score">${t.average.toFixed(2)}</span></a>`).join('') || '<span class="muted">—</span>'}
    </div></div>`).join('')}`;
}

// ---------- banners ----------
function viewBanners() {
  $app.innerHTML = `<h1>Summon banners</h1>${DB.banners.map((b) => `
    <div class="panel banner"><h2 style="color:var(--text)">${esc(b.name)}</h2>
      <div class="facts">${b.currency ? `<span class="fact">Currency <b>${esc(b.currency)}</b></span>` : ''}${b.pityPulls ? `<span class="fact">Pity <b>${b.pityPulls} pulls</b></span>` : ''}${b.release ? `<span class="fact">Release <b>${esc(b.release)}</b></span>` : ''}</div>
      ${b.tiers.map((t) => `<div class="banner-tier"><b>${esc(t.name)}</b> <span class="muted">${t.rateBp != null ? `· ${t.rateBp / 100}% total` : ''}${t.featured ? ' · featured' : ''}</span>
        <div class="banner-units">${t.units.map((x) => { const u = DB.unitById[x.unit]; const f = DB.formById[x.form]?.form; return u ? `<a href="#/unit/${encodeURIComponent(u.id)}/${encodeURIComponent(x.form)}">${thumbImg(u, f || finalForm(u), 'sm', u.name)}</a>` : ''; }).join('')}</div></div>`).join('')}
    </div>`).join('')}`;
}

// ---------- spheres & items ----------
function sphereCard(s) {
  const sig = s.signatureUnit && DB.unitById[s.signatureUnit];
  const desc = s.description ? esc(s.description) : (s.effects || []).map(describeEffect).join('; ');
  return `<div class="row-card"><img class="icon" loading="lazy" src="${artUrl(DB.sphereArt[s.id])}" alt="" onerror="this.style.visibility='hidden'">
    <div><div class="title">${esc(s.name)} ${s.rarity ? `<span class="muted">${rarityText(s.rarity)}</span>` : ''}</div>
    <div class="sub">${esc(s.type || titleCase(s.kind || ''))}${sig ? ` · Signature of <a href="#/unit/${sig.id}">${esc(sig.name)}</a>` : ''}</div>
    <div>${desc}</div>
    ${DB.itemSources[s.id]?.length ? `<details><summary>Where to get</summary>${sourcesList(DB.itemSources[s.id], 8)}</details>` : ''}</div></div>`;
}

function listPage(title, all, card, placeholder) {
  $app.innerHTML = `<h1>${title}</h1><div class="filters"><input type="search" id="lq" placeholder="${placeholder}"><span class="count" id="lc"></span></div><div class="list" id="ll"></div>`;
  const draw = () => {
    const q = document.getElementById('lq').value.trim().toLowerCase();
    const list = all.filter((x) => !q || `${x.name} ${x.description || ''} ${x.type || ''} ${x.kind || ''}`.toLowerCase().includes(q));
    document.getElementById('lc').textContent = `${list.length} shown`;
    document.getElementById('ll').innerHTML = list.map(card).join('') || '<div class="empty">Nothing matches.</div>';
  };
  document.getElementById('lq').addEventListener('input', draw);
  draw();
}
function viewSpheres() {
  const all = DB.spheres.slice().sort((a, b) => (b.rarity || 0) - (a.rarity || 0) || a.name.localeCompare(b.name));
  listPage('Spheres', all, sphereCard, 'Search spheres by name or effect…');
}
function viewItems() {
  const all = DB.items.slice().sort((a, b) => a.name.localeCompare(b.name));
  listPage('Items & materials', all, (it) => `<div class="row-card"><img class="icon" loading="lazy" src="${artUrl(DB.itemArt[it.id])}" alt="" onerror="this.style.visibility='hidden'">
    <div><div class="title"><a href="#/material/${encodeURIComponent(it.id)}">${esc(it.name)}</a> ${it.rarity ? `<span class="muted">${rarityText(it.rarity)}</span>` : ''}</div>
    <div class="sub">${esc(titleCase(it.kind || ''))}${it.sellPrice ? ` · sells for ${fmt(it.sellPrice)} zel` : ''}</div>
    <div>${esc(it.description || '')}</div>
    ${DB.itemSources[it.id]?.length ? `<details><summary>Where to get (${DB.itemSources[it.id].length})</summary>${sourcesList(DB.itemSources[it.id], 8)}</details>` : ''}</div></div>`, 'Search items…');
}

// ---------- rankings ----------
const BOARDS = ['arena', 'biggest-hit', 'sparks-in-turn', 'tower-100-turns', 'tower-200-turns', 'level', 'zel', 'collectors', 'quests', 'dedication', 'honor', 'miners', 'luckiest', 'most-borrowed', 'hot-takes', 'tower-100-rarity', 'tower-200-rarity', 'tower'];
async function viewRankings(board) {
  const files = DB.current.stats?.files || {};
  const boards = BOARDS.filter((b) => files[b]);
  board = boards.includes(board) ? board : boards[0];
  $app.innerHTML = `<h1>Daily leaderboards</h1><p class="muted">Public profiles only, from the ${esc(DB.current.stats?.date || '')} export.</p>
    <div class="chips" style="margin-bottom:14px">${boards.map((b) => `<a class="chip ${b === board ? 'on' : ''}" href="#/rankings/${b}">${titleCase(b)}</a>`).join('')}</div>
    <div class="panel" id="board"><div class="loading">Loading…</div></div>`;
  if (!board) return;
  const data = await loadJson(files[board]);
  document.getElementById('board').innerHTML = `<table><thead><tr><th>#</th><th>Player</th><th>Unit</th><th class="num">Value</th></tr></thead><tbody>
    ${data.entries.map((e) => { const u = DB.unitById[e.unitId]; return `<tr><td>${e.rank}</td><td>${esc(e.displayName)}</td>
      <td>${u ? `<a href="#/unit/${u.id}" style="display:flex;align-items:center;gap:8px">${thumbImg(u, finalForm(u), 'sm')}${esc(u.name)}</a>` : ''}</td>
      <td class="num">${fmt(e.value)}</td></tr>`; }).join('')}</tbody></table>`;
}

// ---------- my collection ----------
function progressBar(label, have, total, cls = '') {
  const p = total ? (have / total) * 100 : 0;
  return `<div class="prog ${cls}"><div class="prog-head"><span>${label}</span><span><b>${have}</b> / ${total} · ${p.toFixed(0)}%</span></div>
    <div class="prog-bar"><i style="width:${p}%"></i></div></div>`;
}

function collectionStats() {
  const allForms = DB.units.flatMap((u) => u.forms.filter(collectible).map((f) => ({ u, f })));
  const count = (pred) => { const l = allForms.filter(pred); return [l.filter(({ f }) => Collection.has(f.id)).length, l.length]; };
  return {
    all: count(() => true),
    units: [DB.units.filter((u) => u.forms.some((f) => Collection.has(f.id))).length, DB.units.filter((u) => u.forms.some(collectible)).length],
    rarity: RARITIES.map((r) => [r, ...count(({ f }) => String(f.rarity) === String(r))]),
    element: ELEMENTS.map((e) => [e, ...count(({ u }) => u.element === e)]),
  };
}

function renderCollectionSummary() {
  const s = collectionStats();
  document.getElementById('csum').innerHTML = `
    <div class="prog-main">${progressBar('All forms', ...s.all, 'big')}${progressBar('Units with at least one form', ...s.units)}</div>
    <div class="prog-grid">
      <div>${s.rarity.map(([r, h, t]) => progressBar(rarityText(r), h, t)).join('')}</div>
      <div>${s.element.map(([e, h, t]) => progressBar(`<span class="elem el-${e}">${e}</span>`, h, t, `el-${e}`)).join('')}</div>
    </div>`;
}

function viewCollection() {
  $app.innerHTML = `
    <h1>My collection</h1>
    <p class="muted">Click a form to mark it owned. Your checklist is saved in this browser; use Export to back it up or move it to another device.</p>
    <div class="panel" id="csum"></div>
    <div class="panel qa" id="qa"></div>
    <div class="filters">
      <input type="search" id="cq" placeholder="Search units…" value="${esc(cstate.q)}">
      <select id="csort" class="inp" title="Newest added: units in the order they first appeared when this tool updated (Reborn's data has no release dates); same-day units go by game ID, newest first">${Object.entries(COLL_SORTS).map(([k, [l]]) => `<option value="${k}" ${cstate.sort === k ? 'selected' : ''}>Sort: ${l}</option>`).join('')}</select>
      <div class="chips" id="cshow">${[['all', 'All'], ['owned', 'Owned'], ['missing', 'Missing'], ['partial', 'Incomplete']].map(([k, l]) => `<button class="chip ${cstate.show === k ? 'on' : ''}" data-show="${k}">${l}</button>`).join('')}</div>
      <div class="chips" id="cels">${ELEMENTS.map((e) => `<button class="chip el el-${e} ${cstate.elements.has(e) ? 'on' : ''}" data-el="${e}">${titleCase(e)}</button>`).join('')}</div>
      <div class="chips" id="crars">${RARITIES.map((r) => `<button class="chip ${cstate.rarities.has(String(r)) ? 'on' : ''}" data-r="${r}">${rarityText(r)}</button>`).join('')}</div>
      <div class="chips" id="cfodder" title="Fodder units: evolution and fusion material, which Reborn marks as stackable (${DB.units.filter((u) => u.stackable).length} units)">${[['hide', 'Hide fodder'], ['show', 'Include fodder'], ['only', 'Only fodder']].map(([k, l]) => `<button class="chip ${cstate.fodder === k ? 'on' : ''}" data-fodder="${k}">${l}</button>`).join('')}</div>
      <button class="chip ${cstate.unobtainable ? 'on' : ''}" id="cunob" title="Forms with no known way to obtain them (no summon, drop, quest, exchange or evolution source in Reborn's data). Hidden from the list and the percentages unless you own them.">Show ${DB.units.reduce((n, u) => n + ((cstate.fodder === 'hide' && u.stackable) || (cstate.fodder === 'only' && !u.stackable) ? 0 : u.forms.filter((f) => !DB.obtainable.has(f.id)).length), 0)} unobtainable</button>
      <span class="count" id="ccount"></span>
      <div class="chips">
        <button class="chip" id="cexport">Export</button>
        <label class="chip" for="cimport">Import</label><input type="file" id="cimport" accept="application/json,.json" hidden>
        <button class="chip danger" id="creset">Reset</button>
      </div>
    </div>
    <div id="clist" class="clist"></div>`;

  const draw = () => renderCollectionList();
  document.getElementById('cq').addEventListener('input', (e) => { cstate.q = e.target.value; draw(); });
  document.getElementById('csort').addEventListener('change', (e) => { cstate.sort = e.target.value; saveCview(); draw(); });
  document.getElementById('cshow').addEventListener('click', (e) => {
    const k = e.target.dataset.show; if (!k) return; cstate.show = k;
    document.querySelectorAll('#cshow .chip').forEach((c) => c.classList.toggle('on', c.dataset.show === k)); draw();
  });
  document.getElementById('cels').addEventListener('click', (e) => {
    const el = e.target.dataset.el; if (!el) return;
    cstate.elements.has(el) ? cstate.elements.delete(el) : cstate.elements.add(el); e.target.classList.toggle('on'); draw();
  });
  document.getElementById('crars').addEventListener('click', (e) => {
    const r = e.target.dataset.r; if (!r) return;
    cstate.rarities.has(r) ? cstate.rarities.delete(r) : cstate.rarities.add(r); e.target.classList.toggle('on'); draw();
  });
  document.getElementById('cunob').addEventListener('click', (e) => { cstate.unobtainable = !cstate.unobtainable; e.target.classList.toggle('on', cstate.unobtainable); saveCview(); renderCollectionSummary(); draw(); });
  document.getElementById('cfodder').addEventListener('click', (e) => { const k = e.target.dataset.fodder; if (!k || k === cstate.fodder) return; cstate.fodder = k; saveCview(); viewCollection(); });
  document.getElementById('cexport').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify({ app: 'reborn-db', version: 1, exportedAt: new Date().toISOString(), owned: [...Collection.owned] }, null, 1)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `reborn-collection-${new Date().toISOString().slice(0, 10)}.json` });
    a.click(); URL.revokeObjectURL(a.href);
  });
  document.getElementById('cimport').addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const ids = (data.owned || []).filter((id) => DB.formById[id]);
      if (!confirm(`Import ${ids.length} owned forms? This replaces your current checklist (${Collection.owned.size} forms).`)) return;
      Collection.owned = new Set(ids); Collection.save(); viewCollection();
    } catch { alert('That file is not a Reborn DB collection export.'); }
  });
  document.getElementById('creset').addEventListener('click', () => {
    if (!confirm(`Clear all ${Collection.owned.size} owned forms? Export first if you want a backup.`)) return;
    Collection.owned.clear(); Collection.save(); viewCollection();
  });
  document.getElementById('clist').addEventListener('click', (e) => {
    const tile = e.target.closest('[data-form]');
    const allBtn = e.target.closest('[data-unit-all]');
    if (tile) {
      tile.classList.toggle('owned', Collection.toggle(tile.dataset.form));
      updateRowCount(tile.closest('.crow'));
    } else if (allBtn) {
      const u = DB.unitById[allBtn.dataset.unitAll];
      const visible = collForms(u);
      const on = !visible.every((f) => Collection.has(f.id));
      visible.forEach((f) => Collection.owned[on ? 'add' : 'delete'](f.id)); Collection.save();
      const row = allBtn.closest('.crow');
      row.querySelectorAll('[data-form]').forEach((t) => t.classList.toggle('owned', Collection.has(t.dataset.form)));
      updateRowCount(row);
    } else return;
    renderCollectionSummary();
  });
  renderCollectionSummary();
  draw();
  if (typeof renderQuickAdd === 'function') renderQuickAdd();
}

function updateRowCount(row) {
  const u = DB.unitById[row.dataset.unit];
  const forms = u.forms.filter(collectible), have = forms.filter((f) => Collection.has(f.id)).length;
  row.querySelector('.crow-count').textContent = `${have}/${forms.length}`;
  row.classList.toggle('complete', have === forms.length);
}

function renderCollectionList() {
  const q = cstate.q.trim().toLowerCase();
  const list = DB.units.filter((u) => {
    if (cstate.elements.size && !cstate.elements.has(u.element)) return false;
    const forms = collForms(u);
    if (!forms.length) return false;
    if (q && !`${u.name} ${u.forms.map((f) => f.name).join(' ')}`.toLowerCase().includes(q)) return false;
    const have = forms.filter((f) => Collection.has(f.id)).length;
    if (cstate.show === 'owned' && !have) return false;
    if (cstate.show === 'missing' && have) return false;
    if (cstate.show === 'partial' && have === forms.length) return false;
    return true;
  }).sort((COLL_SORTS[cstate.sort] || COLL_SORTS.element)[1]);
  document.getElementById('ccount').textContent = `${list.length} units`;
  document.getElementById('clist').innerHTML = list.map((u) => {
    const all = u.forms.filter(collectible), have = all.filter((f) => Collection.has(f.id)).length;
    return `<div class="crow el-${u.element} ${have === all.length ? 'complete' : ''}" data-unit="${esc(u.id)}">
      <a class="crow-name" href="#/unit/${encodeURIComponent(u.id)}"><span class="elem el-${u.element}">${u.element}</span> ${esc(u.name)}${isNewUnit(u) ? ` <span class="new-badge" title="Added to Reborn around ${new Date(firstSeen(u) + 'Z').toLocaleDateString()}">NEW</span>` : ''}</a>
      <div class="crow-forms">${collForms(u).map((f) =>
        `<button class="ctile ${Collection.has(f.id) ? 'owned' : ''}${DB.obtainable.has(f.id) ? '' : ' unob'}" data-form="${esc(f.id)}" title="${esc(f.name)} (${rarityText(f.rarity)})">
          ${thumbImg(u, f, 'sm', `${f.name} (${rarityText(f.rarity)})`)}<span>${rarityText(f.rarity)}</span><i class="check">✓</i></button>`).join('')}</div>
      <span class="crow-count">${have}/${all.length}</span>
      <button class="chip" data-unit-all="${esc(u.id)}" title="Toggle every form shown">All</button>
    </div>`;
  }).join('') || '<div class="empty">No units match.</div>';
}

boot().catch((e) => { $app.innerHTML = `<div class="empty">${esc(e.message)}</div>`; console.error(e); });

// ---------- Phones ----------
const isPhone = () => matchMedia('(max-width: 700px)').matches;
// Short message at the bottom of the screen (phones, where the change may be off screen)
function phoneToast(msg) {
  if (!isPhone()) return;
  let t = document.querySelector('.phone-toast');
  if (!t) { t = document.createElement('div'); t.className = 'phone-toast'; document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false;
  clearTimeout(phoneToast.timer); phoneToast.timer = setTimeout(() => (t.hidden = true), 1800);
}
// Search bars with lots of filters fold away behind a "Filters" button on phones; the search box stays visible.
let filtersOpen = false;
function foldFilters() {
  document.querySelectorAll('.filters').forEach((f) => {
    if (f.querySelector(':scope > .f-toggle') || !f.querySelector('input[type=search]') || f.children.length < 4) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip f-toggle';
    const label = () => (b.textContent = filtersOpen ? 'Hide filters ▴' : 'Filters ▾');
    label(); f.classList.toggle('f-closed', !filtersOpen);
    b.onclick = () => { filtersOpen = !filtersOpen; label(); f.classList.toggle('f-closed', !filtersOpen); };
    const search = f.querySelector('input[type=search]');
    search.after(b);
  });
}
// Card-style tables on phones: give each cell its column name
function labelStacks() {
  document.querySelectorAll('table.stack').forEach((t) => {
    const names = [...t.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    t.querySelectorAll('tbody tr').forEach((tr) => [...tr.children].forEach((td, i) => { if (names[i] && td.dataset.label !== names[i]) td.dataset.label = names[i]; }));
  });
}
new MutationObserver(labelStacks).observe(document.getElementById('app'), { childList: true, subtree: true });
new MutationObserver(foldFilters).observe(document.getElementById('app'), { childList: true, subtree: true });
