'use strict';
// Team Builder + Arena placement for Reborn DB. Ported from the teambuilfrt tool, now on Reborn's own data.
// Loaded after app.js; uses its globals (DB, Collection, esc, fmt, thumbImg, rarityText, describeEffect, ...).

const ROLES = ['Leader', 'Sub 1', 'Sub 2', 'Sub 3', 'Sub 4', 'Friend'];
const STATS4 = ['hp', 'atk', 'def', 'rec'];
const TEAM_KEY = 'rebornDb.team.v1';
const SAVED_KEY = 'rebornDb.savedTeams.v1';
const SPEED_KEY = 'rebornDb.moveSpeed.v1';

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

// Melee move speed type (1 slowest - 5 fastest) per unit. Reborn's data doesn't include it, so you set it
// once per unit (on the Spark Squad or Arena page) and every placement tool uses it.
const MoveSpeed = {
  all: null,
  get(unitId) { this.all ||= store.get(SPEED_KEY, {}); return this.all[unitId]; },
  set(unitId, v) { this.all ||= store.get(SPEED_KEY, {}); if (v) this.all[unitId] = v; else delete this.all[unitId]; store.set(SPEED_KEY, this.all); },
};

// Move speed for one attack: what you set for the unit > the Brave Frontier wiki's speed type for that form
// (one for normal attacks, one for BB/SBB/UBB) > the page's default.
function wikiSpeed(form, kind) { const w = DB.wikiSpeeds?.forms?.[form.archiveId]; return w ? (kind === 'normal' ? w[0] : w[1]) : null; }
function speedFor(unit, form, kind, fallback = 3) {
  const own = MoveSpeed.get(unit.id); if (own) return { v: own, src: 'you' };
  const w = wikiSpeed(form, kind); if (w) return { v: w, src: 'wiki' };
  return { v: fallback, src: 'default' };
}

// ---------- shared team state (used by every team tab) ----------
const Team = {
  slots: Array(6).fill(null), // { form, type, imp, sph: [id|null, id|null], ov: {}, base: { hp?, atk?, def?, rec? } }
  active: 0,
  arena: { attack: 'sbb', window: 3, speed: 3, teleport: 20, pos: null }, // pos: position index (A-E) per Arena unit, or null
  spark: { v: 4, goal: 'damage', attack: 'sbb', assist: 'off', window: 1, frameDelay: 0, teleport: 39, tele: {}, speed: 3, pos: null, order: null, att: {}, lock: {} }, // Spark Squad (regular quests, 6 units)
  load() {
    const t = store.get(TEAM_KEY, null);
    if (t) {
      this.slots = (t.slots || []).slice(0, 6).map(normSlot);
      while (this.slots.length < 6) this.slots.push(null);
      this.arena = { ...this.arena, ...(t.arena || {}) };
      this.spark = { ...this.spark, ...(t.spark || {}) };
      if (this.spark.v !== 2) { // v2: wiki frame rules; the old 20-frame teleport default becomes 26 and the old tap gap goes away
        if (this.spark.teleport === 20) this.spark.teleport = 26;
        delete this.spark.gap; this.spark.v = 2; this.spark.pos = this.spark.order = null;
      }
      if (this.spark.v === 2) { // v3: Reborn at 0ms starts everyone together (no per-tap delay); teleport default 26 -> 24
        if (this.spark.teleport === 26) this.spark.teleport = 24;
        delete this.spark.cutin; this.spark.frameDelay = this.spark.frameDelay || 0; this.spark.v = 3; this.spark.pos = this.spark.order = null;
      }
      if (this.spark.v === 3) { // v4: teleport default 24 -> 39 (refitted on nine real runs)
        if (this.spark.teleport === 24) this.spark.teleport = 39;
        this.spark.v = 4; this.spark.pos = this.spark.order = null;
      }
    }
    this.active = Math.max(0, this.slots.findIndex((s) => !s));
  },
  save() { store.set(TEAM_KEY, { slots: this.slots, arena: this.arena, spark: this.spark }); },
  unit(i) { const s = this.slots[i]; return s && DB.formById[s.form]; },
};
// Unit types. Reborn's data lists Lord stats only; the other types add these fixed amounts to
// [HP, ATK, DEF, REC], by rarity (8 = Omni). Taken from the original game's per-unit type stats,
// where every unit of a rarity gets the same adjustment.
const UNIT_TYPES = ['Lord', 'Anima', 'Breaker', 'Guardian', 'Oracle'];
const TYPE_ADJ = {
  1: { Anima: [68, 0, 0, -18], Breaker: [0, 18, -18, 0], Guardian: [0, -18, 18, -9], Oracle: [-27, 0, -9, 27] },
  2: { Anima: [218, 0, 0, -58], Breaker: [0, 58, -58, 0], Guardian: [0, -58, 58, -29], Oracle: [-87, 0, -29, 87] },
  3: { Anima: [293, 0, 0, -78], Breaker: [0, 78, -78, 0], Guardian: [0, -78, 78, -39], Oracle: [-117, 0, -39, 117] },
  4: { Anima: [443, 0, 0, -118], Breaker: [0, 118, -118, 0], Guardian: [0, -118, 118, -59], Oracle: [-177, 0, -59, 177] },
  5: { Anima: [592, 0, 0, -158], Breaker: [0, 158, -158, 0], Guardian: [0, -158, 158, -79], Oracle: [-237, 0, -79, 237] },
  6: { Anima: [742, 0, 0, -198], Breaker: [0, 198, -198, 0], Guardian: [0, -198, 198, -99], Oracle: [-297, 0, -99, 297] },
  7: { Anima: [892, 0, 0, -238], Breaker: [0, 238, -238, 0], Guardian: [0, -238, 238, -119], Oracle: [-357, 0, -119, 357] },
  8: { Anima: [1117, 0, 0, -298], Breaker: [0, 298, -298, 0], Guardian: [0, 0, 298, -149], Oracle: [0, 0, -149, 447] },
};
const typeAdj = (form, type) => TYPE_ADJ[rarityNum(form.rarity)]?.[type] || [0, 0, 0, 0];
const typeHint = (form, t) => {
  if (t === 'Lord') return 'Lord: balanced (the stats Reborn lists)';
  const adj = typeAdj(form, t);
  return `${t}: ` + STATS4.map((k, i) => (adj[i] ? `${adj[i] > 0 ? '+' : ''}${adj[i]} ${k.toUpperCase()}` : '')).filter(Boolean).join(', ');
};

