'use strict';
// Materials farming guide, built only from Reborn's own data (sources, missions, items, spheres).
// Loaded after app.js; uses its globals (DB, $app, esc, fmt, artUrl, titleCase, rarityText, ...).

const FARM_KEY = 'rebornDb.farmList.v1';
const mt = { q: '', show: 'drop', sort: 'cost', vortex: true, by: 'energy' };
let matIndex = null;

// ---------- index ----------
function buildMatIndex() {
  if (matIndex) return matIndex;
  const drops = {};      // itemId -> [{mission, perRun, chance}]
  const byStage = {};    // missionId -> [{item, perRun, chance}]
  const firstClear = {}; // itemId -> [{mission, count}]
  const recipes = [];    // {out, outType, facility, level, karma, outputCount, materials}
  for (const x of DB.rawSources.items) {
    for (const s of x.sources) {
      if (s.kind === 'drop') {
        (drops[x.id] ||= []).push(s);
        (byStage[s.mission] ||= []).push({ item: x.id, perRun: s.perRun, chance: s.chance });
      } else if (s.kind === 'first-clear') (firstClear[x.id] ||= []).push(s);
      else if (s.kind === 'craft') recipes.push({ out: x.id, outType: x.type, ...s });
    }
  }
  const usedIn = {};
  recipes.forEach((r) => r.materials.forEach((m) => (usedIn[m.id] ||= []).push({ r, count: m.count })));
  // "how rare" a material is in Reborn's drop tables: its best per-run drop anywhere
  const bestPerRun = Object.fromEntries(Object.entries(drops).map(([id, l]) => [id, Math.max(...l.map((d) => d.perRun))]));
  const craftedBy = {};
  recipes.forEach((r) => (craftedBy[r.out] ||= []).push(r));
  return (matIndex = { drops, byStage, firstClear, recipes, usedIn, bestPerRun, craftedBy });
}

const thing = (id) => DB.itemById[id] || DB.sphereById[id] || { id, name: titleCase(id) };
const thingIcon = (id, cls = 'mat-icon') => {
  const a = DB.itemArt[id] || DB.sphereArt[id];
  return a ? `<img class="${cls}" loading="lazy" src="${artUrl(a)}" alt="" onerror="this.style.visibility='hidden'">` : `<span class="${cls} noicon">?</span>`;
};
const thingLink = (id) => (DB.itemById[id] ? `#/material/${encodeURIComponent(id)}` : '#/spheres');
const stageInfo = (id) => DB.missions[id] || { name: `Stage ${id}`, energy: null, battles: null };
const stagePlace = (m) => [m.dungeon, m.area, m.land].filter((x, i, a) => x && a.indexOf(x) === i).join(' · ');
const num2 = (v) => (v == null || !Number.isFinite(v) ? '—' : v >= 100 ? fmt(Math.round(v)) : (+v.toFixed(v < 10 ? 2 : 1)).toLocaleString());

// Cost to farm one of an item at a stage: energy (or battles) per item, from the expected drops per run.
// 0-energy stages are one-off tutorials, so they can't be farmed and never count as "best".
const farmable = (m) => m && m.energy > 0;
function costPerItem(d, by = mt.by) {
  const m = stageInfo(d.mission);
  if (!farmable(m) || !d.perRun) return Infinity;
  const spend = by === 'battles' ? m.battles : m.energy;
  if (spend == null) return Infinity;
  return spend / d.perRun;
}
function farmRows(itemId) {
  const I = buildMatIndex();
  return (I.drops[itemId] || []).filter((d) => mt.vortex || stageInfo(d.mission).areaType !== 'vortex');
}
// Rarity tag based on Reborn's drop tables: chance at this stage, or the item's best rate anywhere.
function rarityTag(chance) {
  if (chance < 2) return '<span class="rtag r-ultra">very rare</span>';
  if (chance < 10) return '<span class="rtag r-rare">rare</span>';
  if (chance < 30) return '<span class="rtag r-unc">uncommon</span>';
  return '<span class="rtag r-com">common</span>';
}

