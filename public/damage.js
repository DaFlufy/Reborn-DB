// ---------- Damage calculator ----------
// Brave Frontier's damage formula as written on the Brave Frontier Wiki's "Damage" page (bravefrontierglobal.fandom.com/wiki/Damage,
// CC BY-SA), from the original game. Reborn may differ; numbers here are for checking against your own runs.
//   Total ATK  = floor((base ATK + flat ATK) × (1 + LS + spheres + ES + item buffs + BB/SBB buff + UBB buff + status + BB mod [+ BB ATK]
//                + 100% in Overdrive)), max 99,999
//   Damage     = Total ATK + DEF × DEF→ATK + REC × REC→ATK + HP × HP→ATK − enemy DEF / 3 (0 with DEF ignore)
//   Crit       = × (1 + random 50–60% + crit damage buffs), at most ×7; no crit: × random 0.9–1.0
//               then + Total ATK / random 25–32
//   Weakness   = × (1 + 50% + elemental weakness buffs); attacking only the element the enemy resists: × 0.5
//   Spark      = floor(× (1 + 50% + spark damage buffs)), per hit that sparks
//   Mitigation = × (1 − mitigation); guarding × (0.5 − guard bonuses)
//   Each hit   = max(1, damage × that hit's share of the attack)
const DC_KEY = 'rebornDb.damage.v1';
const DC_DEFAULT = {
  slot: 0, form: '', type: 'Lord', imp: true, kind: 'sbb', part: 0,
  atk: '', def: '', rec: '', hp: '',
  ls: 0, es: 0, sph: 0, item: 0, bbBuff: 0, ubbBuff: 0, status: 0, bbAtk: 0, od: false,
  defConv: 0, recConv: 0, hpConv: 0,
  crit: 'no', critBuff: 0, elem: 'neutral', elemBuff: 0, spark: 'all', sparkBuff: 0,
  eDef: 0, defIgnore: false, mit: 0, guard: false, guardBonus: 0, team: {},
};
const dc = (() => { try { return { ...DC_DEFAULT, ...JSON.parse(localStorage.getItem(DC_KEY)) }; } catch { return { ...DC_DEFAULT }; } })();
const dcSave = () => { try { localStorage.setItem(DC_KEY, JSON.stringify(dc)); } catch {} };
const DC_KINDS = { normal: 'Normal attack', bb: 'BB', sbb: 'SBB', ubb: 'UBB' };
const DC_BUFFS = { 'buff.atk': 'atk', 'buff.bb_atk': 'bbAtk', 'buff.crit_dmg': 'critBuff', 'buff.spark_dmg': 'sparkBuff', 'buff.elem_weak_dmg': 'elemBuff' };

