import assert from 'node:assert/strict';
import { TargetStrategy, RUNAWAY_LEADER_CONFIG } from '../src/TargetStrategy.ts';

console.log('=== PHASE 2 SMART TARGETING & REACTIVE RETALIATION SMOKE TEST ===');

// 1. Verify Runaway Leader Configuration & Hybrid AUTO Strategy
{
  const strat = new TargetStrategy();
  assert.equal(strat.getStrategy(), 'AUTO', 'Default strategy must be AUTO');
  assert.equal(RUNAWAY_LEADER_CONFIG.minScore, 3000, 'Minimum runaway score gate should be 3,000');

  // Early match (< minScore 3000): should remain RANDOM even if one rival has 800 vs 0
  const earlyPlayers = [
    { id: 'Me', index: 0, score: 100, team: null, state: 'playing', boardHeight: 4 },
    { id: 'P1', index: 1, score: 800, team: null, state: 'playing', boardHeight: 6 },
    { id: 'P2', index: 2, score: 0, team: null, state: 'playing', boardHeight: 2 },
    { id: 'P3', index: 3, score: 200, team: null, state: 'playing', boardHeight: 3 },
  ];
  strat.resolveTarget(0, null, false, earlyPlayers, { myScore: 100, rerollRandom: true, now: 1000 });
  assert.equal(strat.getAutoSubMode(), 'RANDOM', 'Early match (< 3,000 pts) must stay in RANDOM scatter');

  // Mid-game close race (12,000 vs 10,500): ratio ~1.14 (< 1.35) -> stays RANDOM and scatters across rivals
  const closeRace = [
    { id: 'Me', index: 0, score: 9800, team: null, state: 'playing', boardHeight: 6 },
    { id: 'RivalA', index: 1, score: 12000, team: null, state: 'playing', boardHeight: 8 },
    { id: 'RivalB', index: 2, score: 10500, team: null, state: 'playing', boardHeight: 7 },
    { id: 'RivalC', index: 3, score: 9200, team: null, state: 'playing', boardHeight: 5 },
  ];
  const hitSet = new Set();
  for (let i = 0; i < 40; i++) {
    const t = strat.resolveTarget(0, null, false, closeRace, { myScore: 9800, rerollRandom: true, now: 2000 + i * 100 });
    assert.ok(t && t.index !== 0, 'Must always target a valid rival');
    hitSet.add(t.index);
  }
  assert.equal(strat.getAutoSubMode(), 'RANDOM', 'Close mid-game race must stay in RANDOM sub-mode');
  assert.ok(hitSet.size >= 2, 'AUTO(RANDOM) must scatter attacks across multiple rivals');

  // Runaway Leader emerges (RivalA surges to 18,500 vs 10,500 runner-up -> ratio 1.76 >= 1.35, delta 8,000 >= 2,500)
  const runawayState = [
    { id: 'Me', index: 0, score: 9800, team: null, state: 'playing', boardHeight: 6 },
    { id: 'RivalA', index: 1, score: 18500, team: null, state: 'playing', boardHeight: 8 },
    { id: 'RivalB', index: 2, score: 10500, team: null, state: 'playing', boardHeight: 7 },
    { id: 'RivalC', index: 3, score: 9200, team: null, state: 'playing', boardHeight: 5 },
  ];
  const lockedRunaway = strat.resolveTarget(0, null, false, runawayState, { myScore: 9800, rerollRandom: true, now: 8000 });
  assert.equal(strat.getAutoSubMode(), 'RUNAWAY_LEADER', 'AUTO must shift to RUNAWAY_LEADER when #1 pulls ahead');
  assert.equal(lockedRunaway?.index, 1, 'AUTO must lock onto Runaway Leader RivalA (index 1)');
  assert.equal(strat.getDisplayMeta().subLabel, 'ANTI-LEADER LOCK');

  // Dynamic Leader Overtake: RivalC surges to 28,000 -> AUTO snaps to RivalC (index 3)
  runawayState[3].score = 28000;
  const shiftedRunaway = strat.resolveTarget(0, null, false, runawayState, { myScore: 9800, rerollRandom: false, now: 8150 });
  assert.equal(shiftedRunaway?.index, 3, 'AUTO must dynamically snap when a new Runaway Leader overtakes #1');

  // Local player takes #1 lead (30,000 pts) -> no rival is ahead of us, returns to RANDOM
  runawayState[0].score = 30000;
  strat.resolveTarget(0, null, false, runawayState, { myScore: 30000, rerollRandom: true, now: 8300 });
  assert.equal(strat.getAutoSubMode(), 'RANDOM', 'When local player leads the lobby, AUTO returns to RANDOM scatter');
  console.log('✓ Hybrid AUTO (Random + Runaway Leader + Dynamic Overtake) verified.');
}

