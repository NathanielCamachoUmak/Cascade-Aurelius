import { io, Socket } from "socket.io-client";
import { showToast } from './Toast';

import type { OnlineModeId } from './OnlineModeSelect';

export interface RoomMode {
  id: OnlineModeId;
  title: string;
  format: string;
  capacity: number;
  teamSize: number;
  isTeamMode: boolean;
  winnerRule: string;
  durationMs?: number | null;
  targetScore?: number | null;
}

export interface BattleRoyalState {
  startedAt: number | null;
  phase: string | null;
  targetScore: number;
  remainingPlayers: number;
  elapsedMs: number;
}

export interface BattleRoyalRanking {
  rank: number;
  id: string;
  name: string;
  score: number;
  finalScore?: number;
  placementReward?: number;
  mvpScore?: number;
  mvpRank?: number;
  lines: number;
  kills: number;
  koCount?: number;
  state: string;
  eliminated: boolean;
  ownerId?: string | null;
}

export interface LobbyPlayer {
  classId?: string;
  id: string;
  name: string;
  ready: boolean;
  state: 'lobby' | 'playing' | 'rebooting' | 'spectating';
  index: number;
  team: 'cyan' | 'magenta' | null;
  score: number;
  lines: number;
  kills: number;
  eliminatedAt?: number | null;
  isBot?: boolean;
  ownerId?: string | null;
}

export interface RoomState {
  roomId: string;
  hostId: string | null;
  phase: 'lobby' | 'countdown' | 'in-game' | 'post-game';
  players: LobbyPlayer[];
  capacity: number;
  teamSize: number;
  matchEndsAt: number | null;
  teamScores: { cyan: number; magenta: number };
  battleRoyal: BattleRoyalState | null;
  mode: RoomMode;
}

export interface GameStartData {
  players: { id: string; name: string; index: number; team: 'cyan' | 'magenta' | null; kills?: number; isBot?: boolean; ownerId?: string | null; classId?: string }[];
  myIndex: number;
  teamScores: { cyan: number; magenta: number };
  modeId: OnlineModeId;
  mode: RoomMode;
  battleRoyal?: BattleRoyalState | null;
}

export interface PieceData {
  type: string;
  x: number;
  y: number;
  rotationIndex: number;
}

export interface ScoreData {
  score: number;
  lines: number;
  kills?: number;
  combo: number;
  multiplier: number;
}

export type ClassEffectType = 'SPRINT' | 'QUICKSILVER' | 'CHAOS' | 'SCRAMBLE' | 'GRID_SHIFT' | 'EARTHQUAKE' | 'GUARDIAN_ANGEL' | 'RECYCLE' | 'ABILITY_FREEZE';
export interface ClassEffectData {
  type: ClassEffectType;
  durationMs?: number;
  amount?: number;
  direction?: -1 | 1;
  targetIndex?: number;
  fromIndex?: number;
  strategy?: string;
  botId?: string;
}

// In production, set VITE_SERVER_URL in Vercel to your public tunnel URL.
// Locally it falls back to localhost:3000 automatically.
export const SERVER_URL = (import.meta as ImportMeta & { env?: { VITE_SERVER_URL?: string } }).env?.VITE_SERVER_URL || "http://localhost:3000";

export class NetworkManager {
  private socket: Socket;
  public mySocketId: string = "";
  public currentRoomId: string | null = null;
  public isConnected: boolean = false;
  public isServerWaking: boolean = false;
  private wakeCheckTimer: any = null;
  private lastWakeToastAt: number = 0;