function normSlot(s) {
  if (!s || !DB.formById[s.form]) return null;
  return { form: s.form, type: UNIT_TYPES.includes(s.type) ? s.type : 'Lord', imp: s.imp !== false, sph: [0, 1].map((k) => (s.sph?.[k] && DB.sphereById[s.sph[k]] ? s.sph[k] : null)), ov: s.ov || {},
    base: Object.fromEntries(STATS4.filter((k) => Number.isFinite(s.base?.[k])).map((k) => [k, s.base[k]])) }; // base: your copy's real stats (Reborn has hidden stat variance)
}
let teamReady = false;
function ensureTeam() { if (!teamReady) { Team.load(); teamReady = true; } }

function placeForm(formId, slot = Team.active) {
  ensureTeam();
  Team.slots[slot] = normSlot({ form: formId });
  Team.arena.pos = null; Team.spark.pos = Team.spark.order = null;
  const next = Team.slots.findIndex((s) => !s);
  Team.active = next >= 0 ? next : slot;
  Team.save();
}

// ---------- spheres ----------
function sphereClash(slot, k, sp) {
  const other = slot.sph[1 - k] && DB.sphereById[slot.sph[1 - k]];
  return other && (other.id === sp.id || (sp.typeId != null && other.typeId === sp.typeId)) ? other : null;
}
const sphereIcon = (sp, cls = 'sm-icon') => `<img class="${cls}" loading="lazy" src="${artUrl(DB.sphereArt[sp.id])}" alt="" onerror="this.style.visibility='hidden'">`;

// ---------- stat boosts ----------
// Flattens LS / ES / sphere effects into flat % stat boosts, keeping the condition that gates them.
function flatBoosts(effects, base, cond = null, out = []) {
  for (const e of effects || []) {
    if (e.id === 'passive.stat_pct' && e.stat) out.push({ ...base, stat: e.stat, pct: e.value, target: e.target, element: e.element, gender: e.gender, cond });
    else if (e.id.startsWith('cond.') && e.effects) flatBoosts(e.effects, base, { id: e.id, value: e.value }, out);
  }
  return out;
}
function condState(b, ctx, slot, unit) {
  const c = b.cond;
  if (!c) return { on: true, tag: null };
  switch (c.id) {
    case 'cond.unique_elements': return { on: ctx.nEl >= c.value, tag: { ok: ctx.nEl >= c.value, text: `needs ${c.value}+ elements (team has ${ctx.nEl})` } };
    case 'cond.signature_sphere': {
      const ok = slot.sph.some((id) => id && DB.sphereById[id].signatureUnit === unit.id);
      return { on: ok, tag: { ok, text: 'needs its signature sphere equipped' } };
    }
    case 'cond.sphere_equipped': {
      const sp = DB.spheres.find((s) => s.archiveId === c.value);
      const ok = slot.sph.some((id) => id && DB.sphereById[id].archiveId === c.value);
      return { on: ok, tag: { ok, text: `needs ${sp ? sp.name : 'a specific sphere'} equipped` } };
    }
    case 'cond.sphere_type_equipped': {
      const ok = slot.sph.some((id) => id && DB.sphereById[id].typeId === c.value);
      const t = DB.spheres.find((s) => s.typeId === c.value)?.type;
      return { on: ok, tag: { ok, text: `needs a ${t || 'specific type of'} sphere equipped` } };
    }
    default: {
      const label = effectLabel(c.id).replace(/X/, c.value < 1 && c.value > 0 ? pct(c.value) : c.value);
      return { on: false, tag: { text: `condition: ${label.split(':')[0]}` } };
    }
  }
}
function collectBoosts() {
  const filled = Team.slots.map((s, i) => s && { s, i, ...DB.formById[s.form] }).filter(Boolean);
  const ctx = { nEl: new Set(filled.map((x) => x.unit.element)).size };
  const out = [];
  for (const { s, i, unit, form } of filled) {
    const add = (list) => list.forEach((b) => {
      const st = condState(b, ctx, s, unit);
      out.push({ ...b, owner: i, on: s.ov[b.key] ?? st.on, tag: st.tag });
    });
    if ((i === 0 || i === 5) && form.leaderSkill) add(flatBoosts(form.leaderSkill.effects, { src: 'ls' }).map((b, j) => ({ ...b, key: `ls${j}` })));
    if (form.extraSkill) add(flatBoosts(form.extraSkill.effects, { src: 'es' }).map((b, j) => ({ ...b, key: `es${j}` })));
    s.sph.forEach((id, k) => { if (id) add(flatBoosts(DB.sphereById[id].effects, { src: 'sph', sphere: id }).map((b, j) => ({ ...b, key: `s${k}_${j}` }))); });
  }
  return out;
}
function boostReaches(b, i, unit, form) {
  if (!b.on) return false;
  if (b.target === 'self' && b.owner !== i) return false;
  if (b.element && b.element !== unit.element) return false;
  if (b.gender && b.gender !== form.gender) return false;
  return true;
}
function slotStats(i, boosts) {
  const s = Team.slots[i]; const { unit, form } = DB.formById[s.form];
  const adj = typeAdj(form, s.type);
  const calc = STATS4.map((k, j) => (form.stats?.max?.[k] || 0) + adj[j] + (s.imp ? form.impCaps?.[k] || 0 : 0));
  const base = STATS4.map((k, j) => s.base?.[k] ?? calc[j]); // a number you typed in wins over the listed stat
  const mine = boosts.filter((b) => boostReaches(b, i, unit, form));
  const bySrc = {};
  const rows = STATS4.map((k, j) => {
    let p = 0;
    for (const b of mine) if (b.stat === k) { p += b.pct; (bySrc[b.src] ||= [0, 0, 0, 0])[j] += b.pct; }
    const bonus = Math.floor(base[j] * p);
    return { k, base: base[j], calc: calc[j], custom: s.base?.[k] != null, p, bonus, total: base[j] + bonus };
  });
  return { rows, bySrc };
}

// ---------- TEAM BUILDER VIEW ----------
const tb = { q: '', el: '', rar: '', owned: false, mode: 'units', sphTarget: null, sq: '', stype: '', limit: 60, swapFrom: null };

// Swap two team slots (or move a unit into an empty one). The unit keeps its form, type, imps, spheres and toggles.
function swapSlots(a, b) {
  if (a === b) return;
  [Team.slots[a], Team.slots[b]] = [Team.slots[b], Team.slots[a]];
  if (tb.sphTarget) tb.sphTarget = { ...tb.sphTarget, i: tb.sphTarget.i === a ? b : tb.sphTarget.i === b ? a : tb.sphTarget.i };
  if (a < 5 || b < 5) Team.arena.pos = null; // the Arena squad changed, so re-place it
  Team.spark.pos = Team.spark.order = null;
  Team.active = b;
  Team.save();
}
const SRC_NAME = { ls: 'Leader skills', es: 'Extra Skill', sph: 'Spheres' };

