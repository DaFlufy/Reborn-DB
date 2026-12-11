'use strict';
// Personal tier lists: several saved lists, editable tiers (rows) and columns, drag-and-drop units.
// Loaded after app.js and team.js; saved in this browser's localStorage.

const MYTIER_KEY = 'rebornDb.tierLists.v1';
const TIER_COLORS = ['#ff5f6d', '#ffb547', '#ffe066', '#7ee08a', '#6cc6ff', '#b28dff', '#9aa0b4'];

function tierTabs(on) {
  return `<div class="tier-tabs"><a href="#/tiers" class="chip ${on === 'community' ? 'on' : ''}">Community tier list</a><a href="#/tiers/mine" class="chip ${on === 'mine' ? 'on' : ''}">My tier lists</a></div>`;
}

const MyTiers = {
  data: null,
  uid: () => Math.random().toString(36).slice(2, 9),
  load() {
    if (this.data) return this.data;
    this.data = store.get(MYTIER_KEY, null);
    if (!this.data || !this.data.lists || !Object.keys(this.data.lists).length) { this.data = { active: null, lists: {} }; this.create('My tier list'); }
    if (!this.data.lists[this.data.active]) this.data.active = Object.keys(this.data.lists)[0];
    return this.data;
  },
  save() { store.set(MYTIER_KEY, this.data); },
  get list() { return this.load().lists[this.data.active]; },
  create(name) {
    const id = this.uid();
    this.data.lists[id] = {
      name, created: Date.now(),
      tiers: ['S', 'A', 'B', 'C', 'D'].map((label, i) => ({ id: this.uid(), label, color: TIER_COLORS[i] })),
      cols: [{ id: this.uid(), label: 'All units' }],
      cells: {}, // "tierId|colId" -> [formId, ...]
    };
    this.data.active = id; this.save(); return id;
  },
};
const cellKey = (t, c) => `${t}|${c}`;
// Where a form is placed in the list (or null)
function findPlaced(list, formId) {
  for (const [k, arr] of Object.entries(list.cells)) { const i = arr.indexOf(formId); if (i >= 0) return { k, i }; }
  return null;
}
function removeForm(list, formId) { const at = findPlaced(list, formId); if (at) list.cells[at.k].splice(at.i, 1); }
// Put a form in a box, before (or after) another unit already there, or at the end
function placeInCell(list, formId, k, ref = null, after = false) {
  removeForm(list, formId);
  const arr = (list.cells[k] ||= []);
  const i = ref ? arr.indexOf(ref) : -1;
  if (i < 0) arr.push(formId); else arr.splice(after ? i + 1 : i, 0, formId);
}

const myt = { q: '', el: '', rar: '', hidePlaced: true, picked: null, limit: 120 };

function viewMyTiers() {
  MyTiers.load();
  $app.innerHTML = `${tierTabs('mine')}<h1>My tier lists</h1>
    <p class="muted">Drag units from the pool onto the list, between tiers, or back to the pool to remove them. You can also click a unit, then click a box to place it.
      Click any tier or column name to rename it. Everything is saved in this browser.</p>
    <div class="filters" id="mt-lists"></div>
    <div class="mt-layout"><div id="mt-board"></div>
      <aside class="panel mt-pool-panel"><div id="mt-info" class="mt-info" hidden></div><div class="mt-pool-filters" id="mt-pool-filters"></div><div id="mt-pool" class="mt-pool" data-pool="1"></div></aside></div>`;
  renderListBar(); renderBoard(); renderPoolFilters(); renderPool();
  // keep the pool sidebar just under the (sticky, wrapping) top bar
  const bar = document.querySelector('.topbar')?.offsetHeight || 60;
  document.documentElement.style.setProperty('--topbar-h', `${bar}px`);
}