  // --- Lobby callbacks ---
  public onChatMessage: ((data: {sender: string; text: string}) => void) | null = null;
  public onRoomUpdate: ((state: RoomState) => void) | null = null;
  public onJoinError: ((message: string) => void) | null = null;
  public onConnected: (() => void) | null = null;
  public onConfirmJoin: ((data: { currentRoom: string; newRoom: string; newModeId?: OnlineModeId }) => void) | null = null;
  public onCountdownStart: ((seconds: number) => void) | null = null;
  public onCountdownCancel: (() => void) | null = null;
  public onPreGameCountdown: ((seconds: number) => void) | null = null;
  public onPlayerStateUpdate: ((data: { playerId: string; playerIndex?: number; state: string; remainingPlayers?: number; }) => void) | null = null;
  public onPostGameStart: ((data: { winnerId: string; winnerName: string; winnerTeam: 'cyan' | 'magenta' | null; teamScores: { cyan: number; magenta: number }; reason: string; modeId?: OnlineModeId; battleRoyal?: boolean; rankings?: BattleRoyalRanking[]; targetScore?: number; mvpId?: string; mvpName?: string }) => void) | null = null;
  public onRematchUpdate: ((data: { votes: number; required: number }) => void) | null = null;
  public onPlayerDisconnected: ((data: { playerId: string }) => void) | null = null;
  public onRoomHostChanged: ((data: { hostId: string | null }) => void) | null = null;
  public onKicked: (() => void) | null = null;
  public onTeamScoreUpdate: ((data: { playerIndex?: number; playerId?: string; teamScores: { cyan: number; magenta: number } }) => void) | null = null;
  public onRoundStart: ((data?: any) => void) | null = null;
  public onRoundEnded: ((data?: any) => void) | null = null;
  public onMatchTimerStart: ((data: { endsAt: number; durationMs: number }) => void) | null = null;
  public onClassEffect: ((data: ClassEffectData) => void) | null = null;
  public onBattleRoyalPhase: ((data: { phase: string; label: string; remainingPlayers: number; nextAtMs?: number; cullThreshold?: number; scoreMultiplier?: number }) => void) | null = null;
  public onBattleRoyalCull: ((data: { reason: string; eliminated: Array<{ id: string; name: string; score: number; lines: number; kills: number }>; remainingPlayers: number }) => void) | null = null;
  public onBattleRoyalSuddenDeath: ((data: { targetId: string; targetIndex: number; remainingPlayers: number }) => void) | null = null;
  public onKoRecover: ((data: { koCount: number; score: number; clearGarbageOnly: boolean }) => void) | null = null;
  public onPlayerKnockedOut: ((data: { playerId: string; playerIndex: number; koCount: number; score: number }) => void) | null = null;
  public onBattleRoyalEvent: ((data: any) => void) | null = null;

  // --- Game callbacks ---
  public onGameStart: ((data: GameStartData) => void) | null = null;
  public onOpponentGridUpdate: ((playerIndex: number, grid: any[][]) => void) | null = null;
  public onOpponentPieceUpdate: ((playerIndex: number, piece: PieceData | null) => void) | null = null;
  public onOpponentScoreUpdate: (playerIndex: number, scoreData: ScoreData) => void = () => {};
  public onOpponentToppedOut: (playerIndex: number) => void = () => {};
  public onReceiveGarbage: (count: number, fromIndex?: number, options?: { solid?: boolean; unClearable?: boolean; source?: string }, targetIndex?: number) => void = () => {};
  public onShowRibbon: (message: string) => void = () => {};
  public onGameOver: ((winnerId: string, winnerName: string) => void) | null = null;
  public onBattleRoyalPostGame: ((data: { winnerId: string; winnerName: string; reason: string; rankings: BattleRoyalRanking[]; targetScore: number; mvpId?: string; mvpName?: string }) => void) | null = null;
  public onTdmPlayerRebooting?: (data: { playerId: string; playerIndex: number; team: 'cyan' | 'magenta' | null; killerIndex: number | null; score: number; koCount: number; durationMs: number; teamScores: { cyan: number; magenta: number } }) => void;
  public onTdmPlayerRespawned?: (data: { playerId: string; playerIndex: number; team: 'cyan' | 'magenta' | null }) => void;
  public onTeamAceWipeout?: (data: { victimTeam: string; scoringTeam: string; bonusPoints: number; teamScores: { cyan: number; magenta: number } }) => void;

