'use strict';
// Spark Squad: best squad positions AND tap order for a regular (non-Arena) 6-unit squad.
// Loaded after team.js; reuses Team, MoveSpeed, arenaAttack, POS_NAME and MOVE_FRAMES from it.
//
// Timing rules start from the Brave Frontier wiki's "Frame Data" page and are corrected by real Reborn runs (60 frames = 1 second):
//   hit frame = tap delay + movement + the attack's start delay + the hit's own frame
//   tap delay:   1 frame per earlier tap at 0ms Frame Delay (measured in Reborn; the original game used 2), plus the
//                in-game Frame Delay per later tap, counted at 30 frames a second (100ms = 3 frames; measured in Reborn)
//   movement:    melee = position x move-speed table + Reborn corrections, teleport = a fixed time, ranged = -1
// A hit sparks only when another unit's hit lands on the same frame (Spark Assist off). Checked against
// five real Reborn layouts against several enemies, repeated with identical results (see SP_REFERENCE).

const SP_POS = ['A', 'B', 'C', 'D', 'E', 'F'];
const SP_POS_NAME = { ...POS_NAME, F: 'Bottom right' };
// Frames for a melee unit to reach the enemy from each position, by move speed type 1-5 (wiki Frame Data table, 2+ enemies).
const SP_MOVE = { ...MOVE_FRAMES, F: [33, 27, 21, 15, 9] };
const SP_ATT = { '': 'Squad default', normal: 'Normal attack', bb: 'BB', sbb: 'SBB', ubb: 'UBB', skip: 'Doesn\'t attack' };
// Spark window in frames either side. Off = same frame only (matches real runs). On is a guess: Reborn hasn't said.
const SP_ASSIST = { off: 0, on: 1 };
const spWin = (cfg) => (cfg.assist === 'custom' ? cfg.window : SP_ASSIST[cfg.assist] ?? SP_ASSIST.off);
const SP_TELE_DEFAULT = 39; // fits Deadly Illusion Shida in nine real runs (period 3: 24, 27, ... also fit the early runs; 39 fits all); the wiki's measured teleporters aren't in Reborn
const SPEED_NAME = { 1: '1 · slowest', 2: '2 · slow', 3: '3 · normal', 4: '4 · fast', 5: '5 · fastest' };

// Units that attack this turn, each with its own attack, move types, start delays, move speed and teleport time.
function spMembers(cfg) {
  let boosts = null; try { boosts = collectBoosts(); } catch {}
  return Team.slots.map((s, i) => {
    if (!s) return null;
    const { unit, form } = DB.formById[s.form];
    const want = cfg.att[form.id] || cfg.attack;
    if (want === 'skip') return null;
    const atk = arenaAttack(form, want);
    if (!atk.attacks.length) return null;
    const sp = speedFor(unit, form, atk.kind, cfg.speed);
    const own = cfg.tele?.[unit.id];
    const m = { slot: i, lead: i === 0 || i === 5, unit, form, atk, speed: sp.v, speedSrc: sp.src,
      tele: own ?? cfg.teleport ?? SP_TELE_DEFAULT, teleSrc: own != null ? 'you' : 'default',
      melee: atk.attacks.some((a) => a.moveType === 'melee') };
    m.power = spUnitPower(m, atk.kind === 'normal' ? [] : form.bursts[atk.kind]?.effects, spMemberStats(i, form, boosts));
    return m;
  }).filter(Boolean).map((m, _, all) => spTeamPass(m, all));
}
// Leader skills (leader and friend) and extra skills that change burst damage, read from Reborn data:
// "BB/SBB/UBB damage +X%" adds X to every burst modifier; spark damage from these skills adds to sparks;
// "BB and SBB also: ignore enemy DEF" (e.g. Sacred Teachings Zephyr) helps units tapped after the giver, see spElemMult.
// Fitted on 14 runs of three squads (with AoE attacks counted on all 6 enemies): BB damage +X% as written. Ignoring enemy
// DEF looked worth +150% from one run, but tapping Sacred Teachings Zephyr 2nd (so 4 units got it) did 91M, not the
// 196M expected, so it isn't counted (0). Leader/extra skill spark buffs made the fit worse, so they stay off too.
const SP_PASSIVE_SPARK = 0, SP_BB_ATK = 1, SP_DEF_IGNORE = 0;
function spSkillFx(m, all) {
  const nEl = new Set(all.map((x) => x.unit?.element)).size;
  const flat = (list, src) => (list || []).flatMap((e) => {
    if (e.id === 'cond.hp_above') return flat(e.effects, src); // assume HP is high at the start of the turn
    if (e.id === 'cond.unique_elements') return nEl >= e.value ? flat(e.effects, src) : [];
    if (e.id === 'passive.burst_effects') return flat(e.effects, 'burst');
    if (e.id.startsWith('cond.')) return [];
    return [{ ...e, src }];
  });
  return [...(m.lead ? flat(m.form.leaderSkill?.effects, 'ls') : []), ...flat(m.form.extraSkill?.effects, 'es')];
}
function spTeamPass(m, all) {
  if (m.power.team) return m;
  let bb = 0, spark = 0, defIgnore = m.power.buffs.some((b) => b.type === 'def_ignore');
  all.forEach((x) => spSkillFx(x, all).forEach((e) => {
    const mine = x === m, party = e.target === 'party';
    if (!(mine || party)) return;
    if (e.src === 'burst') { if (mine && e.id === 'attack.def_ignore') defIgnore = true; return; }
    if (e.id === 'buff.bb_atk') bb += +e.value || 0;
    if (e.id === 'buff.spark_dmg' && (party ? e.src === 'ls' || mine : mine)) spark += +e.value || 0;
  }));
  const mods = m.power.mods.map((mo) => ({ ...mo, mod: (mo.mod + SP_BB_ATK * bb) * (mo.n || 1) })); // per-enemy damage × enemies hit
  const buffs = spark ? [...m.power.buffs, { type: 'self_spark', v: SP_PASSIVE_SPARK * spark, party: false, passive: true }] : m.power.buffs;
  return { ...m, power: { ...m.power, mods, buffs, defIgnore, team: true } };
}
// Reborn timing measured from five real layouts of one squad against several enemies (two with exactly known tap orders).
// Simplest set that predicts every Behemoth spark in all five: 1 frame per tap, ranged attacks 1 frame early, and a
// speed type 4 unit in the top-right spot (B) arriving 3 frames earlier than the wiki table. One-enemy fights are untested.
const SP_TAP_FRAMES = 1;
const SP_RANGED_FIX = -1;
const SP_WALK_FIX = { 'B:4': -3 }; // keyed "position:speed type", frames added to the walk
function spTravel(moveType, p, m, cfg) {
  if (moveType === 'melee') return SP_MOVE[SP_POS[p]][m.speed - 1] + (SP_WALK_FIX[`${SP_POS[p]}:${m.speed}`] || 0);
  if (moveType === 'teleport') return m.tele;
  return SP_RANGED_FIX; // ranged: attacks from where it stands
}
// Frames added for being tapped k-th (0-based)
// Frame Delay depends on the game speed. At 1x it counts at 60 frames a second (real runs at 0, 100 and 300ms: gaps of 1, 7
// and about 19 frames per tap). At 2x it counts at 30 (runs at 100, 200, 350, 490 and 500ms: gaps of 4, 7, 12, 16 and 16),
// but a 2x run at 300ms on another layout didn't fit any rule, so 2x with a Frame Delay is less certain.
const SP_FD_FPS = { '1x': 60, '2x': 30 };
const spGameSpeed = (cfg) => (cfg && cfg.gameSpeed === '1x' ? '1x' : '2x');
const spFdFrames = (ms, cfg) => Math.round(((ms || 0) * SP_FD_FPS[spGameSpeed(cfg)]) / 1000);
function spOrderDelay(moveType, k, cfg) {
  return (SP_TAP_FRAMES + spFdFrames(cfg.frameDelay, cfg)) * k; // 1 frame per earlier tap, plus Frame Delay (ms) at the game speed's rate
}
// One unit's hits when it stands at position p, before its order delay: [{t, w, kind, mv}]
// Units whose attacks land later (+) or earlier (-) than Reborn's start delay says, measured in real runs.
// (A Loch +1 measured earlier assumed tap order didn't matter, so it was dropped; its run's tap order isn't known.)
const SP_UNIT_FIX = { 'loch-omni': 5 }; // Divine Storm Loch sparked 0 of 4 hits in three real runs (tapped 2nd and 4th); +5 frames is the smallest shift that fits all three
function spHits(m, p, cfg) {
  const hits = [];
  m.atk.attacks.forEach((a, ai) => {
    const start = spTravel(a.moveType, p, m, cfg) + (a.startDelayFrames || 0) + (SP_UNIT_FIX[m.form.id] || 0);
    const dist = a.damageDistribution || [];
    const sum = dist.reduce((x, y) => x + y, 0) || a.hitFrames.length;
    a.hitFrames.forEach((f, j) => hits.push({ t: start + f, w: (dist[j] ?? 1) / sum / m.atk.attacks.length, d: (dist[j] ?? 1) / sum, j: ai, kind: a.moveType, mv: a.moveType === 'melee' }));
  });
  return hits.sort((x, y) => x.t - y.t);
}
function spPerms(items, k) { // ordered selections of k items
  const out = [], cur = [], used = Array(items.length).fill(false);
  (function rec() {
    if (cur.length === k) { out.push(cur.slice()); return; }
    for (let i = 0; i < items.length; i++) if (!used[i]) { used[i] = true; cur.push(items[i]); rec(); cur.pop(); used[i] = false; }
  })();
  return out;
}

// ---------- Buff timing and damage estimate ----------
// Wiki Frame Data: a unit's buffs land at order delay + movement (effect delay 0). Each attack's damage is
// worked out once when it starts (tap delay + movement + 1): Atk, crit and similar buffs count only if they
// landed on an earlier frame. Spark damage buffs are checked on every hit that sparks.
const SP_BUFF_IDS = {
  'buff.atk': 'atk', 'buff.crit_rate': 'crit_rate', 'buff.crit_dmg': 'crit_dmg', 'buff.spark_dmg': 'spark_dmg',
  'buff.self_spark_dmg': 'self_spark', 'buff.self_atk': 'self_atk', 'buff.atk_from_def': 'atk_def', 'buff.atk_from_hp': 'atk_hp', 'buff.atk_from_rec': 'atk_rec',
};
const SP_BUFF_NAME = { self_atk: 'own Atk', atk: 'Atk', crit_rate: 'crit rate', crit_dmg: 'crit damage', spark_dmg: 'spark damage', self_spark: 'own spark damage', atk_def: 'Atk from Def', atk_hp: 'Atk from HP', atk_rec: 'Atk from Rec' };
const SP_ENEMIES = 6; // the Load Conditions test fights 6 enemies
const SP_SPARK_BASE = 0.5, SP_CRIT_BASE = 0.5; // a spark adds 50% damage, a crit 50% (original game)
// Crit damage buffs (e.g. Michele's +300%) don't show up in real damage: counting them made a buff-light squad's
// estimate 13M against 31M in game. With them off, two different squads fit (12 runs, about 6% typical miss).
// Unresolved: two identical Lilith-squad runs (99M / 108M) differ in line with crit damage buffs counting in full,
// but across squads the fit is much better with them off (15% vs 27% typical miss). Off until more runs settle it.
const SP_CRIT_DMG_COUNTS = 0;

