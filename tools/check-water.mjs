// 可重跑的水分平衡檢查：node tools/check-water.mjs
import { createInitialState, DEFAULT_PARAMS } from '../src/engine/state.js';
import { tick } from '../src/engine/tick.js';
import { applyModifier } from '../src/engine/game.js';
import { waterFactor, germinationWaterFactor } from '../src/engine/water.js';

const seeds = [1, 7, 42, 12345, 54321, 2026, 99, 314159];
// 多牌案例在同一狀態套用，用於檢查組合效果；並非完整回合選牌的勝率測試。
const cases = {
  baseline: [], ev_drought: ['ev_drought'], ev_rainy_season: ['ev_rainy_season'],
  human_irrigation: ['human_irrigation'], human_wetland: ['human_wetland'],
  wetland_and_rain: ['human_wetland', 'ev_rainy_season'],
  irrigation_and_drought: ['human_irrigation', 'ev_drought'],
  repeated_wetland: ['human_wetland', 'human_wetland', 'human_wetland'],
};
const results = Object.fromEntries(Object.keys(cases).map((id) => [id, { extinctRuns: 0, species: {}, minWater: 100, maxWater: 0, minGrowth: 1, minGermination: 1 }]));
for (const seed of seeds) {
  let base = createInitialState(DEFAULT_PARAMS, seed);
  for (let i = 0; i < 5000; i++) base = tick(base);
  for (const [id, picks] of Object.entries(cases)) {
    let state = picks.reduce((s, pick) => applyModifier(s, pick, 3), structuredClone(base));
    const extinct = new Set();
    for (let i = 0; i < 8000; i++) {
      state = tick(state);
      results[id].minWater = Math.min(results[id].minWater, state.water.level);
      results[id].maxWater = Math.max(results[id].maxWater, state.water.level);
      results[id].minGrowth = Math.min(results[id].minGrowth, waterFactor(state, DEFAULT_PARAMS));
      results[id].minGermination = Math.min(results[id].minGermination, germinationWaterFactor(state, DEFAULT_PARAMS));
      for (const s of state.species) if (s.count === 0 && s.seeds === 0) extinct.add(s.id);
    }
    if (extinct.size) results[id].extinctRuns++;
    for (const id2 of extinct) results[id].species[id2] = (results[id].species[id2] ?? 0) + 1;
  }
  console.log(`seed ${seed} 完成`);
}
console.log(JSON.stringify({ seeds, strength: 3, warmupTicks: 5000, afterTicks: 8000, results }, null, 2));
// 危險組合允許滅絕；無事件對照若滅絕才視為檢查失敗。
if (results.baseline.extinctRuns) process.exitCode = 1;