  constructor() {
    this.socket = io(SERVER_URL, { transports: ['websocket'], reconnectionAttempts: 25, reconnectionDelay: 1500 });

    // Render free-tier cold-start indicator: if not connected within 2.5s, notify the player
    this.wakeCheckTimer = setTimeout(() => {
      if (!this.socket.connected && !this.isConnected) {
        this.isServerWaking = true;
        this.lastWakeToastAt = Date.now();
        showToast(
          '⚡ Connecting to server... Free tier instances take ~30–60s to spin up. Please wait.',
          'warning'
        );
      }
    }, 2500);

    this.socket.on("connect_error", () => {
      const now = Date.now();
      if (!this.isConnected && (now - this.lastWakeToastAt > 15000)) {
        this.isServerWaking = true;
        this.lastWakeToastAt = now;
        showToast(
          '⚡ Server is waking up (Render free tier takes ~30–60s). Please wait...',
          'warning'
        );
      }
    });

    this.socket.on("connect", () => {
      if (this.wakeCheckTimer) {
        clearTimeout(this.wakeCheckTimer);
        this.wakeCheckTimer = null;
      }
      this.mySocketId = this.socket.id ?? "";
      this.isConnected = true;
      if (this.isServerWaking) {
        showToast('✓ Server connected! Welcome to the lobby.', 'success');
        this.isServerWaking = false;
      }
      this.onConnected?.();
    });

    this.socket.on("disconnect", () => {
      this.isConnected = false;
    });

    this.socket.on('chatMessage', (data: {sender: string; text: string}) => { this.onChatMessage?.(data); });
    this.socket.on("room-update", (state: RoomState) => {
      this.currentRoomId = state.roomId;
      this.onRoomUpdate?.(state);
    });

    this.socket.on("join-error", (err: { message: string }) => {
      this.onJoinError?.(err.message);
    });

    this.socket.on("confirm-join", (data: { currentRoom: string; newRoom: string }) => {
      this.onConfirmJoin?.(data);
    });

    this.socket.on("countdown-start", (seconds: number) => {
      this.onCountdownStart?.(seconds);
    });

    this.socket.on("countdown-cancel", () => {
      this.onCountdownCancel?.();
    });

    this.socket.on("pre-game-countdown", (seconds: number) => {
      this.onPreGameCountdown?.(seconds);
    });

    this.socket.on("round-start", () => {
      this.onRoundStart?.();
    });

    this.socket.on("player-state-update", (data: { playerId: string; playerIndex?: number; state: string; remainingPlayers?: number; }) => {
      this.onPlayerStateUpdate?.(data);
    });

    this.socket.on("post-game-start", (data: { winnerId: string; winnerName: string; winnerTeam: 'cyan' | 'magenta' | null; teamScores: { cyan: number; magenta: number }; reason: string }) => {
      this.onPostGameStart?.(data);
    });

    this.socket.on("rematch-update", (data: { votes: number; required: number }) => {
      this.onRematchUpdate?.(data);
    });
    
    this.socket.on("player-disconnected", (data: { playerId: string }) => {
      this.onPlayerDisconnected?.(data);
    });

    this.socket.on("team-score-update", (data: { playerIndex?: number; playerId?: string; teamScores: { cyan: number; magenta: number } }) => {
      this.onTeamScoreUpdate?.(data);
    });

    this.socket.on("match-timer-start", (data: { endsAt: number; durationMs: number }) => {
      this.onMatchTimerStart?.(data);
    });

    this.socket.on("class-effect", (data: ClassEffectData) => {
      this.onClassEffect?.(data);
    });
    this.socket.on('room-host-changed', (data: any) => this.onRoomHostChanged?.(data));
    this.socket.on('battle-royale-phase', (data: any) => this.onBattleRoyalPhase?.(data));
    this.socket.on('battle-royale-cull', (data: any) => this.onBattleRoyalCull?.(data));
    this.socket.on('battle-royale-sudden-death', (data: any) => this.onBattleRoyalSuddenDeath?.(data));
    this.socket.on('ko-recover', (data: any) => this.onKoRecover?.(data));
    this.socket.on('player-knocked-out', (data: any) => this.onPlayerKnockedOut?.(data));
    this.socket.on('battle-royale-event', (data: any) => this.onBattleRoyalEvent?.(data));
    this.socket.on('tdm-player-rebooting', (data: any) => this.onTdmPlayerRebooting?.(data));
    this.socket.on('tdm-player-respawned', (data: any) => this.onTdmPlayerRespawned?.(data));
    this.socket.on('team-ace-wipeout', (data: any) => this.onTeamAceWipeout?.(data));

    // --- Game events ---

    this.socket.on("game-start", (data: GameStartData) => {
      this.onGameStart?.(data);
    });

    this.socket.on("opponent-grid-update", ({ playerIndex, grid }: { playerIndex: number; grid: any[][] }) => {
      this.onOpponentGridUpdate?.(playerIndex, grid);
    });

    this.socket.on("opponent-piece-update", ({ playerIndex, piece }: { playerIndex: number; piece: PieceData | null }) => {
      this.onOpponentPieceUpdate?.(playerIndex, piece);
    });

    this.socket.on("opponent-score-update", (data: any) => {
      this.onOpponentScoreUpdate?.(data.playerIndex, { score: data.score, lines: data.lines, combo: data.combo, multiplier: data.multiplier });
    });

    this.socket.on("opponent-topped-out", ({ playerIndex }: { playerIndex: number }) => {
      this.onOpponentToppedOut?.(playerIndex);
    });

    this.socket.on("receive-garbage", ({ count, fromIndex, solid, unClearable, source, targetIndex }: { count: number; fromIndex?: number; solid?: boolean; unClearable?: boolean; source?: string; targetIndex?: number }) => {
      this.onReceiveGarbage(count, fromIndex, { solid, unClearable, source }, targetIndex);
    });

    this.socket.on("show-ribbon", ({ message }: { message: string }) => {
      this.onShowRibbon(message);
    });

    this.socket.on("game-over", ({ winnerId, winnerName }: { winnerId: string; winnerName: string }) => {
      this.onGameOver?.(winnerId, winnerName);
    });
    this.socket.on('post-game-start', (data: any) => {
      if (data.battleRoyal) this.onBattleRoyalPostGame?.(data);
    });
  }