// What a member brings: its buffs (party or self), each attack's damage modifier, and its stats.
function spUnitPower(m, effects, stats) {
  const fx = effects || [];
  const buffs = fx.filter((e) => SP_BUFF_IDS[e.id] && (e.target === 'party' || e.target === 'self'))
    .map((e) => ({ type: SP_BUFF_IDS[e.id], v: +e.value || 0, party: e.target === 'party' }));
  const atks = fx.filter((e) => e.id.startsWith('attack.'));
  const mods = m.atk.attacks.map((_, j) => {
    const e = atks[j] || atks[atks.length - 1];
    // n: enemies the attack hits (an AoE hits every enemy; single-target and random attacks one per hit)
    const n = e && e.target === 'enemies' && e.id !== 'attack.random' ? SP_ENEMIES : 1;
    return e ? { mod: +e.value || 1, flat: +e.flatAtk || 0, crit: (+e.critRate || 0) / 100, n } : { mod: 1, flat: 0, crit: 0, n: 1 };
  });
  return { buffs, mods, stats, elem: spElemInfo(m, fx) };
}
// Elemental weakness (e.g. Deadly Illusion Shida's SBB: party gains all six elements and +100% weakness damage).
// A hit is a weakness hit when the enemy is weak to one of the attacker's elements. SP_WEAK_SHARE is the share of
// enemies weak to any one element, fitted to the real runs (Load Conditions test enemies). A weakness hit does
// +50% plus every weakness-damage bonus: leader skills (leader and friend), the unit's own extra skill, and the
// highest SBB weakness buff from a unit tapped before it (same tap-order rule as spark buffs).
const SP_WEAK_SHARE = 0.008; // fitted on 13 runs of three squads (0 = ignore elements)
function spElemInfo(m, fx) {
  const own = ELEMENTS.indexOf(m.unit?.element);
  const add = fx.filter((e) => e.id === 'buff.add_element' && (e.target === 'party' || e.target === 'self')).map((e) => ({ el: +e.value, party: e.target === 'party' }));
  const weak = fx.filter((e) => e.id === 'buff.elem_weak_dmg' && (e.target === 'party' || e.target === 'self')).map((e) => ({ v: +e.value || 0, party: e.target === 'party' }));
  const sum = (list, t) => (list || []).filter((e) => e.id === 'buff.elem_weak_dmg' && (!t || e.target === t)).reduce((a, e) => a + (+e.value || 0), 0);
  const es = sum(m.form?.extraSkill?.effects); // own extra skill (self or party, counted for this unit only)
  const ls = m.lead ? sum(m.form?.leaderSkill?.effects, 'party') : 0; // shared by the whole party, see spElemMult
  return { own, add, weak, es, ls };
}
// Damage factor for unit a from elemental weakness; before(x) says whether x's SBB buffs reach a (x === a always).
function spElemMult(members, a, before) {
  const els = new Set(); let sbb = 0, ls = 0;
  const me = members[a].power.elem; if (me.own >= 0) els.add(me.own);
  for (let x = 0; x < members.length; x++) {
    const e = members[x].power.elem; ls += e.ls;
    if (!(x === a || before(x))) continue;
    for (const d of e.add) if (d.party || x === a) els.add(d.el);
    for (const w of e.weak) if ((w.party || x === a) && w.v > sbb) sbb = w.v;
  }
  let di = false; for (let x = 0; x < members.length; x++) if ((x === a || before(x)) && members[x].power.defIgnore) di = true;
  return (1 + Math.min(1, SP_WEAK_SHARE * els.size) * (0.5 + ls + me.es + sbb)) * (di ? 1 + SP_DEF_IGNORE : 1);
}
function spMemberStats(i, form, boosts) {
  try {
    if (boosts && Team.slots[i]) { const r = slotStats(i, boosts).rows; const g = (k) => r.find((x) => x.k === k)?.total || 0; return { hp: g('hp'), atk: g('atk'), def: g('def'), rec: g('rec') }; }
  } catch {}
  return { ...(form.stats?.max || { hp: 1, atk: 1, def: 1, rec: 1 }) };
}

// Real runs: Reborn applies buffs from the start of the turn (with the wiki's timing rule the damage estimate fit
// five real layouts much worse: 29% spread vs 11%). Set true to use the wiki rule again.
const SP_BUFF_TIMING = false; // Atk / crit buffs: count for every attack this turn
// Spark damage buffs only help units TAPPED AFTER the unit that gives them (plus a unit's own self-spark buff).
// Found from per-unit damage in five real runs: e.g. DUEL did 7M when tapped before Michele and 27M after, whatever
// the walk times. An earlier frame-delay rule fitted the totals worse (12% vs 8% spread over eight runs).
const SP_SPARK_DELAY = 0; // kept for the engine signature; buffs are timed by tap order now
// Safety margin used when ranking layouts, because the timings above are fitted and may be a frame or two off:
// a layout must still do well if spark damage buffs start `buff` frames later and each melee unit is up to `walk` frame off.
const SP_MARGIN = { buff: 3, walk: 1 };
// Builds the per-arrangement buff picture for the engine. land[a] = frame unit a's buffs land; calc[a][j] = frame attack j starts.
function spBuffPlan(members, H, pos, tap, cfg) {
  return members.map((m, a) => {
    const first = m.atk.attacks[0];
    const land = spOrderDelay(first.moveType, tap[a], cfg); // tap frame: buffs reach units tapped later
    const d0 = first.startDelayFrames || 0;
    const calc = m.atk.attacks.map((x) => land + 1 + Math.max(0, (x.startDelayFrames || 0) - d0));
    return { land, calc };
  });
}
// Damage value of every hit for one arrangement, given which hits spark (sp(a, i) -> probability 0..1).
// Returns the total and, for display, which buffs reached each unit in time.
function spDamage(members, H, pos, tap, cfg, sp, timeOf, wantDetail) {
  const n = members.length, plan = spBuffPlan(members, H, pos, tap, cfg);
  let total = 0;
  const detail = wantDetail ? [] : null;
  for (let a = 0; a < n; a++) {
    const m = members[a], pw = m.power, st = pw.stats;
    // attack-level buffs that reached each of a's attacks in time (highest of each type; buffs of one type don't stack)
    const base = m.atk.attacks.map((_, j) => {
      const best = {};
      for (let x = 0; x < n; x++) {
        if (SP_BUFF_TIMING && !(plan[x].land < plan[a].calc[j])) continue;
        for (const b of members[x].power.buffs) {
          if (!b.party && x !== a) continue;
          if (b.type === 'spark_dmg' || b.type === 'self_spark') continue;
          if (!(best[b.type] >= b.v)) best[b.type] = b.v;
        }
      }
      const atk = st.atk * (1 + (best.atk || 0) + (best.self_atk || 0)) + (best.atk_def || 0) * st.def + (best.atk_hp || 0) * st.hp + (best.atk_rec || 0) * st.rec;
      const mo = pw.mods[j];
      const rate = Math.min(1, (best.crit_rate || 0) + mo.crit);
      return { v: (atk + mo.flat) * mo.mod * (1 + rate * (SP_CRIT_BASE + SP_CRIT_DMG_COUNTS * (best.crit_dmg || 0))), best };
    });
    // spark damage buffs for a: [land frame, value, stacks?]
    const sparkB = [];
    for (let x = 0; x < n; x++) for (const b of members[x].power.buffs) {
      if (b.type === 'spark_dmg' && (b.party || x === a)) sparkB.push([plan[x].land, b.v, false]);
      if (b.type === 'self_spark' && x === a) sparkB.push([plan[x].land, b.v, true]);
    }
    const hs = H[a][pos[a]], before = total;
    for (let i = 0; i < hs.length; i++) {
      const h = hs[i], p = sp(a, i);
      let mult = 1;
      if (p > 0) {
        const t = timeOf(a, i); let party = 0, own = 0;
        for (const [l, v, self] of sparkB) if (self || l < plan[a].land) { if (self) own += v; else if (v > party) party = v; }
        mult = 1 + p * (SP_SPARK_BASE + party + own);
      }
      total += base[h.j].v * h.d * mult;
    }
    total = before + (total - before) * spElemMult(members, a, (x) => plan[x].land < plan[a].land);
    if (detail) detail.push({ land: plan[a].land, calc: plan[a].calc[0], got: base[0].best });
  }
  return detail ? { total, detail } : total;
}
// Damage of one arrangement in model units, sparks by exact timing. Uses each member's own stats (Team Builder for
// the squad, see spMembers) unless base is true (max base stats). Times spDmgScale() it is the expected in-game damage.
// A reference run's real crit share per unit (from the CRI counts on the result cards), used instead of the
// estimated crit rate when calibrating, so lucky or unlucky crits don't skew the scale.
function spWithCrits(members, crits) {
  if (!crits) return members;
  return members.map((m, a) => ({ ...m, power: { ...m.power, buffs: m.power.buffs.filter((b) => b.type !== 'crit_rate'), mods: m.power.mods.map((mo) => ({ ...mo, crit: crits[a] })) } }));
}
function spRawDamage(members, pos, tap, cfg, base) {
  const ms = base ? members.map((m) => ({ ...m, power: spUnitPower(m, m.form.bursts[m.atk.kind]?.effects, { ...m.form.stats.max }) })).map((m, _, all) => spTeamPass(m, all)) : members;
  const H = ms.map((m) => SP_POS.map((_, p) => spHits(m, p, cfg)));
  const T = ms.map((m, a) => H[a][pos[a]].map((h) => h.t + spOrderDelay(h.kind, tap[a], cfg)));
  const w = spWin(cfg);
  const flag = (a, i) => (T.some((ts, j) => j !== a && ts.some((t) => Math.abs(t - T[a][i]) <= w)) ? 1 : 0);
  return spDamage(ms, H, pos, tap, cfg, flag, (a, i) => T[a][i]);
}
// Game damage per model unit, averaged over the reference runs (all against the same Load Conditions test enemy)
// Team Builder stats for a reference squad, if Team Builder currently holds exactly those units (else null)
function spTeamStatsFor(units, noSpheres) {
  const filled = Team.slots.map((s, i) => s && DB.formById[s.form] && { i, form: DB.formById[s.form].form }).filter(Boolean);
  if (filled.length !== units.length) return null;
  const boosts = collectBoosts().filter((b) => !(noSpheres && b.src === 'sph')), used = new Set(), out = [];
  for (const [id] of units) {
    const x = filled.find((f) => !used.has(f.i) && f.form.id === id);
    if (!x) return null;
    used.add(x.i); out.push(spMemberStats(x.i, x.form, boosts));
  }
  return out;
}
// Scale from model units to game damage. Best: calibrated with your Team Builder stats while Team Builder holds the
// squad from the real runs (then remembered, so other squads use it too). Fallback: max base stats.
const SP_SCALE_KEY = 'rebornDb.sparkScale.v1';
let spScaleCache = { key: null, val: null };
function spDmgScale() {
  const key = JSON.stringify(Team.slots);
  if (spScaleCache.key === key) return spScaleCache.val;
  const rows = spReferenceCheck() || [];
  const mean = (list) => { const r = list.filter((x) => x.raw > 0).map((x) => (parseFloat(x.damage) * 1e6) / x.raw); return r.length ? r.reduce((a, b) => a + b, 0) / r.length : 0; };
  const tbRows = rows.filter((r) => r.tb), baseRows = rows.filter((r) => !r.tb);
  let val;
  if (tbRows.length) {
    const k = mean(tbRows);
    try { localStorage.setItem(SP_SCALE_KEY, JSON.stringify({ k, at: new Date().toISOString().slice(0, 10) })); } catch {}
    val = { k, mode: 'tb', baseK: mean(baseRows) };
  } else {
    let saved = null; try { saved = JSON.parse(localStorage.getItem(SP_SCALE_KEY)); } catch {}
    val = saved?.k > 0 ? { k: saved.k, mode: 'saved', at: saved.at, baseK: mean(baseRows) } : { k: mean(baseRows), mode: 'base', baseK: mean(baseRows) };
  }
  spScaleCache = { key, val };
  return val;
}
const spM = (v) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : `${Math.round(v / 1e6)}M`);
// Most damage the squad could do: every buff in time and every hit sparked (used to turn damage into a percentage)
function spMaxDamage(members, H) {
  const n = members.length;
  let total = 0;
  for (let a = 0; a < n; a++) {
    const m = members[a], st = m.power.stats, best = {}; let party = 0, own = 0;
    for (let x = 0; x < n; x++) for (const b of members[x].power.buffs) {
      if (!b.party && x !== a) continue;
      if (b.type === 'spark_dmg') { if (b.v > party) party = b.v; continue; }
      if (b.type === 'self_spark') { own += b.v; continue; }
      if (!(best[b.type] >= b.v)) best[b.type] = b.v;
    }
    const atk = st.atk * (1 + (best.atk || 0) + (best.self_atk || 0)) + (best.atk_def || 0) * st.def + (best.atk_hp || 0) * st.hp + (best.atk_rec || 0) * st.rec;
    const em = spElemMult(members, a, () => true);
    for (const h of H[a][0]) {
      const mo = m.power.mods[h.j], rate = Math.min(1, (best.crit_rate || 0) + mo.crit);
      total += (atk + mo.flat) * mo.mod * (1 + rate * (SP_CRIT_BASE + SP_CRIT_DMG_COUNTS * (best.crit_dmg || 0))) * h.d * (1 + SP_SPARK_BASE + party + own) * em;
    }
  }
  return total || 1;
}

