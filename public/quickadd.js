'use strict';
// My Collection quick-add: type a unit name (optionally with a rarity) and press Enter to mark it owned,
// or paste a whole list. Loaded after app.js; renders into #qa on the collection page.

const qa = { sel: 0, recent: [], results: [] };

// "lovely alice", "alice 7", "alice omni", "7* alice" -> matching forms, best first
function qaSearch(text, limit = 8) {
  const words = text.toLowerCase().replace(/★/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  let rar = null;
  const terms = words.filter((w) => {
    const m = w.match(/^(omni|o|[1-7])\*?$/);
    if (m && words.length > 1) { rar = m[1] === 'o' || m[1] === 'omni' ? 8 : +m[1]; return false; }
    return true;
  });
  const q = terms.join(' ');
  const out = [];
  for (const u of DB.units) {
    if (u.stackable && cstate.fodder === 'hide') continue;
    for (const f of u.forms) {
      if (rar && rarityNum(f.rarity) !== rar) continue;
      const fn = f.name.toLowerCase(), hay = `${fn} ${u.name.toLowerCase()}`;
      if (!terms.every((t) => hay.includes(t))) continue;
      const score = (fn === q ? 1000 : 0) + (fn.startsWith(q) ? 300 : 0) + (u.name.toLowerCase() === q ? 200 : 0)
        + (DB.obtainable.has(f.id) ? 50 : 0) + rarityNum(f.rarity);
      out.push({ u, f, score });
    }
  }
  return out.sort((a, b) => b.score - a.score || a.f.name.localeCompare(b.f.name)).slice(0, limit);
}

function renderQuickAdd() {
  const box = document.getElementById('qa'); if (!box) return;
  box.innerHTML = `
    <div class="qa-row"><b class="gold">Quick add</b>
      <div class="qa-box"><input id="qa-in" class="inp" autocomplete="off" spellcheck="false" placeholder="Type a unit, e.g. &quot;lovely alice&quot; or &quot;alice 7&quot;, then press Enter">
        <div id="qa-sug" class="qa-sug" hidden></div></div>
      <button class="chip" id="qa-paste-btn">Paste a list</button></div>
    <div id="qa-recent" class="qa-recent"></div>
    <div id="qa-paste" class="qa-paste" hidden>
      <textarea id="qa-text" class="inp" rows="6" placeholder="One unit per line, for example:&#10;Lovely Princess Alice&#10;Agni 6&#10;Vargas omni"></textarea>
      <div class="qa-row"><button class="chip on" id="qa-go">Mark these as owned</button><span class="muted small">Add a rarity (3–7 or omni) when a name has several forms.</span></div>
      <div id="qa-res" class="small"></div></div>`;
  const inp = document.getElementById('qa-in'), sug = document.getElementById('qa-sug');
  const show = () => {
    qa.results = qaSearch(inp.value); qa.sel = Math.min(qa.sel, Math.max(0, qa.results.length - 1));
    sug.hidden = !inp.value.trim();
    sug.innerHTML = qa.results.map(({ u, f }, i) => `<div class="qa-opt${i === qa.sel ? ' sel' : ''}${Collection.has(f.id) ? ' have' : ''}" data-i="${i}">
      ${thumbImg(u, f, 'sm')}<span class="qa-name">${esc(f.name)}<span class="muted small"> · ${rarityText(f.rarity)} · ${esc(u.element)}${DB.obtainable.has(f.id) ? '' : ' · no known source'}</span></span>
      <span class="qa-state">${Collection.has(f.id) ? '✓ owned' : 'Enter to add'}</span></div>`).join('') || '<div class="qa-opt muted">No unit matches.</div>';
  };
  inp.addEventListener('input', () => { qa.sel = 0; show(); });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); qa.sel = (qa.sel + (e.key === 'ArrowDown' ? 1 : -1) + qa.results.length) % Math.max(1, qa.results.length); show(); }
    else if (e.key === 'Enter') { e.preventDefault(); const r = qa.results[qa.sel]; if (r) { qaMark(r.f.id); inp.value = ''; qa.sel = 0; show(); } }
    else if (e.key === 'Escape') { inp.value = ''; show(); }
  });
  sug.addEventListener('mousedown', (e) => { // mousedown so the input keeps focus
    const o = e.target.closest('[data-i]'); if (!o) return;
    e.preventDefault(); qaMark(qa.results[+o.dataset.i].f.id); inp.value = ''; show();
  });
  inp.addEventListener('blur', () => setTimeout(() => (sug.hidden = true), 150));
  inp.addEventListener('focus', () => { if (inp.value.trim()) show(); });
  document.getElementById('qa-paste-btn').onclick = () => { const p = document.getElementById('qa-paste'); p.hidden = !p.hidden; if (!p.hidden) document.getElementById('qa-text').focus(); };
  document.getElementById('qa-go').onclick = qaPaste;
  document.getElementById('qa-recent').addEventListener('click', (e) => {
    const b = e.target.closest('[data-undo]'); if (!b) return;
    Collection.owned.delete(b.dataset.undo); Collection.save();
    qa.recent = qa.recent.filter((x) => x.id !== b.dataset.undo); qaRefresh();
  });
  renderRecent();
}