  // --- Lobby emitters ---

  public hostRoom(roomId: string, name: string, modeId: OnlineModeId, classId: string) {
    if (!this.isConnected) {
      showToast('⚡ Server is waking up (~30–60s). Your lobby will open as soon as connection is ready...', 'warning');
    }
    this.socket.emit('host-room', { roomId, name, modeId, classId });
  }

  public joinRoom(roomId: string, name: string, modeId: OnlineModeId, classId: string) {
    if (!this.isConnected) {
      showToast('⚡ Server is waking up (~30–60s). Joining room as soon as connection is ready...', 'warning');
    }
    this.socket.emit("join-room", { roomId, name, modeId, classId });
  }

  public switchTeam() {
  this.socket.emit('switch-team');
  }
  public sendChatMessage(msg: string) {
      this.socket.emit("chatMessage", msg);
    }
    public changeClass(classId: string, targetId?: string) {
    this.socket.emit("changeClass", { classId, targetId });
  }
    public leaveRoom() {
      this.socket.emit("leave-lobby");
      this.socket.disconnect();
    }
    public startLobbyNow() {
    this.socket.emit('host-start-now');
  }

  public confirmJoin(newRoomId: string, name: string, modeId: OnlineModeId) {
    this.socket.emit("confirm-join", { newRoomId, name, modeId });
  }

  public leaveLobby() {
    this.currentRoomId = null;
    this.socket.emit("leave-lobby");
  }

  public setReady(ready: boolean) {
    this.socket.emit("player-ready", { ready });
  }

  public voteRematch() {
    this.socket.emit("vote-rematch");
  }

  public kickPlayer(targetId: string) {
    this.socket.emit("kick-player", targetId);
  }

  public addBot(name?: string, team?: 'cyan' | 'magenta') {
    this.socket.emit("add-bot", { name, team });
  }

  public removeBot(botId: string) {
    this.socket.emit("remove-bot", { botId });
  }

  // --- Game emitters ---

  public sendGridUpdate(grid: any[][], botId?: string) {
    this.socket.emit("grid-update", { grid, botId });
  }

  public sendPieceUpdate(piece: PieceData | null, botId?: string) {
    this.socket.emit("piece-update", { piece, botId });
  }

  public sendScoreUpdate(data: ScoreData) {
    this.socket.emit("score-update", data);
  }

  /**
   * Report WHAT happened and let the server compute the points. The raw score
   * is never sent from here — see Server/index.js's 'score-event' handler.
   */
  public sendScoreEvent(type: 'lines' | 'tspin' | 'softdrop' | 'harddrop' | 'garbage_eater', lines: number, combo: number, botId?: string, multiplier: number = 1) {
    this.socket.emit("score-event", { type, lines, combo, multiplier, clientTs: Date.now(), botId });
  }

  public sendToppedOut() {
    this.socket.emit("player-eliminated", {});
  }

  public sendEliminated(killerIndex?: number, botId?: string) {
    this.socket.emit("player-eliminated", { killerIndex, botId });
  }

  public sendGameOver(winnerName: string) {
    this.socket.emit("game-over", { winnerName });
  }

  public sendGarbage(count: number, targetIndex?: number, strategy?: string, botId?: string) {
    this.socket.emit("send-garbage", { count, targetIndex, strategy, botId });
  }

  public sendClassAbility(effect: ClassEffectData) {
    this.socket.emit("class-ability", effect);
  }

  public sendReflectedGarbage(targetIndex: number, count: number, botId?: string) {
    this.socket.emit("reflect-garbage", { targetIndex, count, botId });
  }

  public sendRibbon(message: string) {
    this.socket.emit("broadcast-ribbon", { message });
  }

  // --- Connection management --- 

  public disconnect() {
    this.currentRoomId = null;
    this.socket.disconnect();
  }
}
