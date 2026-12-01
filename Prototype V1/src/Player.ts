import { Grid } from './Grid';
import { Tetromino, TetrominoBag } from './Tetromino';
import { InputHandler } from './InputHandler';
import { ItemManager } from './ItemManager';
import { ScoreManager } from './ScoreManager';
import { AIBot, type Difficulty } from './AIBot';
import { type PlayerClass } from './PlayerClass';
import { TargetStrategy } from './TargetStrategy';

export type ActiveClassEffect = 'TIME_WARP' | 'QUICKSILVER' | 'CHAOS' | 'ABILITY_FREEZE' | null;

export class Player {
  public id: string;
  public grid: Grid;
  public currentPiece: Tetromino | null = null;
  public nextPiece: Tetromino | null = null;
  public holdPiece: Tetromino | null = null;
  public hasHeld = false;
  public bag: TetrominoBag;
  public playerClass: PlayerClass = 'TANK';

  /** Ultimate charge measured in cleared lines. */
  public classMeter = 0;
  public activeEffectType: ActiveClassEffect = null;
  public activeEffectTimer = 0;
  public timeWarpTimer = 0;
  public quicksilverTimer = 0;
  public chaosTimer = 0;
  public abilityCooldowns = { Q: 0, E: 0 };
  public fortifyCharges = 0;
  public reflectGarbage = false;
  public recycleGarbageLines = 0;
  public supportPassiveConversion = false;
  public perfectClearWindow = 0;
  public gridShiftUsed = false;
  public gridShiftUsedLevel = -1;
  public scramblePreviewCount = 0;
  public sprintBlocksRemaining = 0;
  public isCurrentBlockSprinted = false;
  public speedMultiplier = 1;
  public speedBlockSlowTimer = 0;
  public selectedTargetIndex: number | null = null;
  public shieldActive = false;
  public shieldTimer = 0;
  public abilityFreezeTimer = 0;

  // Visual effect state matching Stage 2 & Stage 3 Tutorials
  public bombBlastVisual: { row: number; col: number; timer: number; maxTimer: number } | null = null;
  public heavyCrushVisual: { row: number; timer: number; maxTimer: number } | null = null;
  public shieldDeflectTimer = 0;
  public garbageEaterTimer = 0;
  public freezeTetherVisual: { targetPlayerIndex: number; timer: number; maxTimer: number } | null = null;

  public inputHandler: InputHandler;
  public itemManager: ItemManager;
  public scoreManager: ScoreManager;
  public bot: AIBot | null = null;
  public dropTimer = 0;
  public dropInterval = 1000;
  public lockTimer = 0;          // ms the piece has been grounded (> 0 means lock countdown active)
  public lockMoveResets = 0;     // how many times the player has moved/rotated to reset lock timer (max 30)
  public isGrounded = false;     // true when piece can't move down
  public timeSurvived = 0;
  public isToppedOut = false;
  public koCount = 0; // Battle Royale K.O. recoveries taken this match
  public koStampTimer = 0; // ms remaining on the visual K.O. stamp overlay
  public spawnDelayTimer = 0;
  public kills = 0;
  public battleRoyalEliminated = false;
  public team: 'cyan' | 'magenta' | null = null;
  public tdmRespawnTimer = 0; // ms remaining on 3s TDM reboot
  public tdmRespawnMax = 3000;
  public lastAttackerIndex: number | null = null;
  public targetStrategy: TargetStrategy = new TargetStrategy();
  public recentAttackers: Map<number, { lastHitAt: number; totalLines: number; lastAttackLabel: string }> = new Map();
  public attackerAlertTimer = 0;
  public attackerFlashTimer = 0;
  public lastAttackLabel = '';

  constructor(id: string, isBot = false, botDifficulty: Difficulty = 'HARD', listenToKeyboard = true, playerClass: PlayerClass = 'TANK') {
    this.id = id;
    this.grid = new Grid();
    this.bag = new TetrominoBag();
    this.playerClass = playerClass;
    this.inputHandler = new InputHandler(!isBot && listenToKeyboard);
    this.itemManager = new ItemManager();
    this.scoreManager = new ScoreManager();
    if (isBot) this.bot = new AIBot(this.grid, this.inputHandler, botDifficulty);
  }

  public reset() {
    this.grid = new Grid();
    this.bag = new TetrominoBag();
    this.inputHandler.clear();
    this.scoreManager = new ScoreManager();
    this.currentPiece = null;
    this.nextPiece = null;
    this.holdPiece = null;
    this.hasHeld = false;
    this.timeSurvived = 0;
    this.dropTimer = 0;
    this.dropInterval = 1000;
    this.spawnDelayTimer = 0;    
    this.isToppedOut = false;
    this.kills = 0;
    this.battleRoyalEliminated = false;
    this.tdmRespawnTimer = 0;
    this.lastAttackerIndex = null;
    this.targetStrategy = new TargetStrategy();
    this.recentAttackers.clear();
    this.attackerAlertTimer = 0;
    this.attackerFlashTimer = 0;
    this.lastAttackLabel = '';
    this.classMeter = 0;
    this.activeEffectType = null;
    this.activeEffectTimer = 0;
    this.timeWarpTimer = 0;
    this.quicksilverTimer = 0;
    this.chaosTimer = 0;
    this.abilityCooldowns = { Q: 0, E: 0 };
    this.fortifyCharges = 0;
    this.reflectGarbage = false;
    this.recycleGarbageLines = 0;
    this.supportPassiveConversion = false;
    this.perfectClearWindow = 0;
    this.gridShiftUsed = false;
    this.gridShiftUsedLevel = -1;
    this.scramblePreviewCount = 0;
    this.sprintBlocksRemaining = 0;
    this.isCurrentBlockSprinted = false;
    this.speedMultiplier = 1;
    this.speedBlockSlowTimer = 0;
    this.selectedTargetIndex = null;
    this.shieldActive = false;
    this.shieldTimer = 0;
    this.abilityFreezeTimer = 0;
    this.bombBlastVisual = null;
    this.heavyCrushVisual = null;
    this.shieldDeflectTimer = 0;
    this.garbageEaterTimer = 0;
    this.freezeTetherVisual = null;
  }

  /**
   * Records a reactive incoming attack (garbage or offensive ability) so
   * the Attacker Alert banner flashes and RETALIATE can lock onto the sender.
   */
  public recordIncomingAttack(fromIndex: number, attackLabel: string, lines: number = 0, now: number = Date.now()) {
    if (!Number.isInteger(fromIndex) || fromIndex < 0) return;
    this.lastAttackerIndex = fromIndex;
    this.lastAttackLabel = attackLabel;
    this.attackerAlertTimer = 6000; // 6s reactive warning & instant-Tab window
    this.attackerFlashTimer = 900;  // 0.9s high-intensity impact flash

    const prev = this.recentAttackers.get(fromIndex);
    this.recentAttackers.set(fromIndex, {
      lastHitAt: now,
      totalLines: (prev?.totalLines ?? 0) + Math.max(0, lines),
      lastAttackLabel: attackLabel,
    });
  }

  public pruneRecentAttackers(now: number = Date.now(), retentionMs: number = 15000) {
    for (const [idx, info] of this.recentAttackers.entries()) {
      if (now - info.lastHitAt > retentionMs) {
        this.recentAttackers.delete(idx);
      }
    }
  }
}