// Fast scorer. For every pair of units, their positions and their tap numbers, the set of a's hits that
// spark with b is worked out once and kept as a bitmask.
function spEngine(members, cfg, sparkDelay = SP_SPARK_DELAY) {
  const n = members.length, P = SP_POS.length, w = spWin(cfg);
  const H = members.map((m) => SP_POS.map((_, p) => spHits(m, p, cfg)));
  // absolute hit times for unit a at position p tapped k-th
  const timesAt = (a, p, k) => H[a][p].map((h) => h.t + spOrderDelay(h.kind, k, cfg));
  const TT = H.map((hp, a) => hp.map((_, p) => Array.from({ length: n }, (_, k) => {
    const t = timesAt(a, p, k), idx = t.map((_, i) => i).sort((x, y) => t[x] - t[y]);
    return { t: Int32Array.from(t), sorted: Int32Array.from(idx.map((i) => t[i])) };
  })));
  const W = H.map((hp) => hp.map((h) => Float64Array.from(h.map((x) => x.w))));
  const words = H.map((hp) => Math.max(1, Math.ceil(hp[0].length / 32)));
  const memo = new Map();
  const acc = new Uint32Array(Math.max(...words));
  const has = (sorted, t) => { // any value within w of t (binary search)
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < t - w) lo = mid + 1; else hi = mid; }
    return lo < sorted.length && sorted[lo] <= t + w;
  };
  function mask(a, pa, ka, b, pb, kb) {
    const key = ((((a * P + pa) * n + ka) * n + b) * P + pb) * n + kb;
    let m = memo.get(key);
    if (m) return m;
    m = new Uint32Array(words[a]);
    const ta = TT[a][pa][ka].t, sb = TT[b][pb][kb].sorted;
    for (let i = 0; i < ta.length; i++) if (has(sb, ta[i])) m[i >> 5] |= 1 << (i & 31);
    memo.set(key, m);
    return m;
  }
  const DMAX = spMaxDamage(members, H);
  const AT = ['atk', 'crit_rate', 'crit_dmg', 'atk_def', 'atk_hp', 'atk_rec', 'self_atk'];
  const giveA = members.map((m) => m.power.buffs.filter((b) => AT.includes(b.type)).map((b) => [AT.indexOf(b.type), b.v, b.party]));
  const giveS = members.map((_, a) => { const out = []; members.forEach((g, x) => g.power.buffs.forEach((b) => {
    if (b.type === 'spark_dmg' && (b.party || x === a)) out.push([x, b.v, 0]);
    if (b.type === 'self_spark' && x === a) out.push([x, b.v, 1]);
  })); return out; });
  const firstKind = members.map((m) => m.atk.attacks[0].moveType);
  const LAND = members.map((m, x) => SP_POS.map((_, p) => Int32Array.from({ length: n }, (_, k) => spOrderDelay(firstKind[x], k, cfg) + sparkDelay)));
  const CO = members.map((m) => { const d0 = m.atk.attacks[0].startDelayFrames || 0; return m.atk.attacks.map((x) => 1 + Math.max(0, (x.startDelayFrames || 0) - d0)); });
  const HD = H.map((hp) => hp.map((h) => Float64Array.from(h.map((x) => x.d))));
  const HJ = H.map((hp) => hp.map((h) => Int8Array.from(h.map((x) => x.j))));
  const land = new Int32Array(n), bestT = new Float64Array(7), baseV = new Float64Array(8);
  function fastDmg(pos, tap, sp) {
    for (let x = 0; x < n; x++) land[x] = LAND[x][pos[x]][tap[x]];
    let total = 0;
    for (let a = 0; a < n; a++) {
      const pw = members[a].power, st = pw.stats, co = CO[a];
      for (let j = 0; j < co.length; j++) {
        const calc = land[a] + co[j];
        bestT.fill(0);
        for (let x = 0; x < n; x++) {
          if (SP_BUFF_TIMING && land[x] >= calc) continue;
          const gb = giveA[x];
          for (let q = 0; q < gb.length; q++) { const b = gb[q]; if ((b[2] || x === a) && b[1] > bestT[b[0]]) bestT[b[0]] = b[1]; }
        }
        const mo = pw.mods[j];
        const atk = st.atk * (1 + bestT[0] + bestT[6]) + bestT[3] * st.def + bestT[4] * st.hp + bestT[5] * st.rec;
        const rate = Math.min(1, bestT[1] + mo.crit);
        baseV[j] = (atk + mo.flat) * mo.mod * (1 + rate * (SP_CRIT_BASE + SP_CRIT_DMG_COUNTS * bestT[2]));
      }
      const gs = giveS[a], d = HD[a][pos[a]], jj = HJ[a][pos[a]], tt = TT[a][pos[a]][tap[a]].t, em = spElemMult(members, a, (x) => land[x] < land[a]);
      for (let i = 0; i < d.length; i++) {
        const p = sp(a, i);
        let mult = 1;
        if (p > 0) {
          const t = tt[i]; let party = 0, own = 0;
          for (let q = 0; q < gs.length; q++) { const g = gs[q]; if (g[2] || land[g[0]] < land[a]) { if (g[2]) own += g[1]; else if (g[1] > party) party = g[1]; } }
          mult = 1 + p * (SP_SPARK_BASE + party + own);
        }
        total += baseV[jj[i]] * d[i] * mult * em;
      }
    }
    return total / DMAX;
  }
  const sparkBits = members.map((_, a) => new Uint32Array(words[a]));
  const mustSet = members.map((m) => !!(cfg.must || {})[m.form.id]);
  function score(pos, tap) {
    let total = 0, sparked = 0, must = 1;
    for (let a = 0; a < n; a++) {
      const before = sparked;
      const wd = words[a];
      acc.fill(0, 0, wd);
      for (let b = 0; b < n; b++) if (b !== a) { const m = mask(a, pos[a], tap[a], b, pos[b], tap[b]); for (let k = 0; k < wd; k++) acc[k] |= m[k]; }
      const wa = W[a][pos[a]];
      sparkBits[a].set(acc.subarray(0, wd));
      for (let k = 0; k < wd; k++) { let x = acc[k]; while (x) { const low = x & -x; total += wa[(k << 5) + 31 - Math.clz32(low)]; sparked++; x ^= low; } }
      if (mustSet[a] && wa.length) must = Math.min(must, (sparked - before) / wa.length); // worst "must spark" unit's spark share
    }
    const dmg = fastDmg(pos, tap, (a, i) => (sparkBits[a][i >> 5] >>> (i & 31)) & 1);
    return { share: n ? total / n : 0, sparked, dmg, must };
  }
  // Every unit can land a frame early or late: melee walks (wiki: "often off by +1 or -1 frame") and real taps aren't
  // perfectly even (a run with DUEL 1 frame early and Shida 1 frame late lost ~25M). Expected spark share with each
  // unit independently -1, 0 or +1 frame. Exact, since units wobble independently.
  function reliable(pos, tap) {
    const S = members.map((_, a) => [-1, 0, 1].map((d) => {
      const base = TT[a][pos[a]][tap[a]].t, hp = H[a][pos[a]];
      const t = Array.from(base, (x) => x + d);
      return { t, sorted: Int32Array.from(t.slice().sort((x, y) => x - y)) };
    }));
    const moves = members.map(() => true);
    let total = 0, expHits = 0;
    const P = members.map((_, a) => new Float64Array(H[a][pos[a]].length));
    for (let a = 0; a < n; a++) {
      const wa = W[a][pos[a]], da = moves[a] ? [0, 1, 2] : [1];
      for (let i = 0; i < wa.length; i++) {
        let p = 0;
        for (const ia of da) {
          const t = S[a][ia].t[i];
          let miss = 1;
          for (let b = 0; b < n; b++) if (b !== a) {
            const db = moves[b] ? [0, 1, 2] : [1];
            let q = 0; for (const ib of db) if (has(S[b][ib].sorted, t)) q++;
            miss *= 1 - q / db.length;
          }
          p += (1 - miss) / da.length;
        }
        total += wa[i] * p; expHits += p; P[a][i] = p;
      }
    }
    const dmg = fastDmg(pos, tap, (a, i) => P[a][i]);
    return { share: n ? total / n : 0, sparked: Math.round(expHits), dmg };
  }
  // Detailed hit list (for the timeline) for one arrangement
  function detail(pos, tap) {
    const all = [];
    members.forEach((m, mi) => H[mi][pos[mi]].forEach((h) => all.push({ t: h.t + spOrderDelay(h.kind, tap[mi], cfg), w: h.w, mi })));
    all.sort((a, b) => a.t - b.t);
    for (let i = 0; i < all.length; i++) {
      const h = all[i]; let sp = false;
      for (let j = i - 1; j >= 0 && h.t - all[j].t <= w; j--) if (all[j].mi !== h.mi) { sp = true; break; }
      for (let j = i + 1; !sp && j < all.length && all[j].t - h.t <= w; j++) if (all[j].mi !== h.mi) sp = true;
      h.spark = sp;
    }
    return all;
  }
  const buffs = (pos, tap) => spDamage(members, H, pos, tap, cfg, () => 0, () => 0, true).detail;
  return { score, reliable, detail, buffs, hitCount: H.reduce((s, hp) => s + hp[0].length, 0) };
}