// ---------- farm list (several materials at once) ----------
const Farm = {
  get() { try { return JSON.parse(localStorage.getItem(FARM_KEY) || '[]'); } catch { return []; } },
  set(list) { localStorage.setItem(FARM_KEY, JSON.stringify(list)); },
  toggle(id) { const l = this.get(); const i = l.indexOf(id); i >= 0 ? l.splice(i, 1) : l.push(id); this.set(l); return i < 0; },
  has(id) { return this.get().includes(id); },
};
// Stages ranked by how many of the farm list's items they give per energy (or battle).
function bestStagesFor(ids, by = mt.by) {
  const I = buildMatIndex(); const score = {};
  for (const id of ids) for (const d of I.drops[id] || []) {
    const m = stageInfo(d.mission);
    if ((!mt.vortex && m.areaType === 'vortex') || !farmable(m)) continue;
    const spend = Math.max(1, by === 'battles' ? m.battles || 1 : m.energy);
    const s = (score[d.mission] ||= { mission: d.mission, perSpend: 0, covers: [] });
    s.perSpend += d.perRun / spend; s.covers.push({ id, ...d });
  }
  return Object.values(score).sort((a, b) => b.covers.length - a.covers.length || b.perSpend - a.perSpend);
}

// ---------- MATERIALS LIST ----------
function viewMaterials() {
  const I = buildMatIndex();
  $app.innerHTML = `
    <h1>Materials &amp; farming</h1>
    <p class="muted">Where every crafting material drops, how often, and the cheapest stage to farm it. All numbers come from Reborn's drop tables. Add materials to your farm list to find stages that drop several of them at once.</p>
    <div class="panel" id="farm-panel"></div>
    <div class="filters">
      <input type="search" id="m-q" placeholder="Search materials…" value="${esc(mt.q)}">
      <div class="chips" id="m-show">${[['drop', 'Droppable'], ['craft', 'Used in crafting'], ['all', 'All items']].map(([k, l]) => `<button class="chip ${mt.show === k ? 'on' : ''}" data-show="${k}">${l}</button>`).join('')}</div>
      <select id="m-sort"><option value="cost" ${mt.sort === 'cost' ? 'selected' : ''}>Sort: cheapest to farm</option><option value="rare" ${mt.sort === 'rare' ? 'selected' : ''}>Sort: rarest first</option><option value="stages" ${mt.sort === 'stages' ? 'selected' : ''}>Sort: most stages</option><option value="used" ${mt.sort === 'used' ? 'selected' : ''}>Sort: used in most recipes</option><option value="name" ${mt.sort === 'name' ? 'selected' : ''}>Sort: name</option></select>
      ${costControls()}
      <span class="count" id="m-count"></span>
    </div>
    <div class="list" id="m-list"></div>`;
  bindCostControls(() => { renderMatList(); renderFarmPanel(); });
  document.getElementById('m-q').oninput = (e) => { mt.q = e.target.value; renderMatList(); };
  document.getElementById('m-sort').onchange = (e) => { mt.sort = e.target.value; renderMatList(); };
  document.getElementById('m-show').onclick = (e) => { const k = e.target.dataset.show; if (!k) return; mt.show = k; document.querySelectorAll('#m-show .chip').forEach((c) => c.classList.toggle('on', c.dataset.show === k)); renderMatList(); };
  document.getElementById('m-list').onclick = (e) => {
    const b = e.target.closest('[data-farm]'); if (!b) return; e.preventDefault();
    const on = Farm.toggle(b.dataset.farm); b.classList.toggle('on', on); b.textContent = on ? '✓ Farming' : '+ Farm list'; renderFarmPanel();
  };
  renderFarmPanel(); renderMatList();
}

