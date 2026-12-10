import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialState, DEFAULT_PARAMS, checkInvariants } from '../src/engine/state.js';
import { tick } from '../src/engine/tick.js';
import { applyModifier, effectLines, MODIFIERS, startGame, advanceGame } from '../src/engine/game.js';
import { advanceWater, waterFactor, germinationWaterFactor } from '../src/engine/water.js';

const off = { ...DEFAULT_PARAMS, water: { ...DEFAULT_PARAMS.water, enabled: false } };

test('正常收支在缺水門檻維持淨增加，即使植物耗水最大且處於最淡季', () => {
  const state = createInitialState();
  state.water.level = DEFAULT_PARAMS.water.sufficient;
  for (const s of state.species) if (s.kind === 'producer') s.count = s.envCapacity * 10;
  advanceWater(state, DEFAULT_PARAMS, 1 - DEFAULT_PARAMS.seasonAmplitude);
  assert.ok(state.water.delta > 0);
});

test('關閉水分時不抽取水分事件牌；乾旱到期後水分自然恢復', () => {
  const params = { ...off, game: { ...off.game, minRoundTicks: 1, maxWaitTicks: 1 } };
  const choosing = advanceGame(startGame(createInitialState(params), params), params);
  for (const id of choosing.game.offers) assert.ok(!MODIFIERS.find((m) => m.id === id).effects.some((e) => e.water));
  let state = applyModifier(createInitialState(), 'ev_drought', 3);
  state.water.level = 40;
  state.water.effects[0].remaining = 1;
  state = tick(state);
  assert.equal(state.water.effects.length, 0);
  for (let i = 0; i < 500; i++) state = tick(state);
  assert.ok(state.water.level >= DEFAULT_PARAMS.water.sufficient);
});

test('水分充足時啟用／停用系統的族群、能量及 RNG 結果完全一致', () => {
  for (const seed of [1, 7, 12345]) {
    let enabled = createInitialState(DEFAULT_PARAMS, seed), disabled = createInitialState(off, seed);
    for (let i = 0; i < 5000; i++) {
      enabled = tick(enabled); disabled = tick(disabled, off);
      assert.ok(enabled.water.level >= DEFAULT_PARAMS.water.sufficient);
      assert.ok(enabled.water.level <= DEFAULT_PARAMS.water.wetGermination);
    }
    assert.deepEqual(enabled.species, disabled.species);
    assert.deepEqual(enabled.ledger, disabled.ledger);
    assert.equal(enabled.rngState, disabled.rngState);
  }
});

test('過濕先抑制發芽，再抑制生長；門檻連續、全範圍有限且不出現負倍率', () => {
  const state = createInitialState();
  const at = (level) => { state.water.level = level; return [waterFactor(state, DEFAULT_PARAMS), germinationWaterFactor(state, DEFAULT_PARAMS)]; };
  assert.deepEqual(at(80), [1, 1]);
  assert.deepEqual(at(90), [1, 1]);
  assert.equal(at(93)[0], 1);
  assert.ok(at(93)[1] < 1);
  assert.equal(at(95)[0], 1);
  assert.ok(at(98)[0] < 1);
  assert.deepEqual(at(100), [0.85, 0.6]);
  for (const threshold of [60, 90, 95]) {
    const before = at(threshold - 1e-6), after = at(threshold + 1e-6);
    before.forEach((v, i) => assert.ok(Math.abs(v - after[i]) < 1e-6));
  }
  let previous = at(90);
  for (let level = 0; level <= 100; level++) {
    const factors = at(level);
    assert.ok(factors.every((f) => Number.isFinite(f) && f >= 0 && f <= 1));
    if (level > 90) factors.forEach((f, i) => assert.ok(f <= previous[i]));
    previous = factors;
  }
  state.water.level = 100;
  assert.equal(waterFactor(state, off), 1);
  assert.equal(germinationWaterFactor(state, off), 1);
});

