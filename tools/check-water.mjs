// 可重跑的水分平衡檢查：node tools/check-water.mjs [種子,種子,...]
// 每個情境從同一個暖機後狀態套用事件（強度同遊戲設定），追蹤 8000 Tick，回報：
//   滅絕局數、水分範圍、最低生長／發芽倍率，以及各物種平均數量相對「無事件」基準的變化。
// 單張水分牌的驗收目標（PR #5 討論）：某物種平均數量變化 ≥ 15%（明顯可見），且至少 10/12 個種子沒有物種滅絕。
import { createInitialState, DEFAULT_PARAMS } from '../src/engine/state.js';
import { tick } from '../src/engine/tick.js';
import { applyModifier } from '../src/engine/game.js';
import { waterFactor, germinationWaterFactor } from '../src/engine/water.js';

const P = DEFAULT_PARAMS;
const seeds = process.argv[2] ? process.argv[2].split(',').map(Number) : [101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112];
const WARMUP = 5000, AFTER = 8000, SAMPLE = 10;
const MIN_VISIBLE_CHANGE = 0.15, MIN_SURVIVE_RATIO = 10 / 12;
const SINGLE = ['ev_drought', 'ev_rainy_season', 'human_irrigation', 'human_wetland'];
// 多牌案例在同一狀態套用，用於檢查組合效果；並非完整回合選牌的勝率測試，允許滅絕。
const cases = {
  baseline: [], ...Object.fromEntries(SINGLE.map((id) => [id, [id]])),
  wetland_and_rain: ['human_wetland', 'ev_rainy_season'],
  irrigation_and_drought: ['human_irrigation', 'ev_drought'],
  repeated_wetland: ['human_wetland', 'human_wetland', 'human_wetland'],
};
const ids = createInitialState(P, seeds[0]).species.map((x) => x.id);
const label = Object.fromEntries(createInitialState(P, seeds[0]).species.map((x) => [x.id, x.label]));

function track(state) {
  const sum = Object.fromEntries(ids.map((id) => [id, 0]));
  const r = { extinct: new Set(), minWater: 100, maxWater: 0, minGrowth: 1, minGermination: 1, mean: {} };
  let n = 0;
  for (let i = 1; i <= AFTER; i++) {
    state = tick(state, P);
    r.minWater = Math.min(r.minWater, state.water.level);
    r.maxWater = Math.max(r.maxWater, state.water.level);
    r.minGrowth = Math.min(r.minGrowth, waterFactor(state, P));
    r.minGermination = Math.min(r.minGermination, germinationWaterFactor(state, P));
    for (const s of state.species) if (s.count === 0 && s.seeds === 0) r.extinct.add(s.id);
    if (i % SAMPLE === 0) { for (const s of state.species) sum[s.id] += s.count; n++; }
  }
  for (const id of ids) r.mean[id] = sum[id] / n;
  return r;
}

const runs = Object.fromEntries(Object.keys(cases).map((id) => [id, []]));
for (const seed of seeds) {
  let base = createInitialState(P, seed);
  for (let i = 0; i < WARMUP; i++) base = tick(base, P);
  for (const [id, picks] of Object.entries(cases)) runs[id].push(track(picks.reduce((s, pick) => applyModifier(s, pick, P.game.strength), structuredClone(base))));
  console.error(`seed ${seed} 完成`);
}

const pct = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%`;
const summary = {};
for (const [id, rs] of Object.entries(runs)) {
  // 各物種平均數量變化：每個種子和同種子的基準相比，再取平均
  const change = Object.fromEntries(ids.map((sp) => [sp, rs.reduce((a, r, k) => a + (r.mean[sp] / runs.baseline[k].mean[sp] - 1), 0) / rs.length]));
  const largest = ids.reduce((a, sp) => (Math.abs(change[sp]) > Math.abs(change[a]) ? sp : a), ids[0]);
  const extinctRuns = rs.filter((r) => r.extinct.size).length;
  const extinctSpecies = {};
  for (const r of rs) for (const sp of r.extinct) extinctSpecies[sp] = (extinctSpecies[sp] ?? 0) + 1;
  summary[id] = {
    extinctRuns, extinctSpecies,
    water: [Math.min(...rs.map((r) => r.minWater)), Math.max(...rs.map((r) => r.maxWater))].map((v) => +v.toFixed(2)),
    minGrowth: +Math.min(...rs.map((r) => r.minGrowth)).toFixed(3),
    minGermination: +Math.min(...rs.map((r) => r.minGermination)).toFixed(3),
    change: Object.fromEntries(ids.map((sp) => [sp, +change[sp].toFixed(4)])),
    largest: { species: largest, change: +change[largest].toFixed(4) },
  };
}

console.log(`種子 ${seeds.join(', ')}；強度 ${P.game.strength}；暖機 ${WARMUP} Tick 後追蹤 ${AFTER} Tick；數量變化 = 平均數量相對無事件基準\n`);
console.log(['情境', '滅絕', '水分範圍', '生長／發芽最低', '最大變化', ...ids.map((sp) => label[sp])].join('\t'));
let failed = false;
for (const [id, s] of Object.entries(summary)) {
  let verdict = '';
  if (id === 'baseline') { if (s.extinctRuns) { failed = true; verdict = '✗ 無事件就有滅絕'; } }
  else if (SINGLE.includes(id)) {
    const visible = Math.abs(s.largest.change) >= MIN_VISIBLE_CHANGE;
    const safe = (seeds.length - s.extinctRuns) / seeds.length >= MIN_SURVIVE_RATIO;
    if (!visible || !safe) failed = true;
    verdict = `${visible ? '✓' : '✗ 變化不明顯'} ${safe ? '✓' : '✗ 滅絕過多'}`;
  }
  console.log([id, `${s.extinctRuns}/${seeds.length}`, `${s.water[0]}–${s.water[1]}`, `${s.minGrowth}／${s.minGermination}`,
    id === 'baseline' ? '—' : `${label[s.largest.species]} ${pct(s.largest.change)}`, ...ids.map((sp) => (id === 'baseline' ? '—' : pct(s.change[sp]))), verdict].join('\t'));
}
if (process.env.JSON) console.log(JSON.stringify({ seeds, strength: P.game.strength, warmupTicks: WARMUP, afterTicks: AFTER, summary }, null, 2));
// 無事件滅絕，或單張水分牌未達驗收目標，視為檢查失敗；組合案例只回報、不判定。
if (failed) process.exitCode = 1;