// The attacker: a Team Builder slot (slot >= 0) or any unit picked by name (slot -1)
function dcAttacker() {
  if (dc.slot >= 0 && Team.slots[dc.slot]) { const s = Team.slots[dc.slot]; return { form: s.form, type: s.type, imp: s.imp, team: true }; }
  if (dc.form && DB.formById[dc.form]) return { form: dc.form, type: dc.type, imp: dc.imp, team: false };
  return null;
}
// One attack of the chosen burst: modifier, flat ATK and each hit's share
function dcAttack(form) {
  const b = dc.kind === 'normal' ? null : form.bursts?.[dc.kind];
  const attacks = dc.kind === 'normal' ? (form.normalAttack ? [form.normalAttack] : []) : b?.attacks || [];
  const fx = (b?.effects || []).filter((e) => e.id.startsWith('attack.'));
  return attacks.map((a, j) => {
    const e = fx[j] || fx[fx.length - 1];
    const dist = a.damageDistribution?.length ? a.damageDistribution : (a.hitFrames || [0]).map(() => 100 / (a.hitFrames?.length || 1));
    return { mod: dc.kind === 'normal' ? 0 : +e?.value || 0, flat: dc.kind === 'normal' ? 0 : +e?.flatAtk || 0, dist, aoe: dc.kind === 'normal' ? false : e?.target === 'enemies' && e?.id !== 'attack.random', random: e?.id === 'attack.random' };
  });
}
// Passive crit / spark / weakness / BB ATK bonuses for a Team Builder slot: both leader skills, its Extra Skill and spheres
function dcPassives(i) {
  const out = { critBuff: 0, sparkBuff: 0, elemBuff: 0, bbAtk: 0 };
  const s = Team.slots[i]; if (!s) return out;
  const { unit } = DB.formById[s.form];
  const add = (effects, own) => (effects || []).forEach((e) => {
    const k = DC_BUFFS[e.id]; if (!k || k === 'atk') return;
    if (e.target === 'self' && !own) return;
    if (e.element && e.element !== unit.element) return;
    out[k] += (+e.value || 0) * 100;
  });
  [0, 5].forEach((j) => Team.slots[j] && add(DB.formById[Team.slots[j].form].form.leaderSkill?.effects, j === i));
  add(DB.formById[s.form].form.extraSkill?.effects, true);
  s.sph.forEach((id) => id && add(DB.sphereById[id]?.effects, true));
  return out;
}
// Party buffs every Team Builder unit's BB / SBB / UBB can give, to tick on and off
function dcTeamBuffs() {
  const rows = [], seen = new Set();
  const who = dcAttacker(), atkEl = who && DB.formById[who.form].unit.element;
  Team.slots.forEach((s, i) => {
    if (!s) return;
    const { form } = DB.formById[s.form];
    for (const kind of ['bb', 'sbb', 'ubb']) for (const e of form.bursts?.[kind]?.effects || []) {
      const k = DC_BUFFS[e.id]; if (!k || (e.target !== 'party' && !(e.target === 'self' && i === dc.slot))) continue;
      if (e.element && atkEl && e.element !== atkEl) continue; // element-only buffs that don't reach this attacker
      const key = `${i}:${kind}:${e.id}`; if (seen.has(key)) continue; seen.add(key);
      rows.push({ key, who: form.name, el: e.element, kind, k, v: (+e.value || 0) * 100, ubb: kind === 'ubb' });
    }
  });
  return rows;
}

function dcCalc() {
  const who = dcAttacker(); if (!who) return null;
  const { unit, form } = DB.formById[who.form];
  const adj = typeAdj(form, who.type);
  const statOf = (k) => (form.stats?.max?.[k] || 0) + adj[STATS4.indexOf(k)] + (who.imp ? form.impCaps?.[k] || 0 : 0);
  let tb = null;
  if (who.team) { try { tb = slotStats(dc.slot, collectBoosts()); } catch {} }
  const num = (v, d) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
  const base = num(dc.atk, tb ? tb.rows[1].base : statOf('atk'));
  const tot = (k) => (tb ? tb.rows[STATS4.indexOf(k)].total : statOf(k));
  const def = num(dc.def, tot('def')), rec = num(dc.rec, tot('rec')), hp = num(dc.hp, tot('hp'));
  // team buffs: same-type BB/SBB buffs don't stack (highest), UBB buffs stack on top
  const tbuff = { atk: [0, 0], bbAtk: [0, 0], critBuff: [0, 0], sparkBuff: [0, 0], elemBuff: [0, 0] };
  for (const r of dcTeamBuffs()) if (dc.team[r.key]) { const j = r.ubb ? 1 : 0; tbuff[r.k][j] = Math.max(tbuff[r.k][j], r.v); }
  const isBB = dc.kind !== 'normal';
  const atkPct = dc.ls + dc.es + dc.sph + dc.item + dc.status + dc.bbBuff + dc.ubbBuff + tbuff.atk[0] + tbuff.atk[1] + (dc.od ? 100 : 0);
  const bbAtk = isBB ? dc.bbAtk + tbuff.bbAtk[0] + tbuff.bbAtk[1] : 0;
  const crit = dc.critBuff + tbuff.critBuff[0] + tbuff.critBuff[1];
  const spark = dc.sparkBuff + tbuff.sparkBuff[0] + tbuff.sparkBuff[1];
  const elem = dc.elemBuff + tbuff.elemBuff[0] + tbuff.elemBuff[1];
  const attacks = dcAttack(form);
  const parts = attacks.map((a) => {
    const mult = 1 + atkPct / 100 + a.mod + bbAtk / 100;
    const totalAtk = Math.min(99999, Math.floor((base + a.flat) * mult));
    const conv = def * dc.defConv / 100 + rec * dc.recConv / 100 + hp * dc.hpConv / 100;
    const defCut = dc.defIgnore ? 0 : dc.eDef / 3;
    const d0 = Math.max(0, totalAtk + conv - defCut);
    // [low, average, high] for the random rolls
    const critM = dc.crit === 'yes' ? [0.5, 0.55, 0.6].map((r) => Math.min(7, 1 + r + crit / 100)) : [0.9, 0.95, 1];
    const bonus = [32, 28.5, 25].map((r) => totalAtk / r);
    const elemM = dc.elem === 'weak' ? 1 + 0.5 + elem / 100 : dc.elem === 'resist' ? 0.5 : 1;
    const sparkM = 1 + 0.5 + spark / 100;
    const after = [0, 1, 2].map((r) => (d0 * critM[r] * elemM + bonus[r]));
    const guardM = dc.guard ? Math.max(0, 0.5 - dc.guardBonus / 100) : 1;
    const mitM = 1 - Math.min(100, dc.mit) / 100;
    const hits = a.dist.map((pctHit, h) => {
      const sp = dc.spark === 'all' || (dc.spark === 'none' ? false : h < +dc.spark);
      return [0, 1, 2].map((r) => {
        let x = after[r];
        if (sp) x = Math.floor(x * sparkM);
        return Math.max(1, Math.floor(x * mitM * guardM * pctHit / 100));
      }).concat(sp);
    });
    const total = [0, 1, 2].map((r) => hits.reduce((n, h) => n + h[r], 0));
    return { a, mult, totalAtk, conv, defCut, d0, critM, bonus, elemM, sparkM, after, mitM, guardM, hits, total };
  });
  return { unit, form, who, base, def, rec, hp, atkPct, bbAtk, crit, spark, elem, tbuff, parts, tb };
}