test('tick 實際減少過濕時的發芽與嚴重過濕時的能量收入，且可重現、守恆', () => {
  const base = createInitialState();
  base.species = base.species.filter((s) => s.id === 'grass');
  base.edges = [];
  base.ledger.initialEnergy = base.species[0].energy;
  base.species[0].seeds = 100000;
  base.species[0].lifespan = Infinity;
  const wet = structuredClone(base);
  wet.water.level = 93;
  const normalNext = tick(base), wetNext = tick(wet);
  assert.ok(wetNext.species[0].count < normalNext.species[0].count);
  assert.equal(wetNext.ledger.envInput, normalNext.ledger.envInput);
  wet.water.level = 100;
  const severe = tick(wet);
  assert.ok(severe.ledger.envInput < normalNext.ledger.envInput);
  assert.deepEqual(severe, tick(wet));
  checkInvariants(severe);
});

test('缺水抑制植物收入及發芽，水分不列入能量帳本，輸入 state 不變', () => {
  const state = createInitialState();
  state.water.level = 0;
  const snapshot = structuredClone(state), next = tick(state);
  const normal = tick(createInitialState());
  assert.deepEqual(state, snapshot);
  assert.ok(next.ledger.envInput < normal.ledger.envInput);
  assert.ok(waterFactor(next, DEFAULT_PARAMS) < 1);
  assert.equal(waterFactor(next, off), 1);
  checkInvariants(next);
});

test('限時事件恰好生效指定 Tick，疊加後可分別到期，重跑結果相同', () => {
  const state = applyModifier(createInitialState(), 'ev_drought', 3);
  state.water.effects[0].remaining = 2;
  const doubled = applyModifier(state, 'ev_rainy_season', 3);
  advanceWater(doubled, DEFAULT_PARAMS, 1);
  assert.equal(doubled.water.effects[0].remaining, 1);
  advanceWater(doubled, DEFAULT_PARAMS, 1);
  assert.equal(doubled.water.effects.length, 1);
  assert.equal(doubled.water.effects[0].remaining, MODIFIERS.find((m) => m.id === 'ev_rainy_season').effects[0].duration - 2);
  let a = state, b = structuredClone(state);
  for (let i = 0; i < 100; i++) { a = tick(a); b = tick(b); }
  assert.deepEqual(a, b);
  assert.match(effectLines(MODIFIERS.find((m) => m.id === 'ev_drought'), 3)[0], /3000 Tick/);
});

test('引水降低水分、復育提高水分；持續效果反覆疊加仍保持有限與邊界', () => {
  const base = createInitialState();
  const dry = applyModifier(base, 'human_irrigation', 3);
  const wet = applyModifier(base, 'human_wetland', 3);
  advanceWater(base, DEFAULT_PARAMS, 1);
  advanceWater(dry, DEFAULT_PARAMS, 1);
  advanceWater(wet, DEFAULT_PARAMS, 1);
  assert.ok(dry.water.level < base.water.level);
  assert.ok(wet.water.level > base.water.level);
  let extreme = createInitialState();
  for (let i = 0; i < 1000; i++) extreme = applyModifier(extreme, 'human_irrigation', 3);
  for (let i = 0; i < 2000; i++) extreme = tick(extreme);
  checkInvariants(extreme);
  assert.ok(extreme.water.level >= 0 && extreme.water.level <= 100);
});

test('回歸（PR #5 討論：單張水分牌幾乎無效）：持續事件的倍率會傳到平衡水分，單張牌足以離開適中區', () => {
  const run = (state, n) => { for (let i = 0; i < n; i++) advanceWater(state, DEFAULT_PARAMS, 1); return state; };
  const base = run(createInitialState(), 3000).water.level;
  const p = DEFAULT_PARAMS.water;
  assert.ok(base > p.sufficient && base < p.wetGermination, `平常水分 ${base} 應在適中區內`);
  // 補水倍率 r 時，平衡水分約為平常的 r 倍（植被不變的前提下）
  const halfRain = createInitialState();
  halfRain.water.rainfall = 0.5;
  assert.ok(Math.abs(run(halfRain, 3000).water.level / base - 0.5) < 0.02);
  const dry = run(applyModifier(createInitialState(), 'human_irrigation', 3), 3000).water.level;
  const wet = run(applyModifier(createInitialState(), 'human_wetland', 3), 3000).water.level;
  assert.ok(dry < p.sufficient, `農業引水後水分 ${dry} 應低於 ${p.sufficient}`);
  assert.ok(wet > p.wetGrowth, `濕地復育後水分 ${wet} 應高於 ${p.wetGrowth}`);
});