function viewTeam() {
  ensureTeam();
  $app.innerHTML = `
    <h1>Team builder</h1>
    <p class="muted">Pick a slot, then a unit. Stats include max imps (toggle per unit), leader and friend leader skills, Extra Skills and spheres. Your team is also used by the <a href="#/spark" class="link">Spark Squad</a> and <a href="#/arena" class="link">Arena</a> tabs.</p>
    <div class="tb">
      <div class="panel tb-search">
        <div class="chips modetabs"><button class="chip tb-close" type="button" title="Close">✕</button><button class="chip ${tb.mode === 'units' ? 'on' : ''}" data-mode="units">Find units</button><button class="chip ${tb.mode === 'spheres' ? 'on' : ''}" data-mode="spheres">Find spheres</button></div>
        <div id="tb-left"></div>
      </div>
      <div>
        <div class="panel">
          <div class="tb-head"><span id="tb-summary" class="muted"></span>
            <span class="chips" style="margin-left:auto">
              <button class="chip" id="tb-imps-on">Max imps: all</button><button class="chip" id="tb-imps-off">Imps off</button>
              <button class="chip danger" id="tb-clear">Clear team</button><a class="chip on" href="#/spark">Spark Squad →</a><a class="chip on" href="#/arena">Arena placement →</a>
            </span></div>
          <div class="tb-head" style="margin-top:8px">
            <input id="tb-name" class="inp" placeholder="Team name" style="width:170px"><button class="chip" id="tb-save">Save</button>
            <select id="tb-saved" class="inp"></select><button class="chip" id="tb-load">Load</button><button class="chip danger" id="tb-del">Delete</button>
          </div>
        </div>
        <div class="slots" id="tb-slots"></div>
        <div class="panel"><h2>Boosts applied</h2><div id="tb-boosts"></div></div>
      </div>
    </div>`;
  document.querySelector('.tb-close').onclick = () => document.body.classList.remove('tb-picking');
  document.querySelector('.modetabs').addEventListener('click', (e) => { const m = e.target.dataset.mode; if (m) { tb.mode = m; viewTeam(); } });
  document.getElementById('tb-imps-on').onclick = () => { Team.slots.forEach((s) => s && (s.imp = true)); Team.save(); renderSlots(); };
  document.getElementById('tb-imps-off').onclick = () => { Team.slots.forEach((s) => s && (s.imp = false)); Team.save(); renderSlots(); };
  document.getElementById('tb-clear').onclick = () => { Team.slots = Array(6).fill(null); Team.active = 0; Team.arena.pos = null; Team.spark.pos = Team.spark.order = null; tb.sphTarget = null; Team.save(); renderSlots(); renderLeft(); };
  document.getElementById('tb-save').onclick = () => {
    const name = document.getElementById('tb-name').value.trim(); if (!name) { document.getElementById('tb-name').focus(); return; }
    const saved = store.get(SAVED_KEY, {}); saved[name] = { slots: Team.slots, arena: Team.arena }; store.set(SAVED_KEY, saved); renderSaved(name);
  };
  document.getElementById('tb-load').onclick = () => {
    const t = store.get(SAVED_KEY, {})[document.getElementById('tb-saved').value]; if (!t) return;
    Team.slots = t.slots.map((s) => normSlot(s && JSON.parse(JSON.stringify(s)))); Team.arena = { ...Team.arena, ...(t.arena || {}) };
    Team.active = Math.max(0, Team.slots.findIndex((s) => !s)); tb.sphTarget = null; Team.save();
    document.getElementById('tb-name').value = document.getElementById('tb-saved').value; renderSlots(); renderLeft();
  };
  document.getElementById('tb-del').onclick = () => {
    const saved = store.get(SAVED_KEY, {}); const n = document.getElementById('tb-saved').value;
    if (!n || !(n in saved) || !confirm(`Delete the saved team "${n}"?`)) return;
    delete saved[n]; store.set(SAVED_KEY, saved); renderSaved();
  };
  document.getElementById('tb-slots').addEventListener('click', onSlotClick);
  // drag and drop a unit onto another slot to swap them
  const slotsEl = document.getElementById('tb-slots');
  let dragFrom = null;
  slotsEl.addEventListener('dragstart', (e) => {
    const sl = e.target.closest?.('.slot[draggable]'); if (!sl) return;
    dragFrom = +sl.dataset.i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragFrom)); sl.classList.add('dragging');
  });
  slotsEl.addEventListener('dragover', (e) => {
    const sl = e.target.closest('.slot'); if (dragFrom == null || !sl) return;
    e.preventDefault(); slotsEl.querySelectorAll('.drop-over').forEach((x) => x !== sl && x.classList.remove('drop-over')); sl.classList.add('drop-over');
  });
  slotsEl.addEventListener('dragleave', (e) => { const sl = e.target.closest('.slot'); if (sl && !sl.contains(e.relatedTarget)) sl.classList.remove('drop-over'); });
  slotsEl.addEventListener('drop', (e) => {
    const sl = e.target.closest('.slot'); if (dragFrom == null || !sl) return;
    e.preventDefault(); const from = dragFrom; dragFrom = null; tb.swapFrom = null;
    swapSlots(from, +sl.dataset.i); renderSlots(); renderLeft();
  });
  slotsEl.addEventListener('dragend', () => { dragFrom = null; slotsEl.querySelectorAll('.dragging, .drop-over').forEach((x) => x.classList.remove('dragging', 'drop-over')); });
  if (!tb.escBound) {
    tb.escBound = true;
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && tb.swapFrom != null && document.getElementById('tb-slots')) { tb.swapFrom = null; renderSlots(); } });
  }
  document.getElementById('tb-slots').addEventListener('change', onSlotChange);
  document.getElementById('tb-boosts').addEventListener('change', (e) => {
    const c = e.target; if (!c.dataset.key) return;
    Team.slots[+c.dataset.i].ov[c.dataset.key] = c.checked; Team.save(); renderSlots();
  });
  renderSaved(); renderSlots(); renderLeft();
}

function renderSaved(sel) {
  const names = Object.keys(store.get(SAVED_KEY, {})).sort();
  const el = document.getElementById('tb-saved');
  el.innerHTML = names.length ? names.map((n) => `<option ${n === sel ? 'selected' : ''}>${esc(n)}</option>`).join('') : '<option value="">No saved teams</option>';
}