function renderListBar() {
  const d = MyTiers.data, l = MyTiers.list;
  const names = Object.entries(d.lists).sort((a, b) => a[1].created - b[1].created);
  const placed = Object.values(l.cells).reduce((n, a) => n + a.length, 0);
  document.getElementById('mt-lists').innerHTML = `
    <select id="mt-sel" class="inp">${names.map(([id, x]) => `<option value="${id}" ${id === d.active ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
    <button class="chip" id="mt-new">+ New list</button><button class="chip" id="mt-ren">Rename</button><button class="chip" id="mt-dup">Duplicate</button>
    <button class="chip danger" id="mt-del">Delete</button><button class="chip" id="mt-clear">Empty this list</button>
    <button class="chip" id="mt-exp" title="Copy this list as text to back it up or share it">Export</button><button class="chip" id="mt-imp">Import</button>
    <span class="count">${placed} unit${placed === 1 ? '' : 's'} placed</span>`;
  const $ = (id) => document.getElementById(id);
  const redraw = () => { renderListBar(); renderBoard(); renderPool(); };
  $('mt-sel').onchange = (e) => { d.active = e.target.value; MyTiers.save(); myt.picked = null; redraw(); };
  $('mt-new').onclick = () => { const n = prompt('Name for the new tier list:', `Tier list ${names.length + 1}`); if (n?.trim()) { MyTiers.create(n.trim()); redraw(); } };
  $('mt-ren').onclick = () => { const n = prompt('Rename this tier list:', l.name); if (n?.trim()) { l.name = n.trim(); MyTiers.save(); renderListBar(); } };
  $('mt-dup').onclick = () => { const id = MyTiers.uid(); d.lists[id] = { ...JSON.parse(JSON.stringify(l)), name: `${l.name} (copy)`, created: Date.now() }; d.active = id; MyTiers.save(); redraw(); };
  $('mt-del').onclick = () => {
    if (!confirm(`Delete the tier list "${l.name}"? This can't be undone.`)) return;
    delete d.lists[d.active]; d.active = Object.keys(d.lists)[0]; if (!d.active) MyTiers.create('My tier list'); MyTiers.save(); redraw();
  };
  $('mt-clear').onclick = () => { if (confirm(`Take every unit off "${l.name}"? Tiers and columns stay.`)) { l.cells = {}; MyTiers.save(); redraw(); } };
  $('mt-exp').onclick = () => { const txt = JSON.stringify(l); navigator.clipboard?.writeText(txt).then(() => alert('Copied this tier list to the clipboard.'), () => prompt('Copy this text:', txt)) ?? prompt('Copy this text:', txt); };
  $('mt-imp').onclick = () => {
    const txt = prompt('Paste an exported tier list:'); if (!txt) return;
    try {
      const x = JSON.parse(txt);
      if (!Array.isArray(x.tiers) || !Array.isArray(x.cols) || typeof x.cells !== 'object') throw new Error();
      const cells = {};
      for (const [k, arr] of Object.entries(x.cells)) if (Array.isArray(arr)) cells[k] = arr.filter((id) => DB.formById[id]);
      const id = MyTiers.uid();
      d.lists[id] = { name: String(x.name || 'Imported list'), created: Date.now(), tiers: x.tiers.map((t) => ({ id: String(t.id), label: String(t.label), color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : '#9aa0b4' })),
        cols: x.cols.map((c) => ({ id: String(c.id), label: String(c.label) })), cells };
      d.active = id; MyTiers.save(); redraw();
    } catch { alert('That text isn\'t an exported tier list.'); }
  };
}

function unitChip(formId) {
  const x = DB.formById[formId]; if (!x) return '';
  const { unit, form } = x;
  return `<span class="mt-unit el-${unit.element}${myt.picked === formId ? ' picked' : ''}" draggable="true" data-form="${esc(formId)}" title="${esc(form.name)} (${rarityText(form.rarity)}) · drag to move, double-click to remove">
    ${thumbImg(unit, form, 'sm', form.name)}<span class="mt-rar">${rarityText(form.rarity)}</span></span>`;
}

