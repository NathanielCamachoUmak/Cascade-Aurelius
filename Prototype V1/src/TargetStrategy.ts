export type TargetStrategyType =
  | 'AUTO'           // Hybrid Smart: Random scatter unless a Runaway Leader pulls ahead
  | 'RETALIATE'      // Reactive counter-attack against recent attackers
  | 'LEADER'         // Dynamically tracks #1 score among living opponents
  | 'DANGER'         // Dynamically tracks opponent closest to top-out (highest stack)
  | 'MANUAL'         // Direct pinned target (board click / manual lock)
  | 'RANDOM'         // Pure random scatter
  | 'HIGHEST_SCORE'  // Legacy alias for LEADER
  | 'LOWEST_SCORE'
  | 'NEIGHBOR_LEFT'
  | 'NEIGHBOR_RIGHT';

export type SmartStrategyMode = 'AUTO' | 'RETALIATE' | 'LEADER' | 'DANGER';

export const SMART_STRATEGY_ORDER: SmartStrategyMode[] = [
  'AUTO',
  'RETALIATE',
  'LEADER',
  'DANGER',
];

/**
 * Thresholds governing when AUTO ("Smart") shifts from Random scattering
 * to focusing down a Runaway Lobby Leader.
 */
export const RUNAWAY_LEADER_CONFIG = Object.freeze({
  minScore: 3000,        // Ignore early-match noise (< 3,000 pts)
  leadRatio: 1.35,       // Leader has >= 35% higher score than #2 player in match
  minLeadDelta: 2500,    // And leads #2 by at least 2,500 raw points
  lobbyMeanRatio: 1.85,  // Or >= 85% above living lobby mean (with >= 2,500 lead over local player)
  randomHoldMs: 4000,    // Keep HUD preview target stable between attacks in random sub-mode
});

export interface PlayerTargetInfo {
  id: string;
  index: number;
  score: number;
  team: string | null;
  state: 'playing' | 'spectating' | 'lobby';
  boardHeight?: number;
  isRecentAttacker?: boolean;
  lastAttackedAt?: number;
}

export interface TargetResolutionOptions {
  /** Local player's current score (used so we don't flag a "runaway leader" when WE are leading/close) */
  myScore?: number;
  /** Fallback last attacker index if no active recentAttackers entry matched */
  lastAttackerIndex?: number | null;
  /** True when firing an actual garbage/ability attack so AUTO(RANDOM) rolls a fresh target */
  rerollRandom?: boolean;
  /** Optional timestamp override for deterministic testing */
  now?: number;
}

export interface TargetStrategyMeta {
  strategy: TargetStrategyType;
  keyHint: string;
  shortLabel: string;
  subLabel: string;
  accentHex: string;
}

export class TargetStrategy {
  private currentStrategy: TargetStrategyType = 'AUTO';
  private manualTargetIndex: number | null = null;
  private cachedRandomTargetIndex: number | null = null;
  private lastRandomRollAt = 0;
  private autoSubMode: 'RANDOM' | 'RUNAWAY_LEADER' = 'RANDOM';
  private retaliateLocked = false;

  public setStrategy(strategy: TargetStrategyType): void {
    this.currentStrategy = strategy;
    if (strategy !== 'MANUAL') {
      this.manualTargetIndex = null;
    }
  }

  public setManualTarget(index: number): void {
    this.currentStrategy = 'MANUAL';
    this.manualTargetIndex = index;
  }

  public getStrategy(): TargetStrategyType {
    return this.currentStrategy;
  }

  public getManualTargetIndex(): number | null {
    return this.manualTargetIndex;
  }

  public getAutoSubMode(): 'RANDOM' | 'RUNAWAY_LEADER' {
    return this.autoSubMode;
  }

  public isRetaliateLocked(): boolean {
    return this.retaliateLocked;
  }

  /**
   * Cycles through the 4 primary Smart Targeting modes:
   * AUTO -> RETALIATE -> LEADER -> DANGER -> AUTO
   */
  public cycleNextStrategy(): TargetStrategyType {
    const normalized: SmartStrategyMode =
      this.currentStrategy === 'HIGHEST_SCORE'
        ? 'LEADER'
        : (SMART_STRATEGY_ORDER.includes(this.currentStrategy as SmartStrategyMode)
            ? (this.currentStrategy as SmartStrategyMode)
            : 'AUTO');

    const currentIndex = SMART_STRATEGY_ORDER.indexOf(normalized);
    const nextIndex = (currentIndex + 1) % SMART_STRATEGY_ORDER.length;
    this.currentStrategy = SMART_STRATEGY_ORDER[nextIndex];
    this.manualTargetIndex = null;
    return this.currentStrategy;
  }