function renderLeft() {
  const box = document.getElementById('tb-left');
  if (tb.mode === 'units') {
    box.innerHTML = `
      <input type="search" id="tb-q" class="inp wide" placeholder="Name or skill words, e.g. spark, BB gauge" value="${esc(tb.q)}">
      <div class="tb-head" style="margin-top:8px">
        <select id="tb-el" class="inp"><option value="">Any element</option>${ELEMENTS.map((e) => `<option ${tb.el === e ? 'selected' : ''} value="${e}">${titleCase(e)}</option>`).join('')}</select>
        <select id="tb-rar" class="inp"><option value="">Best form</option>${RARITIES.map((r) => `<option ${String(tb.rar) === String(r) ? 'selected' : ''} value="${r}">${rarityText(r)}</option>`).join('')}</select>
        <label class="muted"><input type="checkbox" id="tb-owned" ${tb.owned ? 'checked' : ''}> Only units I own</label>
      </div>
      <div class="muted small" style="margin:6px 0">Click a unit to put it in <b>${ROLES[Team.active]}</b>. <span id="tb-count"></span></div>
      <div id="tb-results" class="tb-results"></div>`;
    const go = () => { tb.limit = 60; renderUnitResults(); };
    document.getElementById('tb-q').oninput = (e) => { tb.q = e.target.value; go(); };
    document.getElementById('tb-el').onchange = (e) => { tb.el = e.target.value; go(); };
    document.getElementById('tb-rar').onchange = (e) => { tb.rar = e.target.value; go(); };
    document.getElementById('tb-owned').onchange = (e) => { tb.owned = e.target.checked; go(); };
    document.getElementById('tb-results').onclick = (e) => {
      if (e.target.id === 'tb-more') { tb.limit += 100; renderUnitResults(); return; }
      if (e.target.closest('a')) return;
      const r = e.target.closest('[data-form]'); if (!r) return;
      const before = Team.slots.map((x) => x?.form);
      placeForm(r.dataset.form); renderSlots(); renderLeft();
      const k = Team.slots.findIndex((x, j) => x?.form !== before[j]);
      if (k >= 0) { phoneToast(`${DB.formById[Team.slots[k].form].form.name} → ${ROLES[k]}`); document.body.classList.remove('tb-picking'); }
    };
    renderUnitResults();
  } else {
    const t = tb.sphTarget && Team.slots[tb.sphTarget.i] ? tb.sphTarget : null;
    const types = [...new Set(DB.spheres.map((s) => s.type).filter(Boolean))].sort();
    box.innerHTML = `
      <div class="muted small" style="margin-bottom:8px">${t ? `Equipping to <b>${esc(Team.unit(t.i).form.name)}</b>, sphere ${t.k + 1}` : '<span class="warn">Click "+ Sphere" on a unit first.</span>'}</div>
      <input type="search" id="tb-sq" class="inp wide" placeholder="Sphere name or effect" value="${esc(tb.sq)}">
      <div class="tb-head" style="margin-top:8px"><select id="tb-stype" class="inp"><option value="">Any type</option>${types.map((x) => `<option ${tb.stype === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
      <div id="tb-sresults" class="tb-results"></div>`;
    document.getElementById('tb-sq').oninput = (e) => { tb.sq = e.target.value; renderSphereResults(); };
    document.getElementById('tb-stype').onchange = (e) => { tb.stype = e.target.value; renderSphereResults(); };
    document.getElementById('tb-sresults').onclick = (e) => {
      const r = e.target.closest('[data-sph]'); if (!r || r.classList.contains('disabled')) return;
      const t2 = tb.sphTarget && Team.slots[tb.sphTarget.i] ? tb.sphTarget : null; if (!t2) return;
      const s = Team.slots[t2.i]; s.sph[t2.k] = r.dataset.sph;
      Object.keys(s.ov).filter((k) => k.startsWith(`s${t2.k}_`)).forEach((k) => delete s.ov[k]);
      if (!s.sph[1 - t2.k]) tb.sphTarget = { i: t2.i, k: 1 - t2.k };
      Team.save(); renderSlots(); renderLeft();
    };
    renderSphereResults();
  }
}

function pickForm(u) {
  let forms = u.forms;
  if (tb.rar) forms = forms.filter((f) => String(f.rarity) === String(tb.rar));
  if (tb.owned) forms = forms.filter((f) => Collection.has(f.id));
  return forms.length ? forms.reduce((a, b) => (rarityNum(b.rarity) >= rarityNum(a.rarity) ? b : a)) : null;
}
function renderUnitResults() {
  const terms = tb.q.toLowerCase().split(',').map((t) => t.trim()).filter(Boolean);
  const rows = [];
  for (const u of DB.units) {
    if (tb.el && u.element !== tb.el) continue;
    const f = pickForm(u); if (!f) continue;
    if (terms.length && !terms.every((t) => unitSearchText(u).includes(t))) continue;
    rows.push([u, f]);
  }
  rows.sort((a, b) => rarityNum(b[1].rarity) - rarityNum(a[1].rarity) || (DB.tiers[b[0].id]?.average ?? 0) - (DB.tiers[a[0].id]?.average ?? 0));
  document.getElementById('tb-count').textContent = `${rows.length} units`;
  document.getElementById('tb-results').innerHTML = rows.slice(0, tb.limit).map(([u, f]) => {
    const hit = terms.length ? matchLine(f, terms) : (f.leaderSkill?.text || []).slice(0, 2).join(' · ');
    return `<div class="res" data-form="${esc(f.id)}">${thumbImg(u, f, 'sm')}
      <div class="res-body"><div class="res-name">${esc(f.name)} ${Collection.has(f.id) ? '<span class="owned-dot" title="You own this form">✓</span>' : ''}</div>
      <div class="muted small"><span class="elem el-${u.element}">${u.element}</span> ${rarityText(f.rarity)} · Cost ${f.cost ?? '—'} · <a href="#/unit/${encodeURIComponent(u.id)}/${encodeURIComponent(f.id)}">details</a></div>
      ${hit ? `<div class="small res-hit">${hit}</div>` : ''}</div></div>`;
  }).join('') + (rows.length > tb.limit ? '<div style="text-align:center;padding:8px"><button class="chip" id="tb-more">Show more</button></div>' : '') || '<div class="empty">No units match.</div>';
}
function matchLine(f, terms) {
  const parts = [['LS', ...(f.leaderSkill?.text || [])], ['ES', ...(f.extraSkill?.text || [])],
    ...['bb', 'sbb', 'ubb'].filter((k) => f.bursts?.[k]).map((k) => [BURST_LABEL[k], f.bursts[k].name, f.bursts[k].description || ''])];
  for (const [lab, ...txt] of parts) {
    const t = txt.join(' · ');
    if (terms.some((w) => t.toLowerCase().includes(w))) {
      let h = esc(t);
      for (const w of terms) h = h.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `<mark>${m}</mark>`);
      return `<b class="gold">${lab}</b> ${h}`;
    }
  }
  return '';
}
function renderSphereResults() {
  const terms = tb.sq.toLowerCase().split(',').map((t) => t.trim()).filter(Boolean);
  const t = tb.sphTarget && Team.slots[tb.sphTarget.i] ? tb.sphTarget : null;
  const slot = t && Team.slots[t.i], unit = t && Team.unit(t.i).unit;
  const list = DB.spheres.filter((sp) => (!tb.stype || sp.type === tb.stype) &&
    terms.every((w) => `${sp.name} ${sp.description || ''} ${sp.type || ''}`.toLowerCase().includes(w)))
    .sort((a, b) => (unit ? (b.signatureUnit === unit.id) - (a.signatureUnit === unit.id) : 0) || (b.rarity || 0) - (a.rarity || 0) || a.name.localeCompare(b.name));
  document.getElementById('tb-sresults').innerHTML = list.slice(0, 120).map((sp) => {
    const clash = slot && sphereClash(slot, t.k, sp);
    const sig = sp.signatureUnit && DB.unitById[sp.signatureUnit];
    return `<div class="res ${clash ? 'disabled' : ''}" data-sph="${esc(sp.id)}">${sphereIcon(sp, 'res-icon')}
      <div class="res-body"><div class="res-name">${esc(sp.name)} <span class="muted small">${sp.rarity ? rarityText(sp.rarity) : ''}</span></div>
      <div class="muted small">${esc(sp.type || titleCase(sp.kind || ''))}${sig ? ` · signature of ${esc(sig.name)}` : ''}${clash ? ` · <span class="warn">can't pair with ${esc(clash.name)} (same type)</span>` : ''}</div>
      <div class="small">${esc(sp.description || '') || (sp.effects || []).map(describeEffect).join('; ')}</div></div></div>`;
  }).join('') || '<div class="empty">No spheres match.</div>';
}

function renderSlots() {
  const boosts = collectBoosts();
  let cost = 0;
  const els = new Set();
  document.getElementById('tb-slots').innerHTML = Team.slots.map((s, i) => {
    const swapping = tb.swapFrom != null;
    const swapCls = swapping ? (tb.swapFrom === i ? ' swap-from' : ' swap-target') : '';
    const head = `<div class="slot-role"><span>${ROLES[i]}</span>${s ? `<span class="chips"><button class="chip x${tb.swapFrom === i ? ' on' : ''}" data-act="swap" data-i="${i}" title="Swap this unit with another slot (or drag it)">${tb.swapFrom === i ? 'Cancel' : '⇄ Move'}</button><button class="chip x" data-act="remove" data-i="${i}">Remove</button></span>` : ''}</div>`;
    if (!s) return `<div class="slot${swapCls} ${i === Team.active && !swapping ? 'active' : ''}" data-i="${i}">${head}<div class="empty">${swapping ? 'Move here' : i === Team.active ? 'Pick a unit on the left' : 'Empty, click to select'}</div></div>`;
    const { unit, form } = DB.formById[s.form];
    if (i !== 5) cost += form.cost || 0;
    els.add(unit.element);
    const { rows, bySrc } = slotStats(i, boosts);
    const sph = [0, 1].map((k) => {
      const sp = s.sph[k] && DB.sphereById[s.sph[k]];
      const tgt = tb.mode === 'spheres' && tb.sphTarget?.i === i && tb.sphTarget?.k === k ? ' target' : '';
      const label = k === 1 ? '+ Sphere 2 <span class="muted">(needs slot unlock)</span>' : '+ Sphere 1';
      return sp ? `<div class="sphbox${tgt}" data-act="sph" data-i="${i}" data-k="${k}" title="${esc(sp.description || '')}">${sphereIcon(sp)}<span class="sn">${esc(sp.name)}</span><button class="chip x" data-act="sph-rm" data-i="${i}" data-k="${k}">×</button></div>`
        : `<div class="sphbox empty-s${tgt}" data-act="sph" data-i="${i}" data-k="${k}">${label}</div>`;
    }).join('');
    const sig = DB.spheres.find((x) => x.signatureUnit === unit.id);
    const sigHint = sig && !s.sph.includes(sig.id) ? `<div class="small gold" style="margin-top:4px">Signature sphere: ${esc(sig.name)} <button class="chip" data-act="sig" data-i="${i}" data-sph="${esc(sig.id)}">Equip</button></div>` : '';
    return `<div class="slot el-${unit.element}${swapCls} ${i === Team.active && !swapping ? 'active' : ''}" data-i="${i}" draggable="true">${head}
      ${swapping && tb.swapFrom !== i ? '<div class="swap-hint">Click to swap here</div>' : ''}
      <div class="slot-unit">${thumbImg(unit, form, 'sm')}<div><a href="#/unit/${encodeURIComponent(unit.id)}/${encodeURIComponent(form.id)}" class="res-name">${esc(form.name)}</a>
        <div class="muted small"><span class="elem el-${unit.element}">${unit.element}</span> Cost ${form.cost ?? '—'} ${Collection.has(form.id) ? '<span class="owned-dot">✓ owned</span>' : ''}</div></div></div>
      <div class="tb-head"><select class="inp" data-act="form" data-i="${i}">${unit.forms.map((f) => `<option value="${esc(f.id)}" ${f.id === form.id ? 'selected' : ''}>${rarityText(f.rarity)}</option>`).join('')}</select>
        <select class="inp type-sel t-${s.type.toLowerCase()}" data-act="type" data-i="${i}" title="${esc(typeHint(form, s.type))}">${UNIT_TYPES.map((t) => `<option value="${t}" ${t === s.type ? 'selected' : ''} title="${esc(typeHint(form, t))}">${t}</option>`).join('')}</select>
        <label class="muted small"><input type="checkbox" data-act="imp" data-i="${i}" ${s.imp ? 'checked' : ''}> Max imps</label></div>
      <div class="sph">${sph}</div>${sigHint}
      <div class="muted small" style="margin-top:4px">${esc(typeHint(form, s.type))}</div>
      <table class="mini"><tr><th></th><th class="num" title="Click a number to type in your unit's real stat">${esc(s.type)}${s.imp ? ' + imps' : ''} ✎</th><th class="num">Boost</th><th class="num">Total</th></tr>
        ${rows.map((r) => `<tr><td>${r.k.toUpperCase()}</td><td class="num"><input class="stat-in${r.custom ? ' custom' : ''}" type="number" min="0" step="1" data-act="base" data-i="${i}" data-k="${r.k}" value="${r.base}" title="${r.custom ? `Your stat. Listed: ${fmt(r.calc)} (${r.base - r.calc >= 0 ? '+' : ''}${fmt(r.base - r.calc)}). Clear it to go back.` : `Listed stat. Type your unit's real ${r.k.toUpperCase()} to override it.`}"></td><td class="num ${r.bonus < 0 ? 'minus' : 'plus'}">${r.p ? `${r.bonus < 0 ? '' : '+'}${fmt(r.bonus)} <span class="muted">(${pct(r.p)})</span>` : '<span class="muted">—</span>'}</td><td class="num"><b>${fmt(r.total)}</b></td></tr>`).join('')}</table>
      ${rows.some((r) => r.custom) ? `<div class="small custom-note">✎ Using your own stats for ${rows.filter((r) => r.custom).map((r) => r.k.toUpperCase()).join(', ')} <button class="chip x" data-act="base-reset" data-i="${i}">Reset to listed</button></div>` : ''}
      ${Object.keys(bySrc).length ? `<details><summary>Boost breakdown</summary><table class="mini"><tr><th></th>${STATS4.map((k) => `<th class="num">${k.toUpperCase()}</th>`).join('')}</tr>${Object.entries(bySrc).map(([src, v]) => `<tr><td>${SRC_NAME[src]}</td>${v.map((p) => `<td class="num">${p ? pct(p) : '—'}</td>`).join('')}</tr>`).join('')}</table></details>` : ''}
    </div>`;
  }).join('');
  const n = Team.slots.filter(Boolean).length;
  document.getElementById('tb-summary').innerHTML = n ? `<b>${n}/6</b> units · Cost <b>${cost}</b> (excl. friend) · ${els.size} element${els.size === 1 ? '' : 's'} ${[...els].map((e) => `<span class="elem el-${e}">${e}</span>`).join(' ')}` : 'Empty team';
  renderBoostPanel(boosts);
}

function renderBoostPanel(boosts) {
  const html = [];
  const line = (b) => {
    const who = b.target === 'self' ? 'this unit' : [b.element && `${titleCase(b.element)} allies`, b.gender && `${b.gender} allies`].filter(Boolean).join(', ') || 'all allies';
    const tag = b.tag ? `<span class="tag ${b.tag.ok === true ? 'ok' : b.tag.ok === false ? 'no' : ''}">${esc(b.tag.text)}</span>` : '';
    return `<label class="buff ${b.on ? '' : 'off'}"><input type="checkbox" data-i="${b.owner}" data-key="${b.key}" ${b.on ? 'checked' : ''}> <span class="${b.pct < 0 ? 'minus' : ''}">${b.pct > 0 ? '+' : ''}${pct(b.pct)} ${b.stat.toUpperCase()}</span> <span class="muted">→ ${who}</span> ${tag}</label>`;
  };
  Team.slots.forEach((s, i) => {
    if (!s) return;
    const { form } = DB.formById[s.form];
    const mine = boosts.filter((b) => b.owner === i);
    const groups = [['ls', form.leaderSkill && (i === 0 || i === 5) ? `Leader Skill: ${form.leaderSkill.name}` : null], ['es', form.extraSkill ? `Extra Skill: ${form.extraSkill.name}` : null],
      ...s.sph.map((id, k) => [`sph${k}`, id ? `Sphere ${k + 1}: ${DB.sphereById[id].name}` : null])];
    const parts = groups.filter(([, t]) => t).map(([g, t]) => {
      const list = mine.filter((b) => (g.startsWith('sph') ? b.src === 'sph' && b.key.startsWith(`s${g.slice(3)}_`) : b.src === g));
      return `<div class="lsbox"><div class="gold">${esc(t)}</div>${list.length ? list.map(line).join('') : '<div class="muted small">No flat stat boosts.</div>'}</div>`;
    });
    if (parts.length) html.push(`<h3 class="unit-h">${ROLES[i]} · ${esc(form.name)}</h3>${parts.join('')}`);
  });
  document.getElementById('tb-boosts').innerHTML = (html.join('') || '<div class="muted">Add units to see their boosts.</div>') +
    '<div class="muted small" style="margin-top:10px">Flat % HP/ATK/DEF/REC boosts are added up and applied to each unit\'s max-level stats (plus imps). Untick a line to leave it out. Conditional boosts (HP thresholds, first turns, BB gauge) start unticked; element-count and sphere conditions are checked automatically.</div>';
}

function onSlotClick(e) {
  const a = e.target.closest('[data-act]'); const act = a?.dataset.act, i = a ? +a.dataset.i : null;
  if (act === 'swap') { tb.swapFrom = tb.swapFrom === i ? null : i; renderSlots(); return; }
  if (tb.swapFrom != null) { // second click of a swap: any part of another slot is the target
    const sl = e.target.closest('.slot');
    if (sl) { const to = +sl.dataset.i; const from = tb.swapFrom; tb.swapFrom = null; swapSlots(from, to); renderSlots(); renderLeft(); }
    return;
  }
  if (act === 'remove') { Team.slots[i] = null; Team.active = i; Team.arena.pos = null; Team.spark.pos = Team.spark.order = null; if (tb.sphTarget?.i === i) tb.sphTarget = null; Team.save(); renderSlots(); renderLeft(); return; }
  if (act === 'sph') { Team.active = i; tb.sphTarget = { i, k: +a.dataset.k }; tb.mode = 'spheres'; viewTeam(); if (isPhone()) document.body.classList.add('tb-picking'); return; }
  if (act === 'sph-rm') { Team.slots[i].sph[+a.dataset.k] = null; Team.save(); renderSlots(); return; }
  if (act === 'base-reset') { Team.slots[i].base = {}; Team.save(); renderSlots(); return; }
  if (act === 'sig') { const s = Team.slots[i]; const k = s.sph[0] ? 1 : 0; s.sph[k] = a.dataset.sph; Team.save(); renderSlots(); return; }
  if (act || e.target.closest('select, label, details, a, input')) return;
  const sl = e.target.closest('.slot'); if (!sl) return;
  Team.active = +sl.dataset.i; if (tb.mode !== 'units') { tb.mode = 'units'; viewTeam(); } else { renderSlots(); renderLeft(); }
  if (isPhone()) document.body.classList.add('tb-picking'); // phones: the unit picker slides up from the bottom
}
function onSlotChange(e) {
  const act = e.target.dataset.act, i = +e.target.dataset.i;
  if (act === 'form') { Team.slots[i] = normSlot({ ...Team.slots[i], form: e.target.value, ov: {}, base: {} }); }
  else if (act === 'base') {
    const k = e.target.dataset.k, v = e.target.value.trim(), n = Math.round(Number(v));
    const s = Team.slots[i]; const { form } = DB.formById[s.form];
    const listed = (form.stats?.max?.[k] || 0) + typeAdj(form, s.type)[STATS4.indexOf(k)] + (s.imp ? form.impCaps?.[k] || 0 : 0);
    if (v === '' || !Number.isFinite(n) || n < 0 || n === listed) delete s.base[k]; else s.base[k] = n;
  }
  else if (act === 'type') Team.slots[i].type = e.target.value;
  else if (act === 'imp') Team.slots[i].imp = e.target.checked;
  else return;
  Team.save(); renderSlots();
}

// ---------- ARENA VIEW ----------
// Arena squad positions: five spots (two columns, the last row has one). Units always fill them in order,
// so a squad of n units uses spots A..(n-1) with no gaps.
const POS = ['A', 'B', 'C', 'D', 'E'];
const POS_NAME = { A: 'Top left', B: 'Top right', C: 'Middle left', D: 'Middle right', E: 'Bottom left' };
// Frames for a melee unit to reach the enemy from each position, by move speed type 1-5 (original game frame data).
const MOVE_FRAMES = { A: [15, 13, 10, 7, 4], B: [30, 24, 19, 14, 9], C: [20, 16, 13, 9, 6], D: [40, 33, 26, 19, 12], E: [18, 15, 12, 8, 5] };
const ATTACK_NAME = { normal: 'Normal attack', bb: 'BB', sbb: 'SBB', ubb: 'UBB' };

function arenaAttack(form, want) {
  const order = { ubb: ['ubb', 'sbb', 'bb'], sbb: ['sbb', 'bb'], bb: ['bb'], normal: [] }[want];
  for (const k of order) if (form.bursts?.[k]?.attacks?.length) return { kind: k, name: form.bursts[k].name, attacks: form.bursts[k].attacks };
  return { kind: 'normal', name: 'Normal attack', attacks: form.normalAttack ? [form.normalAttack] : [] };
}
function travelFrames(moveType, pos, cfg, speed = cfg.speed) {
  if (moveType === 'melee') return MOVE_FRAMES[pos][speed - 1];
  if (moveType === 'teleport') return cfg.teleport;
  return 0; // ranged units attack from where they stand
}
// Hit list for one unit standing at a position: [{t, w}] (frame, damage weight)
function unitHits(member, pos, cfg) {
  const hits = [];
  for (const a of member.atk.attacks) {
    const start = travelFrames(a.moveType, pos, cfg, member.speed) + (a.startDelayFrames || 0);
    const dist = a.damageDistribution || [];
    const sum = dist.reduce((x, y) => x + y, 0) || a.hitFrames.length;
    a.hitFrames.forEach((f, j) => hits.push({ t: start + f, w: (dist[j] ?? 1) / sum }));
  }
  const total = member.atk.attacks.length || 1;
  hits.forEach((h) => (h.w /= total));
  return hits;
}
// Score a placement: a hit "sparks" when a hit from a different unit lands within the spark window.
function scorePlacement(members, posOf, cfg) {
  const all = [];
  members.forEach((m, mi) => unitHits(m, POS[posOf[mi]], cfg).forEach((h) => all.push({ ...h, mi })));
  all.sort((a, b) => a.t - b.t);
  let sparked = 0, weight = 0;
  for (let i = 0; i < all.length; i++) {
    const h = all[i];
    let spark = false;
    for (let j = i - 1; j >= 0 && h.t - all[j].t <= cfg.window; j--) if (all[j].mi !== h.mi) { spark = true; break; }
    for (let j = i + 1; !spark && j < all.length && all[j].t - h.t <= cfg.window; j++) if (all[j].mi !== h.mi) spark = true;
    h.spark = spark;
    if (spark) { sparked++; weight += h.w; }
  }
  return { sparked, total: all.length, share: members.length ? weight / members.length : 0, hits: all };
}
function permutations(n, k) { // all ways to place n members into k positions (ordered, no repeats)
  const out = [], cur = [], used = Array(k).fill(false);
  (function rec() {
    if (cur.length === n) { out.push(cur.slice()); return; }
    for (let p = 0; p < k; p++) if (!used[p]) { used[p] = true; cur.push(p); rec(); cur.pop(); used[p] = false; }
  })();
  return out;
}
function optimize(members, cfg) {
  const results = permutations(members.length, members.length).map((p) => ({ p, ...scorePlacement(members, p, cfg) }));
  results.sort((a, b) => b.share - a.share || b.sparked - a.sparked);
  return results;
}

const ARENA_SLOTS = 5; // Arena squads are the leader + 4 subs; no friend unit
function arenaMembers(cfg) {
  return Team.slots.slice(0, ARENA_SLOTS).map((s, i) => {
    if (!s) return null;
    const { unit, form } = DB.formById[s.form];
    const atk = arenaAttack(form, cfg.attack);
    return { slot: i, unit, form, atk, speed: speedFor(unit, form, atk.kind, cfg.speed).v };
  }).filter(Boolean);
}

function viewArena() {
  ensureTeam();
  const cfg = Team.arena;
  $app.innerHTML = `
    <h1>Arena placement</h1>
    <p class="muted">Uses the Leader and 4 subs from your <a href="#/team" class="link">Team Builder</a> squad (Arena has no friend unit, so that slot is left out). Finds the squad positions where your units' hits overlap the most, so they spark more often. Click two positions to swap them by hand.</p>
    <div class="filters">
      <label class="muted">Attack to line up <select id="ar-attack" class="inp">${Object.entries(ATTACK_NAME).map(([k, l]) => `<option value="${k}" ${cfg.attack === k ? 'selected' : ''}>${l}${k === 'sbb' || k === 'ubb' ? ' (or best available)' : ''}</option>`).join('')}</select></label>
      <label class="muted">Spark window <select id="ar-window" class="inp">${[1, 2, 3, 4, 5, 6].map((w) => `<option ${cfg.window === w ? 'selected' : ''}>${w}</option>`).join('')}</select> frames</label>
      <label class="muted" title="Used for melee units you haven't given their own move speed on the Spark Squad page">Default melee move speed <select id="ar-speed" class="inp">${[1, 2, 3, 4, 5].map((s) => `<option value="${s}" ${cfg.speed === s ? 'selected' : ''}>type ${s}${s === 3 ? ' (default)' : ''}</option>`).join('')}</select></label>
      <label class="muted">Teleport time <input id="ar-tp" class="inp" type="number" min="0" max="120" value="${cfg.teleport}" style="width:64px"> frames</label>
      <button class="chip on" id="ar-best">Use best placement</button>
    </div>
    <div id="ar-body"></div>
    <details class="panel" style="margin-top:16px"><summary class="gold">How this is worked out</summary>
      <ul class="small">
        <li>Every unit fires the chosen attack at the same moment (SBB falls back to BB if a unit has none). Hit timings come from Reborn's data: each attack's start delay plus the frame of every hit.</li>
        <li>Melee units first walk to the enemy. Walking time depends on squad position, using the original game's frame table (top-left A is closest, middle-right D is furthest). Reborn doesn't publish its own table or move speeds: each unit uses its speed type from the Brave Frontier wiki (or one you set on the <a href="#/spark" class="link">Spark Squad</a> or unit page), and the few units with neither use the default above.</li>
        <li>Ranged units attack from where they stand, so their position doesn't matter. Teleporters take the same time from every position.</li>
        <li>A hit sparks when a hit from another unit lands within the spark window. The score is the share of total damage that sparks (each unit's attack counts equally).</li>
        <li>Not modelled: which enemy each unit hits, the Arena AI's targeting and swipe order, and enemy positions. Treat the result as a strong starting point, not a guarantee.</li>
      </ul></details>`;
  const upd = () => { Team.save(); renderArena(); };
  document.getElementById('ar-attack').onchange = (e) => { cfg.attack = e.target.value; upd(); };
  document.getElementById('ar-window').onchange = (e) => { cfg.window = +e.target.value; upd(); };
  document.getElementById('ar-speed').onchange = (e) => { cfg.speed = +e.target.value; upd(); };
  document.getElementById('ar-tp').onchange = (e) => { cfg.teleport = Math.max(0, +e.target.value || 0); upd(); };
  document.getElementById('ar-best').onclick = () => { const m = arenaMembers(cfg); if (m.length) { cfg.pos = optimize(m, cfg)[0].p; upd(); } };
  renderArena();
}

let swapFrom = null;
function renderArena() {
  const cfg = Team.arena, body = document.getElementById('ar-body');
  const members = arenaMembers(cfg);
  if (!members.length) { body.innerHTML = `<div class="panel empty">${Team.slots[5] ? 'Arena only uses the Leader and Sub 1–4 slots, and they are empty.' : 'Your team is empty.'} <a href="#/team" class="link">Build a team first</a>.</div>`; return; }
  const ranked = optimize(members, cfg);
  const best = ranked[0];
  const valid = Array.isArray(cfg.pos) && cfg.pos.length === members.length && new Set(cfg.pos).size === members.length && cfg.pos.every((p) => p >= 0 && p < members.length);
  const posOf = valid ? cfg.pos : best.p;
  const cur = scorePlacement(members, posOf, cfg);
  const worst = ranked[ranked.length - 1];
  const allSame = Math.abs(best.share - worst.share) < 1e-9;
  const atPos = Array(POS.length).fill(null); members.forEach((m, mi) => (atPos[posOf[mi]] = mi));
  const isBest = Math.abs(cur.share - best.share) < 1e-9;

  const cell = (p) => {
    const mi = atPos[p], m = mi != null && members[mi];
    const pick = swapFrom === p ? ' picked' : '';
    if (!m) return `<div class="pos empty off"><span class="pos-l">${POS[p]}</span><span class="muted small">${POS_NAME[POS[p]]}</span><span class="muted small">no unit</span></div>`;
    const moves = [...new Set(m.atk.attacks.map((a) => a.moveType))].join('/');
    const travel = m.atk.attacks.map((a) => travelFrames(a.moveType, POS[p], cfg, m.speed));
    return `<button class="pos el-${m.unit.element}${pick}" data-p="${p}"><span class="pos-l">${POS[p]}</span>${thumbImg(m.unit, m.form, 'sm')}
      <span class="pos-n">${esc(m.form.name)}${m.slot === 0 ? ' <span class="gold">(Leader)</span>' : ''}</span>
      <span class="muted small">${esc(ATTACK_NAME[m.atk.kind])} · ${esc(moves)}${moves.includes('melee') || moves.includes('teleport') ? ` · ${Math.max(...travel)}f travel` : ''}</span></button>`;
  };
  const maxT = Math.max(1, ...cur.hits.map((h) => h.t));
  const timeline = members.map((m, mi) => `<div class="tl-row"><span class="tl-name">${POS[posOf[mi]]} · ${esc(m.form.name)}</span><div class="tl-track">
      ${cur.hits.filter((h) => h.mi === mi).map((h) => `<i class="${h.spark ? 'sp' : ''}" style="left:${(h.t / maxT) * 100}%" title="frame ${h.t}${h.spark ? ' · spark' : ''}"></i>`).join('')}</div></div>`).join('');

  body.innerHTML = `
    <div class="cols">
      <div class="panel"><h2>Squad positions</h2>
        <div class="squad">${POS.map((_, p) => cell(p)).join('')}</div>
        <div class="muted small" style="margin-top:8px">${members.length} of ${ARENA_SLOTS} Arena units. Units fill the spots in order, so there are never gaps${members.length < ARENA_SLOTS ? ' (add more units in the Team Builder to fill the rest)' : ''}. Enemies are to the right. Click one unit, then another, to swap them.</div>
      </div>
      <div class="panel"><h2>Result</h2>
        <div class="score-big">${pct(cur.share)}<span class="muted small"> of damage sparks</span></div>
        <div class="muted">${cur.sparked} of ${cur.total} hits spark with this placement.</div>
        ${allSame ? '<div class="note">Every placement scores the same for this squad: no unit\'s timing depends on position (they are ranged or teleport), so place them however you like.</div>'
          : isBest ? '<div class="note ok">This is the best placement found.</div>'
          : `<div class="note">The best placement reaches <b>${pct(best.share)}</b> (${best.sparked} hits). <button class="chip on" id="ar-best2">Use it</button></div>`}
        ${!allSame ? `<div class="muted small" style="margin-top:8px">Worst possible placement: ${pct(worst.share)}. ${ranked.length.toLocaleString()} placements checked.</div>` : ''}
        <h2 style="margin-top:14px">Hit timeline</h2>
        <div class="tl">${timeline}</div>
        <div class="muted small"><i class="tl-key sp"></i> sparking hit &nbsp; <i class="tl-key"></i> lone hit · frame 0 to ${maxT}</div>
      </div>
    </div>`;
  body.querySelector('.squad').onclick = (e) => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    const p = +b.dataset.p;
    if (swapFrom == null) { swapFrom = p; renderArena(); return; }
    if (swapFrom !== p) {
      const next = posOf.slice();
      const a = next.indexOf(swapFrom), c = next.indexOf(p);
      next[a] = p; next[c] = swapFrom;
      cfg.pos = next; Team.save();
    }
    swapFrom = null; renderArena();
  };
  document.getElementById('ar-best2')?.addEventListener('click', () => { cfg.pos = best.p; Team.save(); renderArena(); });
}