function renderBoard() {
  const l = MyTiers.list;
  const multi = l.cols.length > 1;
  const head = `<div class="mt-row mt-head" style="--cols:${l.cols.length}"><div class="mt-corner"><button class="chip" id="mt-addtier">+ Tier</button><button class="chip" id="mt-addcol">+ Column</button></div>
    ${l.cols.map((c, ci) => `<div class="mt-colhead"><span class="mt-name" contenteditable="true" spellcheck="false" data-col="${c.id}">${esc(c.label)}</span>
      <span class="mt-tools">${ci > 0 ? `<button class="chip x" data-colmove="${ci}|-1" title="Move left">◀</button>` : ''}${ci < l.cols.length - 1 ? `<button class="chip x" data-colmove="${ci}|1" title="Move right">▶</button>` : ''}${multi ? `<button class="chip x" data-coldel="${ci}" title="Delete column">×</button>` : ''}</span></div>`).join('')}</div>`;
  const rows = l.tiers.map((t, ti) => `<div class="mt-row" style="--cols:${l.cols.length}">
    <div class="mt-label" style="--tc:${t.color}"><span class="mt-name" contenteditable="true" spellcheck="false" data-tier="${t.id}">${esc(t.label)}</span>
      <span class="mt-tools"><input type="color" value="${t.color}" data-tcolor="${ti}" title="Tier colour">${ti > 0 ? `<button class="chip x" data-tmove="${ti}|-1" title="Move up">▲</button>` : ''}${ti < l.tiers.length - 1 ? `<button class="chip x" data-tmove="${ti}|1" title="Move down">▼</button>` : ''}${l.tiers.length > 1 ? `<button class="chip x" data-tdel="${ti}" title="Delete tier">×</button>` : ''}</span></div>
    ${l.cols.map((c) => { const k = cellKey(t.id, c.id); return `<div class="mt-cell" data-cell="${k}">${(l.cells[k] || []).map(unitChip).join('')}</div>`; }).join('')}</div>`).join('');
  const board = document.getElementById('mt-board');
  board.innerHTML = `<div class="mt-board">${head}${rows}</div>`;
  bindBoard(board);
}

function renderPoolFilters() {
  document.getElementById('mt-pool-filters').innerHTML = `<b class="gold">Unit pool</b>
    <input type="search" id="mt-q" class="inp" placeholder="Search units…" value="${esc(myt.q)}">
    <select id="mt-el" class="inp"><option value="">Any element</option>${ELEMENTS.map((e) => `<option value="${e}" ${myt.el === e ? 'selected' : ''}>${titleCase(e)}</option>`).join('')}</select>
    <select id="mt-rar" class="inp" title="Which form of each unit the pool shows"><option value="">Highest form</option>${RARITIES.map((r) => `<option value="${r}" ${String(r) === myt.rar ? 'selected' : ''}>${rarityText(r)} forms</option>`).join('')}<option value="all" ${myt.rar === 'all' ? 'selected' : ''}>Every form</option></select>
    <label class="muted small"><input type="checkbox" id="mt-hide" ${myt.hidePlaced ? 'checked' : ''}> Hide units already placed</label>
    <span class="count" id="mt-count"></span>`;
  const $ = (id) => document.getElementById(id);
  $('mt-q').oninput = (e) => { myt.q = e.target.value; myt.limit = 120; renderPool(); };
  $('mt-el').onchange = (e) => { myt.el = e.target.value; myt.limit = 120; renderPool(); };
  $('mt-rar').onchange = (e) => { myt.rar = e.target.value; myt.limit = 120; renderPool(); };
  $('mt-hide').onchange = (e) => { myt.hidePlaced = e.target.checked; renderPool(); };
}