// Tap-order locks: { formId: 1-based tap number }. Returns [memberIndex, tapIndex] pairs that apply to this squad
// (a lock past the number of attacking units, or a second lock on the same number, is ignored).
function spLocks(members, cfg) {
  const used = new Set(), out = [];
  members.forEach((m, mi) => {
    const k = (cfg.lock || {})[m.form.id] - 1;
    if (Number.isInteger(k) && k >= 0 && k < members.length && !used.has(k)) { used.add(k); out.push([mi, k]); }
  });
  return out;
}
const spOrderOk = (order, locks) => locks.every(([mi, k]) => order[k] === mi); // order[k] = member tapped k-th

// Try every placement and every tap order. Only melee units' positions change their timing, so
// ranged/teleport units just take the spots left over (that skips placements that can't differ).
// Against one enemy, the top arrangements are re-ranked by how many sparks survive a 1-frame wobble.
// Layouts are ranked by the share of hits that spark (lock units to early taps to favour buffs and damage).
const spGoal = () => 'share';
// The best real run recorded for this exact squad (same units and attacks), mapped onto the current members
function spProvenRun(members) {
  const sig = (u) => u.map(([id, k]) => id + ':' + k).sort().join('|');
  const mine = sig(members.map((m) => [m.form.id, m.atk.kind]));
  const runs = SP_REFERENCE.runs.filter((r) => sig(r.units || SP_REFERENCE.units) === mine);
  if (!runs.length) return null;
  const r = runs.slice().sort((a, b) => parseFloat(b.damage) - parseFloat(a.damage))[0], units = r.units || SP_REFERENCE.units;
  const used = new Set(), pos = Array(members.length), tap = Array(members.length);
  members.forEach((m, mi) => { const j = units.findIndex(([id, k], q) => !used.has(q) && id === m.form.id && k === m.atk.kind); used.add(j); pos[mi] = r.pos[j]; tap[mi] = r.tap[j]; });
  return { run: r, pos, tap };
}
// Safe score of one arrangement: the worse of (normal timing, spark buffs late), each averaged over melee units ±1 frame
// Must spark: layouts within this share of the best possible coverage for the marked units count as equally good,
// so a hit or two less can buy a much better squad result.
const SP_MUST_SLACK = 0.05;
function spSafe(eng, engLate, pos, tap, G) {
  const a = eng.reliable(pos, tap)[G];
  return engLate === eng ? a : Math.min(a, engLate.reliable(pos, tap)[G]);
}
function spOptimize(members, cfg, eng) {
  const G = spGoal(cfg);
  const n = members.length, idx = members.map((_, i) => i);
  const movers = idx.filter((i) => members[i].melee), still = idx.filter((i) => !members[i].melee);
  const places = spPerms(SP_POS.map((_, p) => p), movers.length).map((sel) => {
    const pos = Array(n), left = SP_POS.map((_, p) => p).filter((p) => !sel.includes(p));
    movers.forEach((mi, j) => (pos[mi] = sel[j])); still.forEach((mi, j) => (pos[mi] = left[j]));
    return pos;
  });
  const locks = spLocks(members, cfg);
  const allOrders = spPerms(idx, n).filter((o) => spOrderOk(o, locks)); // locked units keep their tap number
  const orders = allOrders;
  const taps = orders.map((o) => { const t = Array(n); o.forEach((mi, k) => (t[mi] = k)); return t; });
  const single = false, KEEP = 300;
  // Rank by exact score, then re-rank the best KEEP by their expected score when each unit may also be SP_MARGIN.walk frame off.
  const engLate = eng; // buffs follow tap order, which is exact, so only the walk margin applies
  let worst = null, checked = 0;
  const top = [];
  const t0 = performance.now();
  for (const pos of places) for (let k = 0; k < taps.length; k++) {
    const s = eng.score(pos, taps[k]); checked++;
    const quick = engLate === eng ? s[G] : Math.min(s[G], engLate.score(pos, taps[k])[G]);
    top.push({ s, quick, pos, tap: taps[k] });
    if (!worst || s[G] < worst[G]) worst = { ...s };
  }
  top.sort((x, y) => y.s.must - x.s.must || y.quick - x.quick || y.s[G] - x.s[G]); // units marked Must spark first
  let best = null;
  const mustBest = top.length ? top[0].s.must : 1, mustMin = mustBest - SP_MUST_SLACK;
  top.sort((x, y) => (y.s.must >= mustMin) - (x.s.must >= mustMin) || y.quick - x.quick || y.s[G] - x.s[G]);
  for (const c of top.slice(0, KEEP)) {
    if (c.s.must < mustMin) break; // keep only layouts where the Must spark units spark as much as possible
    const safe = spSafe(eng, engLate, c.pos, c.tap, G);
    if (!best || safe > best.safe + 1e-9 || (Math.abs(safe - best.safe) <= 1e-9 && c.s[G] > best[G])) best = { ...c.s, exact: c.s[G], safe, pos: c.pos, tap: c.tap, mustBest };
  }
  return { best, worst, checked, ms: performance.now() - t0, posMatters: movers.length > 0, orderMatters: n > 1, locks, single, engLate };
}

// Real Reborn runs (single enemy, Frame Delay 0ms, BB cut-in off, Spark Assist off) used to check the model.
// pos: card grid A-F; observed: share of each unit's hits that sparked (in-game SPA / HIT).
const SP_REFERENCE = {
  leads: [1, 5], // leader Deadly Illusion Shida, friend Ultimate Behemoth
  units: [['michele-omni', 'ubb'], ['shida-omni', 'sbb'], ['duel-gx-omni', 'sbb'], ['behemoth-omni', 'sbb'], ['behemoth-omni', 'sbb'], ['behemoth-omni', 'sbb']],
  runs: [
    // Layout L again with every sphere removed in game: 254M vs 279-280M with spheres, so the Training Ground counts spheres.
    // noSpheres: scored with Team Builder stats minus sphere boosts.
    { damage: '254M', name: 'Layout L, no spheres (400 sparks in game)', noSpheres: true, pos: [1, 3, 5, 0, 2, 4], tap: [0, 1, 2, 5, 3, 4], observed: [152 / 252, 102 / 210, 128 / 186, 1, 1, 1], crits: [1, 1, 180 / 186, 1, 1, 1], sparks: 400 },
    // Layout L repeated (spheres on, as before): 279M vs 280M
    { damage: '279M', name: 'Layout L repeat (400 sparks in game)', pos: [1, 3, 5, 0, 2, 4], tap: [0, 1, 2, 5, 3, 4], observed: [152 / 252, 102 / 210, 128 / 186, 1, 1, 1], crits: [1, 1, 180 / 186, 1, 1, 1], sparks: 400 },
    // Same layout as 'Lilith squad' run again: 108M vs 99M, almost all from crits (Zephyr 132 crits vs 66)
    { damage: '108M', name: 'Lilith squad 3 (443 sparks in game)', units: [['michele-omni', 'ubb'], ['signas-omni', 'sbb'], ['shida-omni', 'sbb'], ['zephyr-omni', 'sbb'], ['loch-omni', 'sbb'], ['lilith-omni', 'sbb']], leads: [0, 5], pos: [5, 1, 0, 4, 2, 3], tap: [0, 4, 2, 3, 1, 5], observed: [171 / 252, 66 / 108, 102 / 210, 84 / 132, 0, 20 / 26], crits: [210 / 252, 1, 70 / 210, 1, 1, 1], sparks: 443 },
    // Same squad, Spark Squad's pick with Zephyr tapped 2nd (expected 196M with DEF ignore at +150%): only 91M, so DEF ignore is worth far less
    { damage: '91M', name: 'Lilith squad 2 (443 sparks in game)', units: [['michele-omni', 'ubb'], ['signas-omni', 'sbb'], ['shida-omni', 'sbb'], ['zephyr-omni', 'sbb'], ['loch-omni', 'sbb'], ['lilith-omni', 'sbb']], leads: [0, 5], pos: [5, 1, 2, 0, 4, 3], tap: [0, 4, 2, 1, 3, 5], observed: [165 / 252, 72 / 108, 102 / 210, 84 / 132, 0, 20 / 26], crits: [252 / 252, 1, 105 / 210, 44 / 132, 1, 1], sparks: 443 },
    // Third squad (Michele UBB leader, friend Lilith): Loch sparked 0 of 4 hits (predicted 3)
    { damage: '99M', name: 'Lilith squad (443 sparks in game)', units: [['michele-omni', 'ubb'], ['signas-omni', 'sbb'], ['shida-omni', 'sbb'], ['zephyr-omni', 'sbb'], ['loch-omni', 'sbb'], ['lilith-omni', 'sbb']], leads: [0, 5], pos: [5, 1, 0, 4, 2, 3], tap: [0, 4, 2, 3, 1, 5], observed: [171 / 252, 66 / 108, 102 / 210, 84 / 132, 0, 20 / 26], crits: [168 / 252, 1, 140 / 210, 66 / 132, 1, 1], sparks: 443 },
    // A different squad with almost no Atk/spark buffs (Shida UBB leader, friend Behemoth); no crit-damage buffs fits it
    { damage: '31M', name: 'Mixed squad (232 sparks in game)', units: [['shida-omni', 'ubb'], ['kikuri-omni', 'sbb'], ['edea-omni', 'sbb'], ['zellha-omni', 'sbb'], ['rickel-omni', 'sbb'], ['behemoth-omni', 'sbb']], leads: [0, 5], pos: [2, 4, 3, 0, 5, 1], tap: [0, 3, 4, 5, 2, 1], observed: [84 / 294, 71 / 104, 6 / 120, 44 / 240, 21 / 32, 1], crits: [49 / 294, 16 / 104, 0, 0, 0, 3 / 6], sparks: 232 },
    { damage: '283M', name: 'Layout A (394 sparks in game)', pos: [1, 0, 5, 3, 2, 4], tap: [0, 1, 2, 3, 4, 5], observed: [146 / 252, 102 / 210, 128 / 186, 1, 1, 1], sparks: 394 },
    { damage: '69M', name: 'Layout B (168 sparks in game)', pos: [3, 2, 5, 0, 1, 4], tap: [0, 1, 2, 3, 4, 5], observed: [0, 84 / 210, 84 / 186, 0, 0, 0], sparks: 168 },
    // Spark Squad's own suggestion (Behemoth order as listed then)
    { damage: '191M', name: 'Layout D (401 sparks in game)', pos: [1, 3, 5, 0, 2, 4], tap: [1, 5, 0, 4, 2, 3], observed: [158 / 252, 102 / 210, 129 / 186, 0, 1, 1], sparks: 401 },
    { damage: '179M', name: 'Layout C (396 sparks in game)', pos: [1, 3, 5, 0, 2, 4], tap: [2, 0, 1, 3, 4, 5], observed: [153 / 252, 102 / 210, 129 / 186, 0, 1, 1], sparks: 396 },
    // Layout C's Behemoth order wasn't recorded; A, C, E is the order that fits
    // Same positions as A, different tap order (both orders known exactly): the middle Behemoths lose their sparks
    { damage: '122M', name: 'Layout E (390 sparks in game)', pos: [1, 0, 5, 2, 3, 4], tap: [2, 0, 1, 3, 4, 5], observed: [153 / 252, 102 / 210, 129 / 186, 0, 0, 1], sparks: 390 },
    // Spark Squad's pick at the time: all Behemoths sparked, but before Michele's spark buff was up
    // Spark Squad's pick with the every-unit safety margin (expected 256M): Michele, Shida, DUEL tapped first
    { damage: '280M', name: 'Layout L (400 sparks in game)', pos: [1, 3, 5, 0, 2, 4], tap: [0, 1, 2, 5, 3, 4], observed: [152 / 252, 102 / 210, 128 / 186, 1, 1, 1], crits: [1, 1, 180 / 186, 1, 1, 1], sparks: 400 },
    // Spark Squad's pick after the Shida teleport refit (expected 258M). Sparked less than predicted: no timing rule fits it
    // (DUEL hit 1 frame early, Shida 1 late), so taps aren't perfectly even; the safe score now wobbles every unit.
    { damage: '234M', name: 'Layout K (114 sparks in game)', pos: [0, 3, 4, 1, 2, 5], tap: [0, 3, 1, 5, 4, 2], observed: [48 / 252, 6 / 210, 42 / 186, 1, 1, 1], crits: [1, 1, 180 / 186, 1, 1, 1], sparks: 114 },
    // Spark Squad's pick after the tap-order buff fix (expected 259M): Michele first, every Behemoth after her
    { damage: '256M', name: 'Layout J (305 sparks in game)', pos: [1, 3, 5, 0, 2, 4], tap: [0, 3, 5, 4, 1, 2], observed: [138 / 252, 17 / 210, 132 / 186, 1, 1, 1], crits: [1, 1, 180 / 186, 1, 1, 1], sparks: 305 },
    // Spark Squad's safe pick at the time: Behemoths at D and F tapped before Michele (no spark buff), B after
    { damage: '188M', name: 'Layout I (294 sparks in game)', pos: [2, 0, 4, 3, 5, 1], tap: [2, 3, 5, 0, 1, 4], observed: [132 / 252, 12 / 210, 132 / 186, 1, 1, 1], sparks: 294 },
    // Spark Squad's pick at the time: friend's positions, Michele tapped 5th, so her spark buff came too late
    { damage: '145M', name: 'Layout H (409 sparks in game)', pos: [1, 0, 5, 3, 2, 4], tap: [4, 5, 0, 1, 2, 3], observed: [159 / 252, 102 / 210, 130 / 186, 1, 1, 1], sparks: 409 },
    { damage: '171M', name: 'Layout G (368 sparks in game)', pos: [3, 2, 5, 0, 1, 4], tap: [4, 0, 5, 1, 3, 2], observed: [180 / 252, 38 / 210, 132 / 186, 1, 1, 1], sparks: 368 },
  ],
};
function spReferenceCheck() {
  const runs = SP_REFERENCE.runs.filter((r) => (r.units || SP_REFERENCE.units).every(([id]) => DB.formById[id]));
  if (!runs.length) return null;
  const cfg = { ...Team.spark, attack: 'sbb', assist: 'off', frameDelay: 0, tele: {}, teleport: SP_TELE_DEFAULT, lock: {} };
  const built = new Map();
  const build = (units, tb, r0) => units.map(([id, kind], i) => {
    const { unit, form } = DB.formById[id], atk = arenaAttack(form, kind), sp = speedFor(unit, form, atk.kind, 3);
    const m = { slot: i, lead: (r0.leads || SP_REFERENCE.leads).includes(i), unit, form, atk, speed: sp.v, tele: SP_TELE_DEFAULT, melee: atk.attacks.some((a) => a.moveType === 'melee') };
    m.power = spUnitPower(m, form.bursts[atk.kind]?.effects, tb ? { ...tb[i] } : { ...form.stats.max });
    return m;
  }).map((m, _, all) => spTeamPass(m, all));
  return runs.map((r) => {
    const units = r.units || SP_REFERENCE.units, key = JSON.stringify(units) + (r.noSpheres ? ' no spheres' : '');
    if (!built.has(key)) { const tb = spTeamStatsFor(units, r.noSpheres), members = build(units, tb, r); built.set(key, { members, eng: spEngine(members, cfg), tb: !!tb }); }
    const { members, eng, tb } = built.get(key);
    const tap = r.tap, d = eng.detail(r.pos, tap);
    const predicted = members.map((_, mi) => { const h = d.filter((x) => x.mi === mi); return h.filter((x) => x.spark).length / h.length; });
    const rel = eng.reliable(r.pos, tap);
    return { ...r, predicted, members, reliable: rel.share, dmg: rel.dmg, exact: eng.score(r.pos, tap).share, raw: spRawDamage(spWithCrits(members, r.crits), r.pos, tap, cfg), tb };
  });
}

