// 土壤水分是 0–100 的遊戲指標，與能量帳本分開；不使用額外亂數。
export function createWater(params) {
  return { level: params.water.initial, rainfall: 1, evaporation: 1, effects: [], delta: 0 };
}

// 平滑進入過濕區，門檻兩側連續；不直接移除個體或種子。
function moistureFactor(state, params, onset, maxLoss) {
  if (!params.water.enabled) return 1;
  const level = state.water.level;
  const dry = Math.min(1, Math.max(0, level / params.water.sufficient));
  const wet = Math.min(1, Math.max(0, (level - onset) / (100 - onset)));
  const stress = wet * wet * (3 - 2 * wet);
  return dry * (1 - maxLoss * stress);
}

export function waterFactor(state, params) {
  return moistureFactor(state, params, params.water.wetGrowth, params.water.maxGrowthLoss);
}

export function germinationWaterFactor(state, params) {
  return moistureFactor(state, params, params.water.wetGermination, params.water.maxGerminationLoss);
}

// 在植物收入與發芽前更新。限時事件生效恰好 duration 個 Tick，之後移除。
export function advanceWater(state, params, season) {
  if (!params.water.enabled) return;
  const w = state.water, p = params.water;
  const rain = w.effects.reduce((f, e) => e.field === 'rainfall' ? f * e.mult : f, w.rainfall);
  const evaporation = w.effects.reduce((f, e) => e.field === 'evaporation' ? f * e.mult : f, w.evaporation);
  const vegetation = state.species.filter((s) => s.kind === 'producer')
    .reduce((sum, s) => sum + Math.min(1, s.count / s.envCapacity), 0);
  const input = p.rainfall * rain * (1 + p.seasonAmplitude * (season - 1)) * (1 - w.level / 100);
  const loss = p.evaporation * evaporation + p.uptake * vegetation;
  const before = w.level;
  w.level = Math.max(0, Math.min(100, before + input - loss));
  w.delta = w.level - before;
  w.effects = w.effects.map((e) => ({ ...e, remaining: e.remaining - 1 })).filter((e) => e.remaining > 0);
}