// Skills of the unit you clicked (shown at the top of the sidebar)
function renderPicked() {
  const box = document.getElementById('mt-info'); if (!box) return;
  const x = myt.picked && DB.formById[myt.picked];
  if (!x) { box.hidden = true; box.innerHTML = ''; return; }
  const { unit, form: f } = x;
  const lines = (sk) => (sk.text?.length ? sk.text.map(esc) : (sk.effects || []).map(describeEffect)).map((l) => `<li>${l}</li>`).join('');
  const skill = (cls, kind, sk) => sk ? `<div class="skill ${cls}"><div><span class="kind">${kind}</span><span class="title">${esc(sk.name || '')}</span></div><ul>${lines(sk)}</ul></div>` : '';
  const burst = (k) => {
    const b = f.bursts?.[k]; if (!b) return '';
    const h = hitsOf(b.attacks);
    return `<div class="skill ${k}"><div><span class="kind">${BURST_LABEL[k]}</span><span class="title">${esc(b.name || '')}</span></div>
      ${b.description ? `<div class="desc">${esc(b.description)}</div>` : ''}
      <details${b.description ? '' : ' open'}><summary>Effects</summary><ul>${(b.effects || []).map((e) => `<li>${describeEffect(e)}</li>`).join('')}</ul></details>
      <div class="facts"><span class="fact">${b.cost ?? '—'} BC</span>${h ? `<span class="fact">${h.hits} hits</span>${h.move ? `<span class="fact">${esc(h.move)}</span>` : ''}` : ''}</div></div>`;
  };
  box.hidden = false;
  box.innerHTML = `<div class="mt-info-head">${thumbImg(unit, f, 'sm')}<div><a class="res-name" href="#/unit/${encodeURIComponent(unit.id)}/${encodeURIComponent(f.id)}">${esc(f.name)}</a>
      <div class="muted small">${rarityText(f.rarity)} · <span class="elem el-${unit.element}">${unit.element}</span></div></div>
      <button class="chip x" id="mt-info-x" title="Deselect">×</button></div>
    <div class="mt-info-body">${skill('ls', 'LS', f.leaderSkill)}${skill('es', 'ES', f.extraSkill)}${['bb', 'sbb', 'ubb'].map(burst).join('')}
      ${!f.leaderSkill && !f.extraSkill && !f.bursts ? '<div class="muted">This form has no skills.</div>' : ''}</div>
    <div class="muted small">Click a box to place it · double-click a placed unit to remove it</div>`;
  document.getElementById('mt-info-x').onclick = () => { myt.picked = null; renderBoard(); renderPool(); };
}

function renderPool() {
  renderPicked();
  const l = MyTiers.list, placed = new Set(Object.values(l.cells).flat());
  const q = myt.q.trim().toLowerCase();
  const forms = [];
  for (const u of DB.units) {
    if (myt.el && u.element !== myt.el) continue;
    if (q && !`${u.name} ${u.forms.map((f) => f.name).join(' ')}`.toLowerCase().includes(q)) continue;
    const fs = myt.rar === 'all' ? u.forms : myt.rar ? u.forms.filter((f) => rarityNum(f.rarity) === rarityNum(myt.rar)) : [finalForm(u)];
    for (const f of fs) if (!(myt.hidePlaced && placed.has(f.id))) forms.push(f.id);
  }
  document.getElementById('mt-count').textContent = `${forms.length} units`;
  document.getElementById('mt-pool').innerHTML = (forms.slice(0, myt.limit).map(unitChip).join('') || '<span class="muted">No units match.</span>') +
    (forms.length > myt.limit ? `<button class="chip" id="mt-more">Show ${Math.min(240, forms.length - myt.limit)} more</button>` : '');
  document.getElementById('mt-more')?.addEventListener('click', () => { myt.limit += 240; renderPool(); });
}