function costControls() {
  return `<select id="m-by"><option value="energy" ${mt.by === 'energy' ? 'selected' : ''}>Cost: energy per item</option><option value="battles" ${mt.by === 'battles' ? 'selected' : ''}>Cost: battles per item</option></select>
    <label class="muted small"><input type="checkbox" id="m-vortex" ${mt.vortex ? 'checked' : ''}> Include Vortex stages</label>`;
}
function bindCostControls(redraw) {
  document.getElementById('m-by').onchange = (e) => { mt.by = e.target.value; redraw(); };
  document.getElementById('m-vortex').onchange = (e) => { mt.vortex = e.target.checked; redraw(); };
}
const costUnit = () => (mt.by === 'battles' ? 'battles' : 'energy');

function renderMatList() {
  const I = buildMatIndex();
  const q = mt.q.trim().toLowerCase();
  let list = DB.items.filter((it) => {
    if (mt.show === 'drop' && !I.drops[it.id]) return false;
    if (mt.show === 'craft' && !I.usedIn[it.id]) return false;
    return !q || `${it.name} ${it.description || ''}`.toLowerCase().includes(q);
  }).map((it) => {
    const rows = farmRows(it.id);
    const best = rows.reduce((b, d) => (costPerItem(d) < costPerItem(b || {}) ? d : b), null);
    return { it, rows, best, cost: best ? costPerItem(best) : Infinity };
  });
  const sorts = {
    cost: (a, b) => a.cost - b.cost, rare: (a, b) => (I.bestPerRun[a.it.id] ?? 99) - (I.bestPerRun[b.it.id] ?? 99),
    stages: (a, b) => b.rows.length - a.rows.length, used: (a, b) => (I.usedIn[b.it.id]?.length || 0) - (I.usedIn[a.it.id]?.length || 0), name: () => 0,
  };
  list.sort((a, b) => sorts[mt.sort](a, b) || a.it.name.localeCompare(b.it.name));
  document.getElementById('m-count').textContent = `${list.length} materials`;
  document.getElementById('m-list').innerHTML = list.map(({ it, rows, best, cost }) => {
    const m = best && stageInfo(best.mission);
    return `<a class="row-card mat-card" href="#/material/${encodeURIComponent(it.id)}">${thingIcon(it.id, 'icon')}
      <div style="flex:1;min-width:0"><div class="title">${esc(it.name)}</div>
        <div class="sub">${rows.length ? `${rows.length} stage${rows.length === 1 ? '' : 's'}` : 'Does not drop'}${I.usedIn[it.id] ? ` · used in ${I.usedIn[it.id].length} recipe${I.usedIn[it.id].length === 1 ? '' : 's'}` : ''}${I.craftedBy[it.id] ? ' · craftable' : ''}</div>
        ${best ? `<div class="small">Best: <b class="gold">${esc(m.name)}</b> <span class="muted">· ${best.chance}% · ${num2(cost)} ${costUnit()} each</span></div>` : ''}
      </div>
      ${I.drops[it.id] ? `<button class="chip ${Farm.has(it.id) ? 'on' : ''}" data-farm="${esc(it.id)}">${Farm.has(it.id) ? '✓ Farming' : '+ Farm list'}</button>` : ''}
    </a>`;
  }).join('') || '<div class="empty">No materials match.</div>';
}