function viewDamage() {
  ensureTeam();
  const opts = Team.slots.map((s, i) => s ? `<option value="${i}" ${dc.slot === i ? 'selected' : ''}>${ROLES[i]}: ${esc(DB.formById[s.form].form.name)}</option>` : '').join('');
  const formName = dc.form && DB.formById[dc.form] ? DB.formById[dc.form].form.name : '';
  $app.innerHTML = `
    <h1>Damage calculator</h1>
    <p class="muted">Brave Frontier's damage formula, step by step, from the <a class="link" href="https://bravefrontierglobal.fandom.com/wiki/Damage" target="_blank" rel="noopener">Brave Frontier Wiki</a> (original game; Reborn may differ). Leave a stat box empty to use the unit's listed stat. Percentages are typed as percent (50 = +50%).</p>
    <div class="cols">
      <div>
        <div class="panel"><h2>Attacker</h2>
          <div class="dc-grid">
            <label>Unit<select id="dc-slot" class="inp"><option value="-1" ${dc.slot < 0 ? 'selected' : ''}>Any unit (pick below)</option>${opts}</select></label>
            <label id="dc-pick-l" ${dc.slot >= 0 && Team.slots[dc.slot] ? 'hidden' : ''}>Unit name<input id="dc-pick" class="inp" list="dc-forms" placeholder="Type a unit name" value="${esc(formName)}"></label>
            <label id="dc-type-l" ${dc.slot >= 0 && Team.slots[dc.slot] ? 'hidden' : ''}>Type<select id="dc-type" class="inp">${UNIT_TYPES.map((t) => `<option ${t === dc.type ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
            <label id="dc-imp-l" class="dc-check" ${dc.slot >= 0 && Team.slots[dc.slot] ? 'hidden' : ''}><input type="checkbox" id="dc-imp" ${dc.imp ? 'checked' : ''}> Max imps</label>
            <label>Attack<select id="dc-kind" class="inp">${Object.entries(DC_KINDS).map(([k, l]) => `<option value="${k}" ${dc.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          </div>
          <datalist id="dc-forms">${DB.units.flatMap((u) => u.forms.map((f) => `<option value="${esc(f.name)}"></option>`)).join('')}</datalist>
          <div class="dc-grid" style="margin-top:8px">
            ${dcNum('atk', 'Base ATK', 'With imps and type; no leader skill or spheres', true)}
            ${dcNum('def', 'DEF (for DEF→ATK)', 'Total DEF', true)}
            ${dcNum('rec', 'REC (for REC→ATK)', 'Total REC', true)}
            ${dcNum('hp', 'HP (for HP→ATK)', 'Max HP', true)}
          </div>
        </div>
        <div class="panel"><h2>ATK boosts (%)</h2>
          <div class="dc-grid">
            ${dcNum('ls', 'Leader skills')}${dcNum('es', 'Extra Skill')}${dcNum('sph', 'Spheres')}${dcNum('item', 'Item buffs')}
            ${dcNum('bbBuff', 'BB/SBB ATK buff')}${dcNum('ubbBuff', 'UBB ATK buff')}${dcNum('status', 'Status (Injury −50)')}${dcNum('bbAtk', 'BB ATK % (BB only)')}
            <label class="dc-check"><input type="checkbox" id="dc-od" ${dc.od ? 'checked' : ''}> Overdrive (+100%)</label>
          </div>
          <div class="dc-grid" style="margin-top:8px">${dcNum('defConv', 'DEF → ATK')}${dcNum('recConv', 'REC → ATK')}${dcNum('hpConv', 'HP → ATK')}</div>
          <div id="dc-fill" style="margin-top:8px"></div>
        </div>
        <div class="panel"><h2>Crit, element and spark</h2>
          <div class="dc-grid">
            <label>Critical hit<select id="dc-crit" class="inp"><option value="no" ${dc.crit === 'no' ? 'selected' : ''}>No</option><option value="yes" ${dc.crit === 'yes' ? 'selected' : ''}>Yes</option></select></label>
            ${dcNum('critBuff', 'Crit damage buffs %')}
            <label>Element<select id="dc-elem" class="inp"><option value="neutral" ${dc.elem === 'neutral' ? 'selected' : ''}>Neutral</option><option value="weak" ${dc.elem === 'weak' ? 'selected' : ''}>Enemy is weak to it</option><option value="resist" ${dc.elem === 'resist' ? 'selected' : ''}>Enemy resists it</option></select></label>
            ${dcNum('elemBuff', 'Weakness damage buffs %')}
            <label>Hits that spark<select id="dc-spark" class="inp"><option value="all" ${dc.spark === 'all' ? 'selected' : ''}>All</option><option value="none" ${dc.spark === 'none' ? 'selected' : ''}>None</option>${Array.from({ length: 60 }, (_, k) => k + 1).map((k) => `<option value="${k}" ${String(dc.spark) === String(k) ? 'selected' : ''}>First ${k}</option>`).join('')}</select></label>
            ${dcNum('sparkBuff', 'Spark damage buffs %')}
          </div>
        </div>
        <div class="panel"><h2>Team buffs</h2><div id="dc-team" class="small"></div></div>
        <div class="panel"><h2>Enemy</h2>
          <div class="dc-grid">
            ${dcNum('eDef', 'Enemy DEF')}<label class="dc-check"><input type="checkbox" id="dc-defIgnore" ${dc.defIgnore ? 'checked' : ''}> DEF ignore</label>
            ${dcNum('mit', 'Damage mitigation %')}<label class="dc-check"><input type="checkbox" id="dc-guard" ${dc.guard ? 'checked' : ''}> Guarding</label>${dcNum('guardBonus', 'Guard bonus %')}
          </div>
        </div>
      </div>
      <div><div class="panel dc-out" id="dc-out"></div></div>
    </div>`;
  const re = () => { dcSave(); dcRender(); };
  document.getElementById('dc-slot').onchange = (e) => { dc.slot = +e.target.value; dc.atk = dc.def = dc.rec = dc.hp = ''; dc.team = {}; dcSave(); viewDamage(); };
  document.getElementById('dc-pick').onchange = (e) => {
    const v = e.target.value.trim().toLowerCase();
    const hit = DB.units.flatMap((u) => u.forms).find((f) => f.name.toLowerCase() === v);
    if (hit) { dc.form = hit.id; dc.atk = dc.def = dc.rec = dc.hp = ''; re(); }
  };
  document.getElementById('dc-type').onchange = (e) => { dc.type = e.target.value; re(); };
  document.getElementById('dc-imp').onchange = (e) => { dc.imp = e.target.checked; re(); };
  document.getElementById('dc-kind').onchange = (e) => { dc.kind = e.target.value; re(); };
  for (const k of ['crit', 'elem', 'spark']) document.getElementById(`dc-${k}`).onchange = (e) => { dc[k] = e.target.value; re(); };
  for (const k of ['od', 'defIgnore', 'guard']) document.getElementById(`dc-${k}`).onchange = (e) => { dc[k] = e.target.checked; re(); };
  document.querySelectorAll('[data-dc]').forEach((el) => (el.oninput = () => {
    const k = el.dataset.dc, v = el.value.trim();
    dc[k] = el.dataset.blank ? (v === '' ? '' : +v || 0) : +v || 0; re();
  }));
  dcRender();
}
function dcNum(k, label, hint = '', blank = false) {
  return `<label title="${esc(hint)}">${esc(label)}<input class="inp" type="number" inputmode="decimal" step="any" data-dc="${k}" ${blank ? 'data-blank="1"' : ''} value="${dc[k] === '' ? '' : dc[k]}"></label>`;
}

function dcRender() {
  const out = document.getElementById('dc-out'); if (!out) return;
  const r = dcCalc();
  // placeholders show the stats used when a box is empty
  for (const k of ['atk', 'def', 'rec', 'hp']) { const el = document.querySelector(`[data-dc="${k}"]`); if (el && r) el.placeholder = fmt(Math.round(r[k === 'atk' ? 'base' : k])); }
  // team buff checkboxes
  const tEl = document.getElementById('dc-team');
  const rows = dcTeamBuffs();
  tEl.innerHTML = rows.length ? `<div class="muted" style="margin-bottom:6px">Tick buffs that are active. Same-type BB/SBB buffs don't stack (the highest counts); UBB buffs add on top.</div>` + rows.map((b) => `<label class="dc-check" style="display:flex"><input type="checkbox" data-tb="${esc(b.key)}" ${dc.team[b.key] ? 'checked' : ''}> <span>${esc(b.who)} <span class="muted">${b.kind.toUpperCase()}</span>: ${({ atk: 'ATK', bbAtk: 'BB ATK', critBuff: 'crit damage', sparkBuff: 'spark damage', elemBuff: 'weakness damage' })[b.k]}${b.el ? ` (${b.el})` : ''} +${Math.round(b.v)}%</span></label>`).join('')
    : '<span class="muted">Put units in <a class="link" href="#/team">Team Builder</a> to pick from their BB, SBB and UBB buffs.</span>';
  tEl.querySelectorAll('[data-tb]').forEach((el) => (el.onchange = () => { if (el.checked) dc.team[el.dataset.tb] = true; else delete dc.team[el.dataset.tb]; dcSave(); dcRender(); }));
  // fill-from-team helper
  const fill = document.getElementById('dc-fill');
  if (r?.tb) {
    const p = dcPassives(dc.slot), s = r.tb.bySrc || {};
    const ls = Math.round((s.ls?.[1] || 0) * 100), es = Math.round((s.es?.[1] || 0) * 100), sph = Math.round((s.sph?.[1] || 0) * 100);
    fill.innerHTML = `<button class="chip on" id="dc-fillbtn">Fill from Team Builder</button> <span class="muted small">LS ${ls}%, ES ${es}%, spheres ${sph}%, crit dmg ${Math.round(p.critBuff)}%, spark ${Math.round(p.sparkBuff)}%, weakness ${Math.round(p.elemBuff)}%, BB ATK ${Math.round(p.bbAtk)}%</span>`;
    document.getElementById('dc-fillbtn').onclick = () => { Object.assign(dc, { ls, es, sph, critBuff: Math.round(p.critBuff), sparkBuff: Math.round(p.sparkBuff), elemBuff: Math.round(p.elemBuff), bbAtk: Math.round(p.bbAtk) }); dcSave(); viewDamage(); };
  } else fill.innerHTML = '';
  if (!r) { document.getElementById('dc-mini')?.remove(); out.innerHTML = '<h2>Result</h2><div class="muted">Pick a unit to start.</div>'; return; }
  if (!r.parts.length) { document.getElementById('dc-mini')?.remove(); out.innerHTML = `<h2>Result</h2><div class="muted">${esc(r.form.name)} has no ${DC_KINDS[dc.kind]} in Reborn's data.</div>`; return; }
  const n = (x) => fmt(Math.round(x));
  const p3 = (a) => `${n(a[0])} – ${n(a[2])} <span class="muted">(avg ${n(a[1])})</span>`;
  const grand = [0, 1, 2].map((k) => r.parts.reduce((s, p) => s + p.total[k], 0));
  // phones: the result is below the inputs, so keep the total in a bar at the bottom of the screen
  let mini = document.getElementById('dc-mini');
  if (!mini) { mini = document.createElement('a'); mini.id = 'dc-mini'; mini.className = 'dc-mini'; mini.href = '#/damage'; mini.onclick = (e) => { e.preventDefault(); out.scrollIntoView({ block: 'start' }); }; $app.appendChild(mini); }
  mini.innerHTML = `Average <b>${n(grand[1])}</b> <span class="muted">(${n(grand[0])} – ${n(grand[2])}) · see steps ↓</span>`;
  out.innerHTML = `<h2>Result</h2>
    <div class="dc-unit">${thumbImg(r.unit, r.form, 'sm')}<div><b>${esc(r.form.name)}</b><br><span class="muted small">${DC_KINDS[dc.kind]} · ${r.parts.reduce((s, p) => s + p.hits.length, 0)} hits${r.parts.some((p) => p.a.aoe) ? ' · AoE: damage per enemy' : ''}</span></div></div>
    <div class="score-big">${n(grand[1])}</div><div class="muted small">average damage to one enemy · range ${n(grand[0])} – ${n(grand[2])}</div>
    ${r.parts.map((p, j) => `${r.parts.length > 1 ? `<h2 style="margin-top:14px">Attack ${j + 1} of ${r.parts.length}</h2>` : ''}
      <ol class="dc-steps">
        <li><b>Total ATK</b> = floor((${n(r.base)} base${p.a.flat ? ` + ${n(p.a.flat)} flat` : ''}) × ${p.mult.toFixed(2)}) = <b>${n(p.totalAtk)}</b>
          <div class="muted small">× (1 + ${r.atkPct}% ATK boosts${p.a.mod ? ` + ${Math.round(p.a.mod * 100)}% BB modifier` : ''}${r.bbAtk ? ` + ${r.bbAtk}% BB ATK` : ''})${p.totalAtk >= 99999 ? ' · capped at 99,999' : ''}</div></li>
        ${p.conv ? `<li><b>Conversions</b> + ${n(p.conv)}</li>` : ''}
        <li><b>Enemy DEF</b> − ${n(p.defCut)}${dc.defIgnore ? ' <span class="muted">(DEF ignore)</span>' : ` <span class="muted">(${n(dc.eDef)} ÷ 3)</span>`} → <b>${n(p.d0)}</b></li>
        <li><b>${dc.crit === 'yes' ? 'Critical' : 'No crit'}</b> × ${p.critM[0].toFixed(2)}–${p.critM[2].toFixed(2)}${dc.crit === 'yes' ? ` <span class="muted">(1 + 50–60% + ${r.crit}% crit damage${p.critM[2] >= 7 ? ', capped at ×7' : ''})</span>` : ' <span class="muted">(random 0.9–1.0)</span>'}</li>
        <li><b>Element</b> × ${p.elemM.toFixed(2)}${dc.elem === 'weak' ? ` <span class="muted">(1 + 50% + ${r.elem}% weakness damage)</span>` : dc.elem === 'resist' ? ' <span class="muted">(resisted)</span>' : ''}</li>
        <li><b>ATK bonus</b> + ${n(p.bonus[0])}–${n(p.bonus[2])} <span class="muted">(Total ATK ÷ random 25–32)</span> → ${p3(p.after)}</li>
        <li><b>Spark</b> × ${p.sparkM.toFixed(2)} on sparking hits <span class="muted">(1 + 50% + ${r.spark}% spark damage)</span></li>
        ${dc.mit || dc.guard ? `<li><b>Enemy defences</b> × ${(p.mitM * p.guardM).toFixed(2)}</li>` : ''}
        <li><b>Split over ${p.hits.length} hits</b> by Reborn's damage distribution → <b>${p3(p.total)}</b></li>
      </ol>
      <details><summary>Each hit</summary><div style="overflow-x:auto"><table class="small"><thead><tr><th>#</th><th class="num">Share</th><th>Spark</th><th class="num">Low</th><th class="num">Average</th><th class="num">High</th></tr></thead><tbody>
        ${p.hits.map((h, k) => `<tr><td>${k + 1}</td><td class="num">${+p.a.dist[k].toFixed(2)}%</td><td>${h[3] ? '✓' : ''}</td><td class="num">${n(h[0])}</td><td class="num">${n(h[1])}</td><td class="num">${n(h[2])}</td></tr>`).join('')}
      </tbody></table></div></details>`).join('')}
    <p class="muted small" style="margin-top:10px">Not included: enemy crit / element / spark resistances, extra hits, special modifiers (HP-scaled, BB-gauge-scaled, consecutive-use), and the stat bonuses your leader skill gives through conditions. Compare with the DMG number in Reborn's Training Ground to check how closely Reborn follows the original formula.</p>`;
}