// Mark one form owned (never un-marks) and remember it for Undo
function qaMark(formId) {
  const already = Collection.has(formId);
  if (!already) { Collection.owned.add(formId); Collection.save(); }
  qa.recent = [{ id: formId, already }, ...qa.recent.filter((x) => x.id !== formId)].slice(0, 12);
  qaRefresh();
}
function qaRefresh() { renderRecent(); renderCollectionSummary(); renderCollectionList(); }
function renderRecent() {
  const el = document.getElementById('qa-recent'); if (!el) return;
  el.innerHTML = qa.recent.map(({ id, already }) => {
    const x = DB.formById[id]; if (!x) return '';
    return `<span class="qa-chip${already ? ' dup' : ''}">${already ? 'Already owned' : '✓'} ${esc(x.form.name)} <span class="muted">${rarityText(x.form.rarity)}</span>${already ? '' : ` <button class="chip x" data-undo="${esc(id)}" title="Undo">↶</button>`}</span>`;
  }).join('');
}

// Paste a list: one unit per line. Only clear matches are marked; the rest are listed so you can fix them.
function qaPaste() {
  const lines = document.getElementById('qa-text').value.split(/\r?\n/).map((l) => l.replace(/^[-*•\d.)\s]+(?=\D)/, '').trim()).filter(Boolean);
  const marked = [], dup = [], none = [], unclear = [];
  for (const line of lines) {
    const all = qaSearch(line, 50);
    const exact = all.filter((r) => r.f.name.toLowerCase() === line.toLowerCase());
    const pick = exact.length === 1 ? exact[0] : all.length === 1 ? all[0] : null;
    if (pick) { (Collection.has(pick.f.id) ? dup : marked).push(pick.f); if (!Collection.has(pick.f.id)) Collection.owned.add(pick.f.id); }
    else if (!all.length) none.push(line);
    else unclear.push(`${line} (${all.length} matches: ${all.slice(0, 4).map((r) => `${r.f.name} ${rarityText(r.f.rarity)}`).join(', ')}${all.length > 4 ? '…' : ''})`);
  }
  Collection.save();
  marked.forEach((f) => (qa.recent = [{ id: f.id, already: false }, ...qa.recent.filter((x) => x.id !== f.id)]));
  qa.recent = qa.recent.slice(0, 12);
  document.getElementById('qa-res').innerHTML = `
    <div class="up">Marked ${marked.length} as owned${marked.length ? `: ${marked.map((f) => esc(f.name)).join(', ')}` : ''}.</div>
    ${dup.length ? `<div class="muted">Already owned: ${dup.map((f) => esc(f.name)).join(', ')}.</div>` : ''}
    ${unclear.length ? `<div class="warn">Need a rarity or fuller name: ${unclear.map(esc).join('; ')}.</div>` : ''}
    ${none.length ? `<div class="down">No match: ${none.map(esc).join(', ')}.</div>` : ''}`;
  // keep only the lines that still need fixing in the box
  document.getElementById('qa-text').value = [...unclear.map((x) => x.replace(/ \(\d+ matches.*$/, '')), ...none].join('\n');
  qaRefresh();
}