  /**
   * Context-aware Tab handler:
   * - If the player has an active reactive attacker warning and is NOT already in RETALIATE,
   *   instantly snaps to RETALIATE.
   * - Otherwise cycles to the next smart targeting strategy.
   */
  public triggerContextTab(hasActiveAttackerAlert: boolean): { strategy: TargetStrategyType; snappedToRetaliate: boolean } {
    if (hasActiveAttackerAlert && this.currentStrategy !== 'RETALIATE') {
      this.currentStrategy = 'RETALIATE';
      this.manualTargetIndex = null;
      return { strategy: 'RETALIATE', snappedToRetaliate: true };
    }
    const next = this.cycleNextStrategy();
    return { strategy: next, snappedToRetaliate: false };
  }

  /**
   * Evaluates whether the #1 living opponent is pulling significantly ahead of the lobby.
   */
  public static detectRunawayLeader(
    opponents: PlayerTargetInfo[],
    myScore: number = 0
  ): PlayerTargetInfo | null {
    if (opponents.length === 0) return null;

    const sortedByScore = [...opponents].sort((a, b) => (b.score - a.score) || (a.index - b.index));
    const topOpponent = sortedByScore[0];
    if (!topOpponent || topOpponent.score < RUNAWAY_LEADER_CONFIG.minScore) {
      return null;
    }

    // If the local player is leading or tied with topOpponent, no rival is pulling ahead of us.
    if (myScore >= topOpponent.score) {
      return null;
    }

    const allScoresDesc = [myScore, ...opponents.map(o => Math.max(0, o.score))].sort((a, b) => b - a);
    const runnerUpScore = allScoresDesc[1] ?? 0;
    const leadDelta = topOpponent.score - runnerUpScore;
    const leadRatio = runnerUpScore > 0 ? topOpponent.score / runnerUpScore : Infinity;

    const meanScore = allScoresDesc.reduce((sum, s) => sum + s, 0) / allScoresDesc.length;
    const meanRatio = meanScore > 0 ? topOpponent.score / meanScore : Infinity;
    const deltaOverMe = topOpponent.score - Math.max(0, myScore);

    const isRunawayVsRunnerUp =
      leadDelta >= RUNAWAY_LEADER_CONFIG.minLeadDelta &&
      leadRatio >= RUNAWAY_LEADER_CONFIG.leadRatio;

    const isRunawayVsMean =
      deltaOverMe >= RUNAWAY_LEADER_CONFIG.minLeadDelta &&
      meanRatio >= RUNAWAY_LEADER_CONFIG.lobbyMeanRatio;

    return (isRunawayVsRunnerUp || isRunawayVsMean) ? topOpponent : null;
  }

  private pickRandomOpponent(opponents: PlayerTargetInfo[], reroll: boolean, now: number): PlayerTargetInfo {
    if (opponents.length === 1) {
      this.cachedRandomTargetIndex = opponents[0].index;
      return opponents[0];
    }

    const existing = this.cachedRandomTargetIndex !== null
      ? opponents.find(o => o.index === this.cachedRandomTargetIndex)
      : undefined;

    const expired = (now - this.lastRandomRollAt) >= RUNAWAY_LEADER_CONFIG.randomHoldMs;
    if (!reroll && existing && !expired) {
      return existing;
    }

    // When rerolling on attack with 2+ rivals, scatter across opponents cleanly
    const chosen = opponents[Math.floor(Math.random() * opponents.length)];
    this.cachedRandomTargetIndex = chosen.index;
    this.lastRandomRollAt = now;
    return chosen;
  }

  private resolveHybridAuto(
    opponents: PlayerTargetInfo[],
    options: TargetResolutionOptions,
    now: number
  ): PlayerTargetInfo {
    const runaway = TargetStrategy.detectRunawayLeader(opponents, options.myScore ?? 0);
    if (runaway) {
      this.autoSubMode = 'RUNAWAY_LEADER';
      return runaway;
    }
    this.autoSubMode = 'RANDOM';
    return this.pickRandomOpponent(opponents, Boolean(options.rerollRandom), now);
  }