let spCache = { key: null, res: null };
let spSwapFrom = null;

function viewSpark() {
  ensureTeam();
  const cfg = Team.spark;
  $app.innerHTML = `
    <h1>Spark Squad</h1>
    <p class="muted">For regular quests: uses all six units from your <a href="#/team" class="link">Team Builder</a> squad (Leader, 4 subs and Friend).
      Finds the squad positions <b>and</b> the order to tap your units in so their hits spark the most. Every unit uses its own attack timings from Reborn's data
      (move type, start delay and the frame of every hit), melee units walk at their own move speed, and the timing rules come from the Brave Frontier wiki's Frame Data page. In the game, set Frame Delay MIN and MAX to the value shown here (0ms unless you change it; <b>Suggest</b> finds the delay that sparks the most) and enter units in the tap order shown.</p>
    <div class="filters">
      <label class="muted">Squad attack <select id="sp-attack" class="inp">${['normal', 'bb', 'sbb', 'ubb'].map((k) => `<option value="${k}" ${cfg.attack === k ? 'selected' : ''}>${SP_ATT[k]}${k === 'sbb' || k === 'ubb' ? ' (or best available)' : ''}</option>`).join('')}</select></label>
      <div class="chips" id="sp-assist" title="Match your in-game Spark Assist setting. With it on, hits that land a little further apart still spark."><span class="muted">Spark Assist&nbsp;</span>${[['off', 'Off'], ['on', 'On']].map(([k, l]) => `<button class="chip ${cfg.assist === k ? 'on' : ''}" data-assist="${k}">${l}</button>`).join('')}${cfg.assist === 'custom' ? `<span class="chip on">Custom</span> <select id="sp-window" class="inp">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((w) => `<option ${cfg.window === w ? 'selected' : ''}>${w}</option>`).join('')}</select> <span class="muted">frames</span>` : ''}</div>
      <div class="chips" id="sp-gspeed" title="Match the game's speed button (x1 / x2). It changes how Frame Delay is counted: at 1x 100ms adds 6 frames per tap, at 2x only 3."><span class="muted">Game speed&nbsp;</span>${['1x', '2x'].map((k) => `<button class="chip ${spGameSpeed(cfg) === k ? 'on' : ''}" data-gspeed="${k}">${k}</button>`).join('')}</div>
      <label class="muted" title="Your in-game Frame Delay from the Attack Order screen (set MIN and MAX the same). Even at 0ms each later tap starts 1 frame later. Each 100ms adds 6 frames per tap at 1x game speed, 3 at 2x.">Frame Delay <input id="sp-fd" class="inp" type="number" min="0" max="1000" step="10" value="${cfg.frameDelay || 0}" style="width:70px"> ms <button class="chip" id="sp-fd-find" title="Try every Frame Delay from 0 to ${SP_FD_MAX}ms and find the one that sparks the most">Suggest</button></label>
      <label class="muted" title="Teleport time for units you haven't set one for in the Units table. 39 fits Deadly Illusion Shida in real runs.">Teleport time <input id="sp-tp" class="inp" type="number" min="0" max="120" value="${cfg.teleport}" style="width:60px"> frames</label>
      <label class="muted" title="Only used for melee units with no wiki speed and none set by you">Default move speed <select id="sp-speed" class="inp">${[1, 2, 3, 4, 5].map((s) => `<option value="${s}" ${cfg.speed === s ? 'selected' : ''}>${SPEED_NAME[s]}</option>`).join('')}</select></label>
      <button class="chip on" id="sp-best">Use best placement + order</button>
    </div>
    <div id="sp-fd-out"></div>
    <div id="sp-body"></div>
    <details class="panel" style="margin-top:16px"><summary class="gold">How this is worked out</summary>
      <ul class="small">
        <li>Each hit lands at: <b>tap delay + movement + the attack's start delay + the hit's own frame</b> (60 frames = 1 second). Start delays and hit frames are Reborn's own data for each unit and attack. The rules were worked out from the Brave Frontier wiki's Frame Data page and then checked against real Reborn runs.</li>
        <li><b>Tap delay:</b> even at 0ms Frame Delay, each unit starts <b>1 frame</b> after the one tapped before it (measured in Reborn: the same positions tapped in a different order lost two Behemoth sparks; the original game used 2 frames). A Frame Delay adds more per tap, and how much depends on the <b>game speed</b>: at 1x it counts at 60 frames a second (100ms adds 6 frames), at 2x at 30 (100ms adds 3). Fitted on real runs at both speeds; 2x with a Frame Delay missed one test, so 1x is the safer speed for planned sparks. So tap order matters, and identical units need telling apart: the tap list names each one by its spot.</li>
        <li><b>Movement:</b> melee units walk to the enemy; the time depends on position and move speed type (wiki table, A closest, D furthest). Speed types come from the wiki and can be overridden per unit. Ranged units attack from where they stand. Teleporters take a fixed time from any spot. None of the wiki's measured teleporters are in Reborn, so the default is ${SP_TELE_DEFAULT} frames (fits Deadly Illusion Shida in real runs); set a unit's own time in the Units table if you know it.</li>
        <li><b>Sparks:</b> with Spark Assist off, a hit sparks only when another unit's hit lands on the <b>same frame</b>. This matches real runs. What Spark Assist on does isn't published; the tool assumes it also counts hits ${SP_ASSIST.on} frame apart. You can <a href="#" class="link" id="sp-custom">set the window yourself</a>${cfg.assist === 'custom' ? ` (now ±${cfg.window}; <a href="#" class="link" id="sp-uncustom">go back to On/Off</a>)` : ''}.</li>
        <li><b>Reborn corrections:</b> ranged attacks land 1 frame earlier than the data says, and ${Object.entries(SP_WALK_FIX).map(([k, v]) => `a speed ${k.slice(2)} unit in the ${SP_POS_NAME[k[0]].toLowerCase()} spot (${k[0]}) arrives ${Math.abs(v)} frame${Math.abs(v) === 1 ? '' : 's'} ${v < 0 ? 'earlier' : 'later'}`).join(', ')} than the wiki table says. This is the simplest set that predicts every Behemoth spark in five real runs against several enemies. Other spots and speeds use the table as is; single-enemy fights haven't been tested.</li>
        <li><b>Buffs:</b> Atk, crit and similar buffs from this turn's bursts count for every attack. <b>Spark damage buffs</b> (like Michele's +300%) only help units <b>tapped after</b> the unit that gives them, however long anyone takes to reach the enemy; a unit's own self-spark buff always counts. Found from per-unit damage in five real runs: DUEL-FGXVM did 7M when tapped before Michele and 27M after; a Behemoth's spark did about 25M before her and 67-77M after. So tap spark-buff units early. Buffs of the same type don't stack (the highest counts). <b>Crit damage buffs</b> (like Michele's +300%) are left out: counting them put a buff-light squad at 13M when it really did 31M. Crits themselves swing real damage a lot (the same layout did 99M and 108M, Zephyr landing 66 vs 132 crits), so calibration uses each real run's CRI counts.</li>
        <li><b>Elemental buffs:</b> SBB buffs that add elements (Deadly Illusion Shida gives the party all six) or raise elemental weakness damage count too, by the same tap-order rule: units tapped after the giver hit more enemies on a weakness. A weakness hit does +50% plus every weakness bonus (leader and friend leader skills, the unit's extra skill, the best SBB buff). How many enemies are weak is fitted to the real runs (the Load Conditions test enemies, about ${(SP_WEAK_SHARE * 100).toFixed(1)}% per element), so it's a small effect there and bigger against enemies you know are weak.</li>
        <li><b>Enemies and skills:</b> the test fight has ${SP_ENEMIES} enemies, so an AoE attack counts ${SP_ENEMIES} times and a single-target or random attack once per hit. Leader skills (leader and friend) and extra skills that add <b>BB/SBB/UBB damage</b> (like Mechanic Goddess Lilith's +200%) are added to every burst modifier. Bursts that make the party <b>ignore enemy DEF</b> (Sacred Teachings Zephyr's extra skill) aren't counted: tapping Zephyr early did less damage in a real run, not more. Own-Atk buffs ("ATK +X% (self)") add on top of party Atk buffs. Spark buffs from leader and extra skills are left out: counting them fit the real runs worse.</li>
        <li><b>Safety margin:</b> walk times are fitted to real runs and may be a frame off, and real taps aren't perfectly even (one run lost about 25M because DUEL-FGXVM hit 1 frame early and Shida 1 frame late). So layouts are ranked by a <b>safe score</b>: the average over every unit landing up to ${SP_MARGIN.walk} frame early or late. A layout that only works if every frame is exact ranks below one with room to spare.</li>
        <li><b>Best for Damage</b> (default) estimates each hit as (Atk with buffs + flat Atk) × the attack's modifier × expected crit bonus × spark bonus (+50% plus spark damage buffs), using each unit's stats from Team Builder. It's shown as a share of the most this squad could do with every hit sparked, and as an expected in-game damage figure calibrated on real runs. Enemy element, defence and debuffs are left out. <b>Sparks only</b> just counts the share of damage that sparks, each unit's attack counting equally. Every placement is tried with every tap order.</li>
        <li>Not modelled: which enemy each unit targets when there are several, and the damage or BC bonuses themselves.</li>
      </ul>
      <div id="sp-check"></div></details>`;
  const upd = () => { Team.save(); renderSpark(); };
  document.getElementById('sp-attack').onchange = (e) => { cfg.attack = e.target.value; upd(); };
  document.getElementById('sp-window')?.addEventListener('change', (e) => { cfg.window = +e.target.value; upd(); });
  document.getElementById('sp-gspeed').onclick = (e) => { const k = e.target.dataset.gspeed; if (!k) return; cfg.gameSpeed = k; cfg.pos = cfg.order = null; document.getElementById('sp-fd-out').innerHTML = ''; Team.save(); viewSpark(); };
  document.getElementById('sp-assist').onclick = (e) => { const k = e.target.dataset.assist; if (!k) return; cfg.assist = k; Team.save(); viewSpark(); };
  document.getElementById('sp-custom').onclick = (e) => { e.preventDefault(); cfg.window = spWin(cfg); cfg.assist = 'custom'; Team.save(); viewSpark(); };
  document.getElementById('sp-uncustom')?.addEventListener('click', (e) => { e.preventDefault(); cfg.assist = 'off'; Team.save(); viewSpark(); });
  document.getElementById('sp-fd').onchange = (e) => { cfg.frameDelay = Math.max(0, Math.min(1000, Math.round(+e.target.value) || 0)); e.target.value = cfg.frameDelay; cfg.pos = cfg.order = null; upd(); };
  document.getElementById('sp-fd-find').onclick = (e) => { e.preventDefault(); spSuggestDelay(); };
  document.getElementById('sp-tp').onchange = (e) => { cfg.teleport = Math.max(0, Math.round(+e.target.value) || 0); upd(); };
  document.getElementById('sp-speed').onchange = (e) => { cfg.speed = +e.target.value; upd(); };
  document.getElementById('sp-best').onclick = () => { const r = spCache.res; if (r?.best) { applyArrangement(r.members, r.best.pos, r.best.tap); upd(); } };
  renderSpark();
  renderSparkCheck();
}