// 2. Verify Context-Aware Tab, Reactive Retaliate, Multi-Attacker Priority, LEADER, DANGER & MANUAL
{
  const strat = new TargetStrategy();

  // Normal Tab cycle when NOT under reactive attack: AUTO -> RETALIATE -> LEADER -> DANGER -> AUTO
  let res = strat.triggerContextTab(false);
  assert.equal(res.snappedToRetaliate, false);
  assert.equal(res.strategy, 'RETALIATE');
  assert.equal(strat.triggerContextTab(false).strategy, 'LEADER');
  assert.equal(strat.triggerContextTab(false).strategy, 'DANGER');
  assert.equal(strat.triggerContextTab(false).strategy, 'AUTO');

  // Pressing Tab while under reactive attacker alert snaps immediately to RETALIATE from any other mode!
  strat.setStrategy('LEADER');
  const snapRes = strat.triggerContextTab(true);
  assert.equal(snapRes.snappedToRetaliate, true, 'Tab must snap directly to RETALIATE when under reactive attack');
  assert.equal(snapRes.strategy, 'RETALIATE');

  // Pressing Tab AGAIN while already in RETALIATE cycles forward cleanly (does not get stuck!)
  const afterRetalTab = strat.triggerContextTab(true);
  assert.equal(afterRetalTab.snappedToRetaliate, false, 'Pressing Tab while already in RETALIATE must cycle onward');
  assert.equal(afterRetalTab.strategy, 'LEADER');

  // Multiple recent attackers (#4 at height 9, #7 at height 16): RETALIATE prioritizes most endangered (#7)
  strat.setStrategy('RETALIATE');
  const arena = [
    { id: 'LocalHero', index: 0, score: 5000, team: null, state: 'playing', boardHeight: 10 },
    { id: 'Attacker4', index: 4, score: 12000, team: null, state: 'playing', boardHeight: 9, isRecentAttacker: true, lastAttackedAt: 10_000 },
    { id: 'Attacker7', index: 7, score: 8000, team: null, state: 'playing', boardHeight: 16, isRecentAttacker: true, lastAttackedAt: 10_500 },
    { id: 'Leader9', index: 9, score: 22000, team: null, state: 'playing', boardHeight: 4, isRecentAttacker: false },
  ];
  const retTarget = strat.resolveTarget(0, null, false, arena, { myScore: 5000, lastAttackerIndex: 7, now: 11_000 });
  assert.equal(retTarget?.index, 7, 'RETALIATE must prioritize the most endangered attacker (highest stack)');
  assert.equal(strat.isRetaliateLocked(), true);

  // DANGER mode targets highest stack, LEADER mode targets highest score
  strat.setStrategy('DANGER');
  assert.equal(strat.resolveTarget(0, null, false, arena)?.index, 7, 'DANGER must target highest stack');
  strat.setStrategy('LEADER');
  assert.equal(strat.resolveTarget(0, null, false, arena)?.index, 9, 'LEADER must target highest score');

  // MANUAL pin reverts to AUTO when pinned rival tops out
  strat.setManualTarget(4);
  assert.equal(strat.resolveTarget(0, null, false, arena)?.index, 4, 'MANUAL must lock pinned rival');
  arena[1].state = 'spectating';
  const fallbackAfterKo = strat.resolveTarget(0, null, false, arena, { myScore: 5000, now: 12_000 });
  assert.equal(strat.getStrategy(), 'AUTO', 'Eliminated MANUAL target must seamlessly revert to AUTO');
  assert.ok(fallbackAfterKo && fallbackAfterKo.index !== 4, 'Must pick a living rival after pinned target K.O.');

  console.log('✓ Context-Aware Tab, Reactive Attacker Priority, LEADER, DANGER & MANUAL fallback verified.');
}

console.log('\n>>> ALL PHASE 2 TARGETING SMOKE TESTS PASSED! <<<');