  /**
   * Resolves the target player based on the active strategy and live match telemetry.
   */
  public resolveTarget(
    myIndex: number,
    myTeam: string | null,
    isTeamMode: boolean,
    allPlayers: PlayerTargetInfo[],
    options: TargetResolutionOptions = {}
  ): PlayerTargetInfo | null {
    const now = options.now ?? Date.now();

    // Filter active living opponents
    const opponents = allPlayers.filter(p => {
      if (p.index === myIndex || p.state !== 'playing') return false;
      return isTeamMode ? p.team !== myTeam : true;
    });

    if (opponents.length === 0) {
      this.retaliateLocked = false;
      return null;
    }

    // Direct Manual Target selection (reverts to AUTO if pinned target was eliminated)
    if (this.currentStrategy === 'MANUAL') {
      if (this.manualTargetIndex !== null) {
        const manualMatch = opponents.find(p => p.index === this.manualTargetIndex);
        if (manualMatch) {
          this.retaliateLocked = false;
          return manualMatch;
        }
      }
      // Pinned target is no longer valid — seamlessly fall back to smart AUTO
      this.currentStrategy = 'AUTO';
      this.manualTargetIndex = null;
    }

    switch (this.currentStrategy) {
      case 'LEADER':
      case 'HIGHEST_SCORE': {
        this.retaliateLocked = false;
        return [...opponents].sort((a, b) =>
          (b.score - a.score) ||
          ((b.boardHeight ?? 0) - (a.boardHeight ?? 0)) ||
          (a.index - b.index)
        )[0];
      }

      case 'DANGER': {
        this.retaliateLocked = false;
        return [...opponents].sort((a, b) =>
          ((b.boardHeight ?? 0) - (a.boardHeight ?? 0)) ||
          (b.score - a.score) ||
          (a.index - b.index)
        )[0];
      }

      case 'RETALIATE': {
        const recentAttackers = opponents.filter(o => o.isRecentAttacker);
        if (recentAttackers.length > 0) {
          this.retaliateLocked = true;
          // Prioritize most vulnerable recent attacker (highest stack), then most recent hit
          return [...recentAttackers].sort((a, b) =>
            ((b.boardHeight ?? 0) - (a.boardHeight ?? 0)) ||
            ((b.lastAttackedAt ?? 0) - (a.lastAttackedAt ?? 0)) ||
            (b.score - a.score)
          )[0];
        }

        if (options.lastAttackerIndex !== null && options.lastAttackerIndex !== undefined) {
          const fallbackAttacker = opponents.find(o => o.index === options.lastAttackerIndex);
          if (fallbackAttacker) {
            this.retaliateLocked = true;
            return fallbackAttacker;
          }
        }

        // No living attacker has hit us yet — fall back to smart AUTO until someone strikes
        this.retaliateLocked = false;
        return this.resolveHybridAuto(opponents, options, now);
      }

      case 'RANDOM': {
        this.retaliateLocked = false;
        this.autoSubMode = 'RANDOM';
        return this.pickRandomOpponent(opponents, Boolean(options.rerollRandom), now);
      }

      case 'LOWEST_SCORE': {
        this.retaliateLocked = false;
        return [...opponents].sort((a, b) => a.score - b.score)[0];
      }

      case 'NEIGHBOR_LEFT': {
        this.retaliateLocked = false;
        const sorted = [...opponents].sort((a, b) => a.index - b.index);
        const leftOpponents = sorted.filter(p => p.index < myIndex);
        return leftOpponents.length > 0
          ? leftOpponents[leftOpponents.length - 1]
          : sorted[sorted.length - 1];
      }

      case 'NEIGHBOR_RIGHT': {
        this.retaliateLocked = false;
        const sorted = [...opponents].sort((a, b) => a.index - b.index);
        const rightOpponents = sorted.filter(p => p.index > myIndex);
        return rightOpponents.length > 0
          ? rightOpponents[0]
          : sorted[0];
      }

      case 'AUTO':
      default: {
        this.retaliateLocked = false;
        return this.resolveHybridAuto(opponents, options, now);
      }
    }
  }

  /**
   * Returns UI display metadata for the active targeting strategy.
   */
  public getDisplayMeta(): TargetStrategyMeta {
    switch (this.currentStrategy) {
      case 'RETALIATE':
        return {
          strategy: 'RETALIATE',
          keyHint: '2',
          shortLabel: 'RETALIATE',
          subLabel: this.retaliateLocked ? 'COUNTER LOCKED' : 'STANDBY · SMART',
          accentHex: '#FF1493',
        };
      case 'LEADER':
      case 'HIGHEST_SCORE':
        return {
          strategy: 'LEADER',
          keyHint: '3',
          shortLabel: 'LEADER',
          subLabel: 'TOP SCORE #1',
          accentHex: '#FFD700',
        };
      case 'DANGER':
        return {
          strategy: 'DANGER',
          keyHint: '4',
          shortLabel: 'K.O. HUNTER',
          subLabel: 'HIGHEST STACK',
          accentHex: '#F59E0B',
        };
      case 'MANUAL':
        return {
          strategy: 'MANUAL',
          keyHint: 'PIN',
          shortLabel: 'MANUAL PIN',
          subLabel: 'LOCKED RIVAL',
          accentHex: '#E879F9',
        };
      case 'AUTO':
      default:
        return {
          strategy: 'AUTO',
          keyHint: '1',
          shortLabel: 'SMART AUTO',
          subLabel: this.autoSubMode === 'RUNAWAY_LEADER' ? 'ANTI-LEADER LOCK' : 'RANDOM SCATTER',
          accentHex: this.autoSubMode === 'RUNAWAY_LEADER' ? '#FFD700' : '#00E5FF',
        };
    }
  }
}