// ---------- editing + drag and drop ----------
function bindBoard(board) {
  const l = MyTiers.list;
  const save = () => { MyTiers.save(); };
  const redraw = () => { MyTiers.save(); renderBoard(); renderPool(); renderListBar(); };
  board.querySelector('#mt-addtier').onclick = () => { l.tiers.push({ id: MyTiers.uid(), label: 'New', color: TIER_COLORS[l.tiers.length % TIER_COLORS.length] }); redraw(); };
  board.querySelector('#mt-addcol').onclick = () => { l.cols.push({ id: MyTiers.uid(), label: `Column ${l.cols.length + 1}` }); redraw(); };
  // rename tiers / columns in place
  board.querySelectorAll('.mt-name').forEach((el) => {
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } });
    el.addEventListener('blur', () => {
      const v = el.textContent.trim().slice(0, 40);
      const item = el.dataset.tier ? l.tiers.find((t) => t.id === el.dataset.tier) : l.cols.find((c) => c.id === el.dataset.col);
      if (!v) { el.textContent = item.label; return; }
      item.label = v; save();
    });
  });
  board.addEventListener('input', (e) => { const i = e.target.dataset.tcolor; if (i != null) { l.tiers[+i].color = e.target.value; e.target.closest('.mt-label').style.setProperty('--tc', e.target.value); save(); } });
  board.addEventListener('click', (e) => {
    const b = e.target.closest('button'); const d = b?.dataset || {};
    if (d.tmove) { const [i, s] = d.tmove.split('|').map(Number); [l.tiers[i], l.tiers[i + s]] = [l.tiers[i + s], l.tiers[i]]; redraw(); return; }
    if (d.colmove) { const [i, s] = d.colmove.split('|').map(Number); [l.cols[i], l.cols[i + s]] = [l.cols[i + s], l.cols[i]]; redraw(); return; }
    if (d.tdel) {
      const t = l.tiers[+d.tdel]; const n = l.cols.reduce((x, c) => x + (l.cells[cellKey(t.id, c.id)]?.length || 0), 0);
      if (n && !confirm(`Delete tier "${t.label}"? Its ${n} unit${n === 1 ? '' : 's'} go back to the pool.`)) return;
      l.cols.forEach((c) => delete l.cells[cellKey(t.id, c.id)]); l.tiers.splice(+d.tdel, 1); redraw(); return;
    }
    if (d.coldel) {
      const c = l.cols[+d.coldel]; const n = l.tiers.reduce((x, t) => x + (l.cells[cellKey(t.id, c.id)]?.length || 0), 0);
      if (n && !confirm(`Delete column "${c.label}"? Its ${n} unit${n === 1 ? '' : 's'} go back to the pool.`)) return;
      l.tiers.forEach((t) => delete l.cells[cellKey(t.id, c.id)]); l.cols.splice(+d.coldel, 1); redraw(); return;
    }
    // click-to-place: click a unit to pick it up, then click a box
    const cell = e.target.closest('.mt-cell'), chip = e.target.closest('.mt-unit');
    if (myt.picked && cell) { placeInCell(l, myt.picked, cell.dataset.cell, chip && chip.dataset.form !== myt.picked ? chip.dataset.form : null); myt.picked = null; redraw(); return; }
    if (chip) { myt.picked = myt.picked === chip.dataset.form ? null : chip.dataset.form; renderBoard(); renderPool(); }
  });
  board.addEventListener('dblclick', (e) => { const chip = e.target.closest('.mt-unit'); if (chip) { removeForm(l, chip.dataset.form); myt.picked = null; redraw(); } });
}

// Drag and drop works across the board and the pool, so it's bound once on the page container.
let mtDrag = null;
document.addEventListener('dragstart', (e) => {
  const chip = e.target.closest?.('.mt-unit'); if (!chip) return;
  mtDrag = chip.dataset.form; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', mtDrag);
  chip.classList.add('dragging');
});
document.addEventListener('dragend', (e) => { e.target.closest?.('.mt-unit')?.classList.remove('dragging'); document.querySelectorAll('.drop-over').forEach((x) => x.classList.remove('drop-over')); mtDrag = null; });
document.addEventListener('dragover', (e) => {
  if (!mtDrag) return;
  const zone = e.target.closest?.('.mt-cell, [data-pool]'); if (!zone) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  document.querySelectorAll('.drop-over').forEach((x) => x !== zone && x.classList.remove('drop-over')); zone.classList.add('drop-over');
});
document.addEventListener('drop', (e) => {
  if (!mtDrag) return;
  const zone = e.target.closest?.('.mt-cell, [data-pool]'); if (!zone) return;
  e.preventDefault();
  const l = MyTiers.list;
  if (zone.dataset.pool) removeForm(l, mtDrag);
  else {
    const over = e.target.closest('.mt-unit');
    const ref = over && over.dataset.form !== mtDrag ? over.dataset.form : null;
    const after = ref ? e.clientX > over.getBoundingClientRect().left + over.offsetWidth / 2 : false;
    if (over && !ref) { mtDrag = null; return; } // dropped on itself
    placeInCell(l, mtDrag, zone.dataset.cell, ref, after);
  }
  mtDrag = null; myt.picked = null;
  MyTiers.save(); renderBoard(); renderPool(); renderListBar();
});
// Pool clicks: pick up a unit for click-to-place, or drop a picked one back
document.addEventListener('click', (e) => {
  const pool = e.target.closest?.('[data-pool]'); if (!pool) return;
  const chip = e.target.closest('.mt-unit');
  if (chip) { myt.picked = myt.picked === chip.dataset.form ? null : chip.dataset.form; renderBoard(); renderPool(); }
  else if (myt.picked && findPlaced(MyTiers.list, myt.picked)) { removeForm(MyTiers.list, myt.picked); myt.picked = null; MyTiers.save(); renderBoard(); renderPool(); renderListBar(); }
});