function renderFarmPanel() {
  const box = document.getElementById('farm-panel'); if (!box) return;
  const ids = Farm.get().filter((id) => DB.itemById[id]);
  if (!ids.length) { box.innerHTML = '<h2>Farm list</h2><div class="muted small">Press "+ Farm list" on materials you need. The best stages for all of them together will show here.</div>'; return; }
  const stages = bestStagesFor(ids).slice(0, 6);
  box.innerHTML = `<h2>Farm list · ${ids.length} material${ids.length === 1 ? '' : 's'}</h2>
    <div class="chips" style="margin-bottom:10px">${ids.map((id) => `<a class="chip" href="#/material/${encodeURIComponent(id)}">${esc(DB.itemById[id].name)}</a>`).join('')}<button class="chip danger" id="farm-clear">Clear list</button></div>
    ${stages.length ? `<table><thead><tr><th>Stage</th><th class="num">Energy</th><th class="num">Battles</th><th>Drops from your list</th><th class="num">Items per ${costUnit() === 'energy' ? 'energy' : 'battle'}</th></tr></thead><tbody>
      ${stages.map((s, i) => { const m = stageInfo(s.mission); return `<tr${i === 0 ? ' class="best-row"' : ''}><td><a href="#/stage/${s.mission}"><b>${esc(m.name)}</b></a>${i === 0 ? ' <span class="rtag r-best">best</span>' : ''}<div class="muted small">${esc(stagePlace(m))}</div></td>
        <td class="num">${m.energy ?? '—'}</td><td class="num">${m.battles ?? '—'}</td>
        <td>${s.covers.map((c) => `<span class="small">${esc(DB.itemById[c.id].name)} <span class="muted">${c.chance}%</span></span>`).join(' · ')} <span class="muted small">(${s.covers.length}/${ids.length})</span></td>
        <td class="num">${num2(s.perSpend)}</td></tr>`; }).join('')}</tbody></table>` : '<div class="muted">None of these drop from a stage with the current filters.</div>'}
    <div class="muted small" style="margin-top:6px">Ranked by how many of your materials a stage drops, then by total items per ${costUnit() === 'energy' ? 'energy' : 'battle'}.</div>`;
  document.getElementById('farm-clear').onclick = () => { Farm.set([]); renderFarmPanel(); renderMatList(); };
}

// ---------- MATERIAL PAGE ----------
function viewMaterial(id) {
  const I = buildMatIndex();
  const it = DB.itemById[id];
  if (!it) { $app.innerHTML = '<div class="empty">Material not found. <a class="link" href="#/materials">Back to materials</a></div>'; return; }
  $app.innerHTML = `
    <a href="#/materials" class="muted">← All materials</a>
    <section class="hero mat-hero" style="margin-top:10px">${thingIcon(id, 'mat-big')}
      <div style="flex:1"><h1>${esc(it.name)}</h1><div class="muted">${esc(it.description || '')}</div>
        <div class="meta">${it.sellPrice ? `<span>Sells for <b>${fmt(it.sellPrice)} zel</b></span>` : ''}${it.maxStack ? `<span>Max stack <b>${fmt(it.maxStack)}</b></span>` : ''}
          <span>Drops in <b>${(I.drops[id] || []).length}</b> stages</span>${I.usedIn[id] ? `<span>Used in <b>${I.usedIn[id].length}</b> recipes</span>` : ''}</div></div>
      ${I.drops[id] ? `<button class="own-btn ${Farm.has(id) ? 'on' : ''}" id="farm-btn">${Farm.has(id) ? '✓ On farm list' : '+ Farm list'}</button>` : ''}
    </section>
    <div class="filters">${costControls()}<select id="st-sort"><option value="cost">Sort: cheapest per item</option><option value="chance">Sort: highest drop chance</option><option value="energy">Sort: lowest energy per run</option></select></div>
    <div id="mat-body"></div>`;
  document.getElementById('farm-btn')?.addEventListener('click', (e) => { const on = Farm.toggle(id); e.target.classList.toggle('on', on); e.target.textContent = on ? '✓ On farm list' : '+ Farm list'; });
  bindCostControls(() => renderMaterial(id));
  document.getElementById('st-sort').onchange = () => renderMaterial(id);
  renderMaterial(id);
}