// Frame Delay search: runs the full placement + order search at every Frame Delay the game can tell apart
// (each step of 10ms that changes the tap gap by a whole frame) and ranks them like the layout search does:
// Must spark units first, then the safe score, then the exact score; ties go to the shorter delay.
const SP_FD_MAX = 1000, SP_FD_STEP = 10; // the game allows 0 to 1000ms
let spFdRun = 0;
async function spSuggestDelay() {
  const cfg = Team.spark, out = document.getElementById('sp-fd-out');
  const members = spMembers(cfg);
  if (!members.length || members.length < 2) { out.innerHTML = '<div class="note">Frame Delay only matters with two or more attacking units.</div>'; return; }
  const run = ++spFdRun, G = spGoal(cfg), seen = new Set(), rows = [];
  const delays = [];
  for (let ms = 0; ms <= SP_FD_MAX; ms += SP_FD_STEP) { const f = spFdFrames(ms, cfg); if (!seen.has(f)) { seen.add(f); delays.push([ms, f]); } }
  const hasMust0 = members.some((m) => (cfg.must || {})[m.form.id]);
  const better = (x, y) => (hasMust0 && Math.abs(x.b.mustBest - y.b.mustBest) > 1e-9 ? x.b.mustBest > y.b.mustBest : x.b.safe > y.b.safe + 1e-9);
  const t0 = performance.now();
  for (let i = 0; i < delays.length; i++) {
    const [ms, f] = delays[i];
    const lead = rows.reduce((p, x) => (!p || better(x, p) ? x : p), null);
    const each = i ? (performance.now() - t0) / i : 0, left = Math.ceil((each * (delays.length - i)) / 1000);
    out.innerHTML = `<div class="panel"><b>Finding the best Frame Delay…</b> <button class="chip x" id="sp-fd-stop">Stop</button>
      <div class="muted small">Checking ${ms}ms (${i + 1} of ${delays.length})${i ? ` · about ${left}s left` : ''}. Every placement and tap order is tried at each delay.</div>
      <progress max="${delays.length}" value="${i}" style="width:100%;margin-top:6px"></progress>
      ${lead ? `<div class="small">Best so far: <b>${lead.ms}ms</b> · ${pct(lead.b.share)} sparks · safe score ${pct(lead.b.safe)}</div>` : ''}</div>`;
    document.getElementById('sp-fd-stop').onclick = () => { spFdRun++; out.innerHTML = ''; };
    await new Promise((r) => setTimeout(r, 0));
    if (run !== spFdRun) return;
    const c = { ...cfg, frameDelay: ms };
    const r = spOptimize(members, c, spEngine(members, c));
    if (r.best) rows.push({ ms, f, b: r.best });
  }
  if (run !== spFdRun) return;
  const hasMust = members.some((m) => (cfg.must || {})[m.form.id]);
  const topMust = Math.max(...rows.map((x) => x.b.mustBest));
  const SAFE_TIE = 0.01; // safe scores within 1 point count as a tie, then the higher exact score wins
  const mustOk = (x) => x.b.mustBest >= topMust - 1e-9;
  const topSafe = Math.max(...rows.filter(mustOk).map((x) => x.b.safe));
  const tier = (x) => (!mustOk(x) ? 0 : x.b.safe >= topSafe - SAFE_TIE ? 2 : 1); // 2 = within 1 point of the best safe score
  rows.sort((x, y) => tier(y) - tier(x) || (tier(x) === 2 ? y.b[G] - x.b[G] : y.b.safe - x.b.safe) || y.b.safe - x.b.safe || x.ms - y.ms);
  const cur = rows.find((x) => x.ms === (cfg.frameDelay || 0)) || rows.find((x) => x.f === spFdFrames(cfg.frameDelay, cfg));
  const line = (x, k) => `<tr${k === 0 ? ' class="gold"' : ''}><td><b>${x.ms}ms</b></td><td>${pct(x.b.share)}</td><td>${pct(x.b.safe)}</td>${hasMust ? `<td>${Math.round(x.b.mustBest * 100)}%</td>` : ''}<td>${x.b.sparked}</td><td><button class="chip ${k === 0 ? 'on' : ''}" data-fd-use="${x.ms}">Use</button></td></tr>`;
  const top = rows.slice(0, 5);
  if (cur && !top.includes(cur)) top.push(cur);
  out.innerHTML = `<div class="panel"><h2>Suggested Frame Delay</h2>
    <div class="score-big">${rows[0].ms}ms <span class="muted small">at ${spGameSpeed(cfg)} game speed</span></div>
    ${spGameSpeed(cfg) === '2x' && rows[0].ms > 0 ? '<div class="note warn">At 2x, Frame Delay timing missed one of six real tests (Behemoth sparked 0 of 6 instead of all). 1x has matched every test, so play at 1x for planned sparks if you can.</div>' : ''}
    <div class="muted small">Checked ${rows.length} Frame Delays from 0 to ${SP_FD_MAX}ms with every placement and tap order at each. Ranked the same way as layouts${hasMust ? ': Must spark units first, then' : ' by'} the safe score (within 1 point, the higher spark % wins). Set Frame Delay MIN and MAX to the same value in the game.</div>
    <table class="mini" style="margin-top:8px"><thead><tr><th>Frame Delay</th><th>Sparks</th><th>Safe score</th>${hasMust ? '<th>Must spark</th>' : ''}<th>Hits</th><th></th></tr></thead>
    <tbody>${top.map((x) => line(x, rows.indexOf(x))).join('')}</tbody></table>
    ${cur ? `<div class="muted small" style="margin-top:6px">Your current ${cfg.frameDelay || 0}ms: ${pct(cur.b.share)} sparks, safe score ${pct(cur.b.safe)}.</div>` : ''}
    <button class="chip x" id="sp-fd-close" style="margin-top:6px">Close</button></div>`;
  document.getElementById('sp-fd-close').onclick = () => { out.innerHTML = ''; };
  out.querySelectorAll('[data-fd-use]').forEach((b) => (b.onclick = () => {
    const x = rows.find((r) => r.ms === +b.dataset.fdUse);
    cfg.frameDelay = x.ms; document.getElementById('sp-fd').value = x.ms;
    applyArrangement(members, x.b.pos, x.b.tap); Team.save(); renderSpark();
    out.querySelectorAll('tr').forEach((tr) => tr.classList.toggle('gold', tr.contains(b)));
  }));
}