function renderMaterial(id) {
  const I = buildMatIndex();
  const sortBy = document.getElementById('st-sort').value;
  const rows = farmRows(id).slice();
  const cmp = { cost: (a, b) => costPerItem(a) - costPerItem(b), chance: (a, b) => b.chance - a.chance, energy: (a, b) => (stageInfo(a.mission).energy ?? 999) - (stageInfo(b.mission).energy ?? 999) };
  rows.sort((a, b) => cmp[sortBy](a, b) || costPerItem(a) - costPerItem(b));
  const byCost = rows.slice().sort((a, b) => costPerItem(a) - costPerItem(b));
  const farmRowsOnly = rows.filter((d) => Number.isFinite(costPerItem(d)));
  const best = Number.isFinite(costPerItem(byCost[0] || {})) ? byCost[0] : null;
  const bestChance = farmRowsOnly.slice().sort((a, b) => b.chance - a.chance)[0];
  const maxEff = best ? 1 / costPerItem(best) : 1;
  const pick = (d, label, why) => { const m = stageInfo(d.mission); return `<div class="pick"><div class="pick-l">${label}</div><a href="#/stage/${d.mission}" class="pick-n">${esc(m.name)}</a>
      <div class="muted small">${esc(stagePlace(m))}</div><div class="small">${why}</div></div>`; };

  const first = I.firstClear[id] || [];
  document.getElementById('mat-body').innerHTML = `
    ${best ? `<div class="picks">
      ${pick(best, 'Most efficient', `${num2(costPerItem(best))} ${costUnit()} per item · ${best.chance}% drop · ${num2(best.perRun)} per run · ${stageInfo(best.mission).energy} energy`)}
      ${bestChance && bestChance !== best ? pick(bestChance, 'Highest drop chance', `${bestChance.chance}% drop · ${num2(costPerItem(bestChance))} ${costUnit()} per item`) : ''}
    </div>` : `<div class="panel muted">${I.drops[id] ? 'No stages match the current filters.' : 'This material does not drop from any stage.'}</div>`}
    ${rows.length ? `<div class="panel"><h2>Where it drops (${rows.length})</h2><table class="farm"><thead><tr><th>Stage</th><th class="num">Energy</th><th class="num">Battles</th><th class="num">Drop chance</th><th class="num">Per run</th><th class="num">${costUnit() === 'energy' ? 'Energy' : 'Battles'} per item</th><th>Efficiency</th></tr></thead><tbody>
      ${rows.map((d) => { const m = stageInfo(d.mission); const eff = 1 / costPerItem(d) / maxEff; const others = (I.byStage[d.mission] || []).filter((o) => o.item !== id);
        return `<tr class="${d === best ? 'best-row' : ''}"><td><a href="#/stage/${d.mission}"><b>${esc(m.name)}</b></a>${d === best ? ' <span class="rtag r-best">best</span>' : ''}${m.areaType === 'vortex' ? ' <span class="rtag r-vortex">vortex</span>' : ''}${!farmable(m) ? ' <span class="rtag" title="0 energy: a one-time tutorial stage, so it is left out of the rankings">one-time</span>' : ''}
          <div class="muted small">${esc(stagePlace(m))}</div>
          ${others.length ? `<details><summary>Also drops here (${others.length})</summary><ul class="also">${others.slice().sort((a, b) => a.chance - b.chance).map((o) => `<li>${thingIcon(o.item, 'sm-icon')}<a href="${thingLink(o.item)}">${esc(thing(o.item).name)}</a> <span class="muted">${o.chance}% · ${num2(o.perRun)}/run</span> ${rarityTag(o.chance)}</li>`).join('')}</ul></details>` : ''}</td>
          <td class="num">${m.energy ?? '—'}</td><td class="num">${m.battles ?? '—'}</td><td class="num">${d.chance}% ${rarityTag(d.chance)}</td><td class="num">${num2(d.perRun)}</td>
          <td class="num"><b>${num2(costPerItem(d))}</b></td><td><div class="effbar"><i style="width:${Math.max(2, eff * 100)}%"></i></div></td></tr>`; }).join('')}
      </tbody></table>
      <div class="muted small" style="margin-top:6px">"Per run" is the average number you get per clear (a stage can drop more than one). ${costUnit() === 'energy' ? 'Energy' : 'Battles'} per item = ${costUnit()} per run ÷ per run. "Also drops here" lists the rarest drops first.</div></div>` : ''}
    <div class="cols">
      ${I.usedIn[id] ? `<div class="panel"><h2>Used to craft</h2><ul class="also">${I.usedIn[id].map(({ r, count }) => `<li>${thingIcon(r.out, 'sm-icon')}<a href="${thingLink(r.out)}">${esc(thing(r.out).name)}</a> <span class="muted">needs ×${count} · ${esc(titleCase(r.facility))} Lv ${r.level}</span></li>`).join('')}</ul></div>` : ''}
      ${I.craftedBy[id] ? `<div class="panel"><h2>How to craft it</h2>${I.craftedBy[id].map((r) => recipeBlock(r)).join('')}</div>` : ''}
      ${first.length ? `<div class="panel"><h2>First-clear rewards</h2><ul class="also">${first.map((f) => { const m = stageInfo(f.mission); return `<li><a href="#/stage/${f.mission}">${esc(m.name)}</a> <span class="muted">×${f.count} · ${esc(stagePlace(m))}</span></li>`; }).join('')}</ul></div>` : ''}
    </div>`;
}
function recipeBlock(r) {
  return `<div class="small muted" style="margin:6px 0">${esc(titleCase(r.facility))} Lv ${r.level} · ${fmt(r.karma)} karma${r.outputCount > 1 ? ` · makes ${r.outputCount}` : ''}</div>
    <ul class="also">${r.materials.map((m) => `<li>${thingIcon(m.id, 'sm-icon')}<a href="${thingLink(m.id)}">${esc(thing(m.id).name)}</a> <span class="muted">×${m.count}</span></li>`).join('')}</ul>`;
}

// ---------- STAGE PAGE ----------
function viewStage(missionId) {
  const I = buildMatIndex();
  const m = DB.missions[missionId];
  if (!m) { $app.innerHTML = '<div class="empty">Stage not found. <a class="link" href="#/materials">Back to materials</a></div>'; return; }
  const drops = (I.byStage[missionId] || []).slice().sort((a, b) => a.chance - b.chance);
  $app.innerHTML = `
    <a href="#/materials" class="muted">← Materials</a>
    <section class="hero" style="margin-top:10px"><div><div class="muted">${esc(stagePlace(m))}</div><h1>${esc(m.name)}</h1>
      <div class="meta"><span>Energy <b>${m.energy ?? '—'}</b></span><span>Battles <b>${m.battles ?? '—'}</b></span><span>Material drops <b>${drops.length}</b></span>${m.areaType === 'vortex' ? '<span class="rtag r-vortex">vortex</span>' : ''}</div></div></section>
    <div class="panel"><h2>Drops (rarest first)</h2>${drops.length ? `<table><thead><tr><th>Material</th><th class="num">Drop chance</th><th class="num">Per run</th><th class="num">Energy per item</th><th></th></tr></thead><tbody>
      ${drops.map((d) => `<tr><td><a href="${thingLink(d.item)}" class="inline-item">${thingIcon(d.item, 'sm-icon')}<b>${esc(thing(d.item).name)}</b></a></td><td class="num">${d.chance}% ${rarityTag(d.chance)}</td><td class="num">${num2(d.perRun)}</td><td class="num">${num2(costPerItem({ ...d, mission: missionId }, 'energy'))}</td>
        <td>${(() => { const rows = I.drops[d.item] || []; const best = rows.reduce((b, x) => (costPerItem(x, 'energy') < costPerItem(b || {}, 'energy') ? x : b), null); return best && best.mission !== missionId ? `<span class="muted small">cheaper at <a href="#/stage/${best.mission}">${esc(stageInfo(best.mission).name)}</a></span>` : '<span class="rtag r-best">best place</span>'; })()}</td></tr>`).join('')}</tbody></table>` : '<div class="muted">No material drops listed for this stage.</div>'}</div>`;
}