function applyArrangement(members, pos, tap) {
  const cfg = Team.spark;
  cfg.pos = Object.fromEntries(members.map((m, mi) => [m.slot, pos[mi]]));
  cfg.order = members.map((m, mi) => [tap[mi], m.slot]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

function renderSpark() {
  const cfg = Team.spark, body = document.getElementById('sp-body');
  if (!Team.slots.some(Boolean)) { body.innerHTML = '<div class="panel empty">Your team is empty. <a href="#/team" class="link">Build a team first</a>.</div>'; return; }
  const members = spMembers(cfg);
  const unitsTable = spUnitsTable(cfg);
  if (!members.length) { body.innerHTML = `${unitsTable}<div class="panel empty">No unit is set to attack.</div>`; bindUnits(); return; }

  const eng = spEngine(members, cfg);
  const key = JSON.stringify([members.map((m) => [m.form.id, m.atk.kind, m.speed]), spWin(cfg), cfg.frameDelay || 0, spGameSpeed(cfg), members.map((m) => m.tele), spLocks(members, cfg), cfg.goal === 'sparks', members.map((m) => !!(cfg.must || {})[m.form.id]), members.map((m) => m.power.stats)]);
  if (spCache.key !== key) spCache = { key, res: { ...spOptimize(members, cfg, eng), members } };
  const res = spCache.res; res.members = members;
  const best = res.best;

  // current arrangement: saved one if it still fits this squad, otherwise the best
  const n = members.length;
  let pos = members.map((m) => cfg.pos?.[m.slot]);
  let order = (cfg.order || []).filter((s) => members.some((m) => m.slot === s));
  const okPos = pos.every((p) => Number.isInteger(p) && p >= 0 && p < 6) && new Set(pos).size === n;
  const okLocks = spOrderOk(order.map((s) => members.findIndex((m) => m.slot === s)), res.locks);
  if (!okPos || order.length !== n || !okLocks) { applyArrangement(members, best.pos, best.tap); Team.save(); pos = best.pos.slice(); order = cfg.order.slice(); }
  const tap = members.map((m) => order.indexOf(m.slot));
  const exact = eng.score(pos, tap), hits = eng.detail(pos, tap);
  const G = spGoal(cfg);
  const cur = res.single ? { ...eng.reliable(pos, tap), exact: exact[G] } : { ...exact, exact: exact[G] };
  const curSafe = spSafe(eng, res.engLate, pos, tap, G);
  const isBest = curSafe >= best.safe - 1e-9 && exact.must >= best.mustBest - SP_MUST_SLACK;
  const allSame = Math.abs(best[G] - res.worst[G]) < 1e-9;
  const buffRows = eng.buffs(pos, tap);

  const atPos = Array(6).fill(null); members.forEach((m, mi) => (atPos[pos[mi]] = mi));
  const cell = (p) => {
    const mi = atPos[p], m = mi != null ? members[mi] : null;
    const pick = spSwapFrom === p ? ' picked' : '';
    if (!m) return `<button class="pos empty${pick}" data-p="${p}"><span class="pos-l">${SP_POS[p]}</span><span class="muted small">${SP_POS_NAME[SP_POS[p]]}</span><span class="muted small">free spot</span></button>`;
    const walk = m.atk.attacks.map((a) => spTravel(a.moveType, p, m, cfg));
    return `<button class="pos el-${m.unit.element}${pick}" data-p="${p}"><span class="pos-l">${SP_POS[p]}</span><span class="tap-no" title="Tap order">${tap[mi] + 1}</span>
      ${thumbImg(m.unit, m.form, 'sm')}<span class="pos-n">${esc(m.form.name)}${m.slot === 0 ? ' <span class="gold">(Leader)</span>' : m.slot === 5 ? ' <span class="muted">(Friend)</span>' : ''}</span>
      <span class="muted small">${esc(SP_ATT[m.atk.kind])} · ${m.melee ? `walks ${Math.max(...walk)}f` : [...new Set(m.atk.attacks.map((a) => a.moveType))].join('/')}</span></button>`;
  };
  const lockedAt = new Set(res.locks.map(([, k]) => k));
  const canSwap = (k, j) => j >= 0 && j < n && !lockedAt.has(k) && !lockedAt.has(j);
  const orderList = order.map((slot, k) => {
    const mi = members.findIndex((m) => m.slot === slot), m = members[mi];
    const lockIcon = lockedAt.has(k) ? ' <span class="gold" title="Locked to this tap number in the Units table">🔒</span>' : '';
    return `<li><span class="tap-no">${k + 1}</span>${thumbImg(m.unit, m.form, 'sm')}<span class="ord-n">${esc(m.form.name)} <span class="muted small">(${SP_POS[pos[mi]]} · ${SP_POS_NAME[SP_POS[pos[mi]]].toLowerCase()})</span>${lockIcon}<br><span class="muted small">${res.orderMatters ? `starts frame ${spOrderDelay('', k, cfg)} · ` : ''}first hit at frame ${Math.min(...hits.filter((h) => h.mi === mi).map((h) => h.t))}</span></span>
      <span class="ord-btns"><button class="chip x" data-up="${k}" ${canSwap(k, k - 1) ? '' : 'disabled'} title="Tap earlier">▲</button><button class="chip x" data-down="${k}" ${canSwap(k, k + 1) ? '' : 'disabled'} title="Tap later">▼</button></span></li>`;
  }).join('');
  const maxT = Math.max(1, ...hits.map((h) => h.t));
  const timeline = order.map((slot) => {
    const mi = members.findIndex((m) => m.slot === slot), m = members[mi];
    return `<div class="tl-row"><span class="tl-name">${tap[mi] + 1}. ${SP_POS[pos[mi]]} · ${esc(m.form.name)}</span><div class="tl-track">
      ${hits.filter((h) => h.mi === mi).map((h) => `<i class="${h.spark ? 'sp' : ''}" style="left:${(h.t / maxT) * 100}%" title="frame ${h.t}${h.spark ? ' · spark' : ''}"></i>`).join('')}</div></div>`;
  }).join('');
    const mustNames = members.filter((m) => (cfg.must || {})[m.form.id]).map((m) => esc(m.form.name));
    const mustNote = !mustNames.length ? '' : best.mustBest >= 1 - 1e-9 ? `<span class="gold">✓ Every hit sparks for: ${mustNames.join(', ')}</span>` : `<span class="warn">No layout sparks every hit for ${mustNames.join(', ')}; best possible: ${Math.round(best.mustBest * 100)}% of the weakest one's hits.</span>`;
  const bestText = (() => {
    const bpos = best.pos.map((p, mi) => [SP_POS[p], members[mi]]);
    const border = members.map((m, mi) => [best.tap[mi], m, mi]).sort((a, b) => a[0] - b[0]).map(([, m, mi]) => `${esc(m.form.name)} (${SP_POS[best.pos[mi]]})`);
    return `${bpos.sort((a, b) => a[0].localeCompare(b[0])).map(([p, m]) => `<b>${p}</b> ${esc(m.form.name)}`).join(' · ')}${res.orderMatters ? `<br>Tap order: ${border.join(' → ')}` : ''}`;
  })();

  body.innerHTML = `${unitsTable}
    <div class="cols">
      <div>
        <div class="panel"><h2>Squad positions</h2>
          <div class="squad">${SP_POS.map((_, p) => cell(p)).join('')}</div>
          <div class="muted small" style="margin-top:8px">Numbers in the corner are the tap order. Click one spot, then another, to swap them (a free spot works too).
            ${res.posMatters ? '' : '<br><b>No melee units:</b> positions don\'t change anything for this squad.'}</div>
        </div>
        <div class="panel"><h2>Tap order</h2>
          ${res.orderMatters ? `<ol class="tap-order">${orderList}</ol><div class="muted small" style="margin-top:6px">Enter units in this order in the game's Attack Order screen, with Frame Delay MIN and MAX at ${cfg.frameDelay || 0}ms and the game at ${spGameSpeed(cfg)} speed. Identical units: tap the one in the spot shown.</div>`
            : '<div class="muted">Only one unit, so there is no tap order to plan.</div>'}
        </div>
      </div>
      <div class="panel"><h2>Result</h2>
        ${G === 'dmg' ? `<div class="score-big">${pct(cur.dmg)}<span class="muted small"> of this squad's best possible damage</span></div><div class="muted small">100% would mean every hit sparks. ${pct(cur.share)} of damage sparks.</div>`
          : `<div class="score-big">${pct(cur.share)}<span class="muted small"> of damage sparks</span></div>`}
        <div class="muted">${cur.sparked} of ${eng.hitCount} hits spark with this placement${res.orderMatters ? ' and order' : ''}.</div>
        <div class="muted small" title="Layouts are ranked by this safe score, so the pick still works if a walk or a tap is a frame off.">Safe score: <b>${pct(curSafe)}</b> averaged over each unit landing up to ${SP_MARGIN.walk} frame early or late. Layouts are ranked by this.</div>
        ${(() => { const pr = spProvenRun(members); if (!pr) return ''; const same = pr.pos.every((p, i) => p === pos[i]) && pr.tap.every((t, i) => t === tap[i]); return `<div class="note ok">Proven in a real run: <b>${esc(pr.run.name.split(' (')[0])}</b> did <b>${pr.run.damage}</b> with this squad. ${same ? 'That is the arrangement shown now.' : '<button class="chip on" id="sp-proven">Use it</button>'} <span class="small muted">Real results beat estimates; prefer it unless you want to test something new.</span></div>`; })()}
        ${mustNote ? `<div class="note">${mustNote} ${exact.must < best.mustBest - SP_MUST_SLACK ? `<br>The arrangement shown now sparks only ${Math.round(exact.must * 100)}%.` : `Shown now: ${Math.round(exact.must * 100)}% of hits spark.`}</div>` : ''}
        ${allSame ? '<div class="note">Every placement and order scores the same for this squad.</div>'
          : isBest ? `<div class="note ok">This is the safest strong placement and order found${res.locks.length ? ' with your tap-order locks' : ''}.</div>`
          : `<div class="note">Best found: <b>${pct(best[G])}</b>${G === 'dmg' ? ` damage (${pct(best.share)} sparks)` : ` (${best.sparked} hits)`}, safe score ${pct(best.safe)}.<br><span class="small">${bestText}</span><br><button class="chip on" id="sp-best2" style="margin-top:6px">Use it</button></div>`}
        <div class="muted small" style="margin-top:8px">${allSame ? '' : `Worst possible (exact timing): ${pct(res.worst[G])}. `}${res.checked.toLocaleString()} placement and order combinations checked in ${Math.round(res.ms)} ms.</div>
        ${SP_BUFF_TIMING ? spBuffPanel(members, buffRows, order, pos) : ''}
        <h2 style="margin-top:14px">Hit timeline</h2>
        <div class="tl">${timeline}</div>
        <div class="muted small"><i class="tl-key sp"></i> sparking hit &nbsp; <i class="tl-key"></i> lone hit · frame 0 (first tap) to ${maxT}</div>
      </div>
    </div>`;
  bindUnits();
  document.getElementById('sp-proven')?.addEventListener('click', () => { const pr = spProvenRun(members); applyArrangement(members, pr.pos, pr.tap); Team.save(); renderSpark(); });
  document.getElementById('sp-best2')?.addEventListener('click', () => { applyArrangement(members, best.pos, best.tap); Team.save(); renderSpark(); });
  body.querySelector('.squad').onclick = (e) => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    const p = +b.dataset.p;
    if (spSwapFrom == null) { spSwapFrom = p; renderSpark(); return; }
    if (spSwapFrom !== p) {
      const next = pos.slice(), a = next.indexOf(spSwapFrom), c = next.indexOf(p);
      if (a >= 0) next[a] = p; if (c >= 0) next[c] = spSwapFrom;
      cfg.pos = Object.fromEntries(members.map((m, mi) => [m.slot, next[mi]])); Team.save();
    }
    spSwapFrom = null; renderSpark();
  };
  body.querySelector('.tap-order')?.addEventListener('click', (e) => {
    const up = e.target.closest('[data-up]'), down = e.target.closest('[data-down]');
    const k = up ? +up.dataset.up : down ? +down.dataset.down : null; if (k == null) return;
    const j = up ? k - 1 : k + 1;
    [cfg.order[k], cfg.order[j]] = [cfg.order[j], cfg.order[k]]; Team.save(); renderSpark();
  });
}

// Per-unit settings: which attack it uses and (for melee units) its move speed
function spUnitsTable(cfg) {
  const rows = Team.slots.map((s, i) => {
    if (!s) return '';
    const { unit, form } = DB.formById[s.form];
    const att = cfg.att[form.id] || '';
    const atk = arenaAttack(form, att === 'skip' ? cfg.attack : att || cfg.attack);
    const moves = atk.attacks.map((a) => `${a.moveType}${a.startDelayFrames ? ` +${a.startDelayFrames}f` : ''}`).join(', ');
    const tp = atk.attacks.some((a) => a.moveType === 'teleport') && att !== 'skip';
    const ownTele = cfg.tele?.[unit.id];
    const nh = atk.attacks.reduce((x, a) => x + a.hitFrames.length, 0);
    const own = MoveSpeed.get(unit.id), wiki = wikiSpeed(form, atk.kind);
    const lock = (cfg.lock || {})[form.id] || '';
    const must = !!(cfg.must || {})[form.id];
    const nAtk = Team.slots.filter((x) => x && (cfg.att[x.form] || cfg.attack) !== 'skip').length;
    const anyMelee = form.normalAttack?.moveType === 'melee' || Object.values(form.bursts || {}).some((b) => b.attacks?.some((a) => a.moveType === 'melee'));
    return `<tr class="${att === 'skip' ? 'off' : ''}"><td>${ROLES[i]}</td>
      <td><a href="#/unit/${encodeURIComponent(unit.id)}/${encodeURIComponent(form.id)}" class="cmp-unit">${thumbImg(unit, form, 'sm')}<span>${esc(form.name)}</span></a></td>
      <td><select class="inp" data-att="${esc(form.id)}">${Object.entries(SP_ATT).map(([k, l]) => `<option value="${k}" ${k === att ? 'selected' : ''}>${k === '' ? `${l} (${SP_ATT[cfg.attack]})` : l}</option>`).join('')}</select></td>
      <td>${att === 'skip' ? '<span class="muted small">—</span>' : `<select class="inp${lock ? ' set' : ''}" data-lock="${esc(form.id)}" title="Lock this unit to a tap number; the search only tries orders that keep it there"><option value="">Any</option>${Array.from({ length: Math.max(nAtk, lock || 0) }, (_, k) => k + 1).map((v) => `<option value="${v}" ${lock === v ? 'selected' : ''}>${v === 1 ? '1st 🔒' : v === 2 ? '2nd 🔒' : v === 3 ? '3rd 🔒' : `${v}th 🔒`}</option>`).join('')}</select><br><label class="small${must ? ' gold' : ' muted'}" style="white-space:nowrap" title="The search only picks positions and tap orders where every hit of this unit sparks (or as many as possible)"><input type="checkbox" data-must="${esc(form.id)}" ${must ? 'checked' : ''}> Must spark</label>`}</td>
      <td class="small">${att === 'skip' ? '<span class="muted">—</span>' : `${esc(SP_ATT[atk.kind])} · ${nh} hits<br><span class="muted">${esc(moves)}</span>${tp ? `<br><label class="muted" title="Frames this unit takes to teleport to the enemy. Leave empty to use the default (${cfg.teleport}).">teleport <input class="inp${ownTele != null ? ' set' : ''}" data-tele="${esc(unit.id)}" type="number" min="0" max="120" placeholder="${cfg.teleport}" value="${ownTele ?? ''}" style="width:56px">f</label>` : ''}`}</td>
      <td>${anyMelee ? `<select class="inp${own ? ' set' : ''}" data-speed="${esc(unit.id)}"><option value="">${wiki ? `Wiki: ${SPEED_NAME[wiki]}` : `Not on wiki (uses ${cfg.speed})`}</option>${[1, 2, 3, 4, 5].map((v) => `<option value="${v}" ${own === v ? 'selected' : ''}>${SPEED_NAME[v]}</option>`).join('')}</select>` : '<span class="muted small">never walks</span>'}</td></tr>`;
  }).join('');
  return `<div class="panel"><h2>Units</h2><div style="overflow-x:auto"><table class="sp-units stack"><thead><tr><th></th><th>Unit</th><th>Attack this turn</th><th title="Lock a unit to tap 1st, 2nd…">Tap order</th><th>Timing (Reborn data)</th><th>Move speed</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="muted small" style="margin-top:6px">Timing shows each attack's move type and start delay. Tap order locks a unit to that tap number (for example 1st to make sure it attacks first); the best order is then found around it. Move speeds come from the Brave Frontier wiki; pick one to override it (saved per unit, also used by the Arena).</div></div>`;
}
function bindUnits() {
  const cfg = Team.spark;
  document.querySelectorAll('[data-att]').forEach((el) => (el.onchange = () => {
    if (el.value) cfg.att[el.dataset.att] = el.value; else delete cfg.att[el.dataset.att];
    cfg.pos = cfg.order = null; Team.save(); renderSpark();
  }));
  document.querySelectorAll('[data-must]').forEach((el) => (el.onchange = () => {
    cfg.must ||= {};
    if (el.checked) cfg.must[el.dataset.must] = true; else delete cfg.must[el.dataset.must];
    cfg.pos = null; cfg.order = null; // re-pick the layout
    Team.save(); renderSpark();
  }));
  document.querySelectorAll('[data-lock]').forEach((el) => (el.onchange = () => {
    cfg.lock ||= {};
    const v = +el.value || 0;
    for (const [f, k] of Object.entries(cfg.lock)) if (k === v) delete cfg.lock[f]; // one unit per tap number
    if (v) cfg.lock[el.dataset.lock] = v; else delete cfg.lock[el.dataset.lock];
    cfg.pos = cfg.order = null; Team.save(); renderSpark();
  }));
  document.querySelectorAll('[data-tele]').forEach((el) => (el.onchange = () => {
    cfg.tele ||= {};
    if (el.value === '') delete cfg.tele[el.dataset.tele]; else cfg.tele[el.dataset.tele] = Math.max(0, Math.round(+el.value) || 0);
    Team.save(); renderSpark();
  }));
  document.querySelectorAll('[data-speed]').forEach((el) => (el.onchange = () => { MoveSpeed.set(el.dataset.speed, +el.value || null); renderSpark(); }));
}

// Shows how the model's predictions compare with the real runs it was checked against.
function renderSparkCheck() {
  const el = document.getElementById('sp-check'); if (!el) return;
  const rows = spReferenceCheck(); if (!rows) { el.innerHTML = ''; return; }
  const short = (m) => esc(m.form.name.replace(/^(Ultimate|Deadly Illusion|Vesta Padma|Divine Storm) /, ''));
  const names = rows[0].members.map(short);
  const same = rows.filter((r) => !r.units); // runs of the original squad, for the damage ranking
  const p = (x) => `${Math.round(x * 100)}%`;
  el.innerHTML = `<h3 style="margin-top:10px">Checked against real runs</h3>
    <div class="muted small">Real Reborn runs against several enemies (Frame Delay 0ms, Spark Assist off), each repeated with identical sparks. All use the same squad with different positions and tap orders; A and E have the same positions and differ only in tap order; G and H spark all three Behemoths but before Michele's spark buff is up. Share of each unit's hits that sparked, in game vs predicted:</div>
    <div style="overflow-x:auto"><table class="sp-units small"><thead><tr><th></th>${names.map((n) => `<th>${n}</th>`).join('')}<th>Sparks in game</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td><b>${esc(r.name)}</b><br>in game</td>${r.observed.map((x, i) => `<td>${short(r.members[i]) !== names[i] ? `<span class="muted">${short(r.members[i])}</span><br>` : ''}${p(x)}</td>`).join('')}<td rowspan="2">${r.sparks}</td></tr>
      <tr><td class="muted">predicted</td>${r.predicted.map((x, i) => `<td class="${Math.abs(x - r.observed[i]) <= 0.1 ? 'up' : 'down'}">${p(x)}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>
    <div class="muted small">Single-hit units (Behemoth) are all-or-nothing: one frame decides whether they spark.</div>`;
}

// Which buffs each unit's attack gets in time, in tap order
function spBuffPanel(members, rows, order, pos) {
  const atkBuff = (b) => b.party && b.type !== 'spark_dmg' && b.type !== 'self_spark';
  const givers = members.map((m, i) => [m, i]).filter(([m]) => m.power.buffs.some(atkBuff));
  const sparkers = members.map((m, i) => [m, i]).filter(([m]) => m.power.buffs.some((b) => b.party && b.type === 'spark_dmg'));
  if (!givers.length && !sparkers.length) return '';
  const list = (o) => Object.entries(o).filter(([, v]) => v).map(([k]) => SP_BUFF_NAME[k]).join(', ');
  const lines = order.map((slot) => {
    const mi = members.findIndex((m) => m.slot === slot), m = members[mi], r = rows[mi];
    const missed = givers.filter(([g, gi]) => gi !== mi && !(rows[gi].land < r.calc)).map(([g, gi]) => `${esc(g.form.name)} (lands frame ${rows[gi].land})`);
    return `<li><b>${esc(m.form.name)}</b> <span class="muted">(${SP_POS[pos[mi]]})</span>: attack starts frame ${r.calc}${m.power.buffs.some((b) => b.party) ? `, its buffs land frame ${r.land}` : ''}.
      ${!givers.length ? '' : missed.length ? `<span class="down">Misses Atk/crit buffs from ${missed.join(', ')}.</span>` : '<span class="up">Gets every Atk/crit buff in time.</span>'}</li>`;
  }).join('');
  return `<h2 style="margin-top:14px">Buff timing</h2>
    <div class="muted small">Atk, crit and similar buffs count only if they land before an attack starts; spark damage buffs count for any sparking hit after they land.
    ${givers.length ? `Atk/crit party buffs: ${givers.map(([g]) => `<b>${esc(g.form.name)}</b> (${list(Object.fromEntries(g.power.buffs.filter(atkBuff).map((b) => [b.type, 1])))})`).join('; ')}.` : ''}
    ${sparkers.length ? `Spark damage buffs (count on every sparking hit after they land): ${sparkers.map(([g, gi]) => `<b>${esc(g.form.name)}</b> from frame ${rows[gi].land}`).join(', ')}.` : ''}</div>
    <ul class="small buff-tl">${lines}</ul>`;
}
