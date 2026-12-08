import { Worker } from 'node:worker_threads';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Y from 'yjs';
import { getChallengeForRound } from './challenges.js';
import { SCORING_CONFIG } from './scoringConfig.js';
import {
  createCredentialWithMember,
  findCredentialById,
  getLatestGameSnapshot,
  getOrCreateGame,
  getWarningCountsByPlayerId,
  insertAdminLog,
  insertBroadcast,
  insertHelpRequest,
  insertWarning,
  isDbHealthy,
  listAdminLogs,
  listBroadcasts,
  listCredentials,
  listHelpRequests,
  resolveHelpRequest,
  saveGameSnapshot,
  updateCredentialById,
  updateGameState,
  wipeTestModeData,
} from './supabase.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EVAL_WORKER_PATH = path.join(__dirname, 'evalWorker.js');

export const PHASES = {
  LOBBY: 'LOBBY',
  ROLE_REVEAL: 'ROLE_REVEAL',
  DEVELOPER_PHASE: 'DEVELOPER_PHASE',
  TIMES_UP: 'TIMES_UP',
  BUG_PHASE: 'BUG_PHASE',
  DEBUGGER_SCAN: 'DEBUGGER_SCAN',
  CODE_RUN_RESULTS: 'CODE_RUN_RESULTS',
  MEETING: 'MEETING',
  MEETING_SUSPENSE: 'MEETING_SUSPENSE',
  MEETING_TURN_REVEAL: 'MEETING_TURN_REVEAL',
  ROUND_RESULTS: 'ROUND_RESULTS',
  LEADERBOARD: 'LEADERBOARD',
};

const PHASE_DURATIONS = {
  [PHASES.LOBBY]: 5,
  [PHASES.ROLE_REVEAL]: 4,
  [PHASES.DEVELOPER_PHASE]: 300,
  [PHASES.TIMES_UP]: 2,
  [PHASES.BUG_PHASE]: 120,
  [PHASES.DEBUGGER_SCAN]: 20,
  [PHASES.CODE_RUN_RESULTS]: 8,
  [PHASES.MEETING]: 30,
  [PHASES.MEETING_SUSPENSE]: 3,
  [PHASES.MEETING_TURN_REVEAL]: 4,
  [PHASES.ROUND_RESULTS]: 8,
};

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Evaluates a Bug's isolated edit against postDeveloperCode.
 * Enforces: at most 2 modified lines, no line additions/deletions,
 * and <= 25 chars diff per modified line.
 */
function analyzeBugTwoChangeBudget(baseline, proposed) {
  if (baseline === proposed) {
    return { valid: true, changesUsed: 0, modifiedLines: [] };
  }
  const baseLines = baseline.split('\n');
  const propLines = proposed.split('\n');
  if (baseLines.length !== propLines.length) {
    return { valid: false, reason: 'ADD_DELETE_LINES_BLOCKED_IN_BUG_PHASE' };
  }

  const modifiedLines = [];
  for (let i = 0; i < baseLines.length; i++) {
    if (baseLines[i] !== propLines[i]) {
      const charDelta = Math.abs(propLines[i].length - baseLines[i].length);
      if (charDelta > 25) {
        return { valid: false, reason: 'CHANGE_TOO_LARGE_FOR_SINGLE_LINE' };
      }
      modifiedLines.push({
        lineNumber: i + 1,
        before: baseLines[i],
        after: propLines[i],
      });
    }
  }

  if (modifiedLines.length > 2) {
    return { valid: false, reason: 'MAX_2_CHANGES_EXCEEDED' };
  }
  return { valid: true, changesUsed: modifiedLines.length, modifiedLines };
}

function avatarSeedFromId(idStr) {
  return String(idStr || '')
    .split('')
    .reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
}

export class GameEngine {
  constructor({ io, roomName = 'ROOM-01' }) {
    this.io = io;
    this.roomName = roomName;
    this.gameId = null;
    this.eventName = 'CODE IMPOSTER // SEASON 01';
    this.eventValidFrom = null;
    this.preassignedRoles = new Map();
    this.matchEpoch = 1;
    this.status = 'waiting'; // waiting | in_progress | finished
    this.round = 1;
    this.maxRounds = 3;
    this.phase = PHASES.LOBBY;
    this.timerRemaining = 0;
    this.lobbyCountdownActive = false;
    this.paused = false;
    this.emergencyPaused = false;
    this.phaseElapsedSec = 0;
    this.isTestMode = false;
    this.startedAt = null;
    this.endedAt = null;
    this.lastSavedAt = null;

    // Yjs shared document for Developer Phase
    this.yDoc = new Y.Doc();
    this.yText = this.yDoc.getText('monaco');
    const initialChallenge = getChallengeForRound(1);
    this.yText.insert(0, initialChallenge.starterCode);
    this.roundStartCodeSnapshot = initialChallenge.starterCode;
    this.postDeveloperCode = initialChallenge.starterCode;

    // Isolated per-Bug buffers during BUG_PHASE (keyed by playerId)
    this.bugBuffers = new Map();

    // Runtime state keyed by credential UUID (playerId) — NEVER plaintext Access IDs
    this.players = new Map();
    this.playerSockets = new Map(); // playerId -> socket.id
    this.adminSockets = new Set();
    this.adminSocketsByUser = new Map(); // adminCredId -> Set<socket.id>
    this.adminPresence = new Map(); // socket.id -> { adminId, name, accountType, focusedPlayerId }
    this.yjsSocketsByUser = new Map(); // playerId -> Set<ws>

    // Live telemetry & help rate limiter
    this.activityFeed = [];
    this.privateEvidence = new Map(); // playerId -> string[]
    this.typingPlayers = new Set();
    this.lastActivityEmitAt = new Map();
    this.lastHelpRequestAt = new Map(); // playerId -> ms timestamp

    // Meeting state
    this.speakerQueue = []; // playerId[]
    this.speakerIndex = 0;
    this.meetingStatements = [];
    this.speakerTyping = false;
    this.currentMarks = new Map(); // voterId -> 'DEVELOPER' | 'BUG'
    this.suspicionById = new Map(); // playerId -> number (0..100)
    this.currentQuestion = null;
    this.questionUsedThisTurn = false;
    this.turnRevealInfo = null;
    this.roundBadges = [];
    this.badgesHistory = []; // accumulates badges across rounds for report

    // Round test & scan state
    this.roundTestsSummary = {
      passedCount: 0,
      totalCount: initialChallenge.tests.length,
      results: [],
      bonusAwardedTo: null,
    };
    this.debuggerScanUsedThisRound = false;
    this.roundBonusAwarded = false;

    // Server health metrics
    this.lastTickWallAt = Date.now();
    this.delaySamplesMs = [2];
    this.lastHealthStatus = 'OK';

    this._tickInterval = null;
    this._botInterval = null;
  }

  async initFromDb() {
    const game = await getOrCreateGame(this.roomName, false).catch(() => null);
    if (game) {
      this.gameId = game.id;
      this.eventName = game.event_name || this.eventName;
      this.eventValidFrom = game.valid_from || null;
    }

    const creds = await listCredentials({
      includeAdmins: false,
      includeTest: false,
    });
    const warningMap = await getWarningCountsByPlayerId(false);

    for (const c of creds) {
      this.upsertPlayerRecord(c, warningMap[c.id] || 0);
    }

    // Attempt automatic crash recovery if an unfinished real match snapshot exists
    const snap = await getLatestGameSnapshot(false).catch(() => null);
    if (snap && snap.state && snap.state.status === 'in_progress') {
      await this.hydrateFromSnapshot(snap, 'SYSTEM_CRASH_RECOVERY');
    }

    this.startLoop();
  }

  upsertPlayerRecord(cred, warningCount = 0) {
    if (!cred || cred.account_type !== 'participant') return null;
    const playerId = cred.id;
    if (cred.assigned_role && ['DEVELOPER', 'BUG', 'DEBUGGER'].includes(cred.assigned_role)) {
      this.preassignedRoles.set(playerId, cred.assigned_role);
    }
    const existing = this.players.get(playerId);
    const member = cred.members || {};
    const record = {
      playerId,
      name: member.name || `Player-${playerId.slice(0, 4)}`,
      college: member.college || 'Ergons Participant',
      batchRoom: cred.batch_room || '01',
      isTest: Boolean(cred.is_test),
      expiresAt: cred.expires_at || null,
      online: existing ? existing.online : false,
      role: existing ? existing.role : 'DEVELOPER',
      roleAssigned: existing ? existing.roleAssigned : false,
      points: existing ? existing.points : 0,
      roundPoints: existing
        ? { ...existing.roundPoints }
        : { 1: 0, 2: 0, 3: 0 },
      warnings: existing
        ? Math.max(existing.warnings, warningCount)
        : warningCount,
      credentialStatus: cred.status,
      lastActive: existing ? existing.lastActive : 'Pending',
      accurateVotesCast: existing ? existing.accurateVotesCast : 0,
      totalVotesCast: existing ? existing.totalVotesCast : 0,
      bluffPoints: existing ? existing.bluffPoints : 0,
      editsThisRound: existing ? existing.editsThisRound : 0,
      bugChangesUsed: existing ? existing.bugChangesUsed : 0,
      version: existing ? existing.version : 1,
      lastActionBy: existing ? existing.lastActionBy : null,
      lastActionAt: existing ? existing.lastActionAt : 0,
      screenSharing: existing ? existing.screenSharing : false,
      screenSharingWarning: existing ? existing.screenSharingWarning : '',
      avatarSeed: existing?.avatarSeed ?? avatarSeedFromId(playerId),
    };
    this.players.set(playerId, record);
    return record;
  }

  addPlayerPoints(player, delta) {
    if (!player || !delta) return;
    const prev = player.points;
    player.points = Math.max(0, Math.round(prev + delta));
    const applied = player.points - prev;
    const rk = this.round || 1;
    player.roundPoints[rk] = Math.max(
      0,
      Math.round((player.roundPoints[rk] || 0) + applied)
    );
  }

  getActiveMatchPlayers() {
    return Array.from(this.players.values()).filter(
      (p) =>
        p.credentialStatus === 'active' &&
        Boolean(p.isTest) === Boolean(this.isTestMode)
    );
  }

  assignRoles() {
    const eligible = this.getActiveMatchPlayers();
    if (eligible.length === 0) return;

    const shuffled = shuffle(eligible);
    const count = shuffled.length;
    let bugCount = 0;
    let debuggerCount = 0;

    if (count >= 16) {
      bugCount = 3;
      debuggerCount = 1;
    } else if (count >= 6) {
      bugCount = 2;
      debuggerCount = 1;
    } else if (count >= 3) {
      bugCount = 1;
      debuggerCount = 1;
    } else if (count === 2) {
      bugCount = 1;
      debuggerCount = 0;
    }

    shuffled.forEach((player, idx) => {
      const pre = this.preassignedRoles.get(player.playerId);
      if (pre === 'DEVELOPER' || pre === 'BUG' || pre === 'DEBUGGER') {
        player.role = pre;
      } else if (idx < bugCount) {
        player.role = 'BUG';
      } else if (idx < bugCount + debuggerCount) {
        player.role = 'DEBUGGER';
      } else {
        player.role = 'DEVELOPER';
      }
      player.roleAssigned = true;
    });
  }

  assignRoleToNewPlayer(playerId) {
    const player = this.players.get(playerId);
    if (
      !player ||
      player.roleAssigned ||
      player.credentialStatus !== 'active' ||
      Boolean(player.isTest) !== Boolean(this.isTestMode)
    ) {
      return;
    }
    const pre = this.preassignedRoles.get(playerId);
    if (pre === 'DEVELOPER' || pre === 'BUG' || pre === 'DEBUGGER') {
      player.role = pre;
      player.roleAssigned = true;
      return;
    }
    const activeAssigned = this.getActiveMatchPlayers().filter(
      (p) => p.roleAssigned
    );
    const totalActive = activeAssigned.length + 1;
    const targetBugs =
      totalActive >= 16 ? 3 : totalActive >= 6 ? 2 : totalActive >= 2 ? 1 : 0;
    const targetDebuggers = totalActive >= 3 ? 1 : 0;
    const currentBugs = activeAssigned.filter((p) => p.role === 'BUG').length;
    const currentDebuggers = activeAssigned.filter(
      (p) => p.role === 'DEBUGGER'
    ).length;

    if (currentBugs < targetBugs) {
      player.role = 'BUG';
    } else if (currentDebuggers < targetDebuggers) {
      player.role = 'DEBUGGER';
    } else {
      player.role = 'DEVELOPER';
    }
    player.roleAssigned = true;
  }

  pushAnonymousActivity(text) {
    this.activityFeed.unshift({
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text,
      timestamp: new Date().toTimeString().slice(0, 8),
    });
    this.activityFeed = this.activityFeed.slice(0, 30);
    this.io.emit('activity:new', this.activityFeed[0]);
  }

  addPrivateEvidence(playerId, text) {
    const list = this.privateEvidence.get(playerId) || [];
    if (!list.includes(text)) {
      list.push(text);
      this.privateEvidence.set(playerId, list.slice(-12));
    }
  }

  recordLineEdit(playerId, lineNumber) {
    const p = this.players.get(playerId);
    if (!p) return;
    p.editsThisRound += 1;
    this.typingPlayers.add(playerId);
    setTimeout(() => {
      if (this.typingPlayers.delete(playerId)) {
        this.broadcastTick();
      }
    }, 1800);

    const now = Date.now();
    const lastAt = this.lastActivityEmitAt.get(playerId) || 0;
    if (now - lastAt > 2500) {
      this.lastActivityEmitAt.set(playerId, now);
      this.pushAnonymousActivity(`Anonymous Player edited line ${lineNumber}`);
    }
    this.addPrivateEvidence(playerId, `Edited line ${lineNumber}`);
  }

  recordHttpDelay(ms) {
    const sample = Math.max(1, Math.round(ms));
    if (sample > 3000) return;
    this.delaySamplesMs.push(sample);
    if (this.delaySamplesMs.length > 10) this.delaySamplesMs.shift();
  }

  getServerHealth() {
    const sum = this.delaySamplesMs.reduce((a, b) => a + b, 0);
    const avgResponseDelayMs = Math.round(
      sum / Math.max(1, this.delaySamplesMs.length)
    );
    const dbOk = isDbHealthy();
    let status = 'OK';
    if (!dbOk) status = 'DOWN';
    else if (avgResponseDelayMs > 1500) status = 'SLOW';

    return {
      status,
      connectedSockets: this.io.engine?.clientsCount ?? this.playerSockets.size + this.adminSockets.size,
      roomsInPlay: this.status === 'in_progress' ? 1 : 0,
      avgResponseDelayMs,
      lastSavedAt: this.lastSavedAt,
      dbConnected: dbOk,
    };
  }

  startLoop() {
    if (this._tickInterval) clearInterval(this._tickInterval);
    this.lastTickWallAt = Date.now();
    this._tickInterval = setInterval(() => {
      this.lastTickWallAt = Date.now();

      const health = this.getServerHealth();
      if (health.status !== this.lastHealthStatus) {
        this.lastHealthStatus = health.status;
        if (health.status !== 'OK') {
          this.emitAdminToast(
            health.status === 'DOWN' ? 'error' : 'warning',
            `Server health degraded: ${health.status} (${health.avgResponseDelayMs}ms)`
          );
        }
      }

      if (this.paused || this.status === 'finished') return;
      if (this.phase === PHASES.LOBBY && !this.lobbyCountdownActive) {
        return;
      }

      if (this.timerRemaining > 0) {
        this.timerRemaining -= 1;
        this.phaseElapsedSec += 1;
        if (this.timerRemaining % 5 === 0) {
          updateGameState(
            this.roomName,
            {
              status: this.status,
              current_round: this.round,
              current_phase: this.phase,
              timer_remaining: this.timerRemaining,
            },
            this.isTestMode
          ).catch(() => {});
        }
        this.broadcastTick();
      } else {
        void this.advanceAutomatically();
      }
    }, 1000);
  }

  emitAdminToast(tone, message) {
    for (const aSock of this.adminSockets) {
      this.io.to(aSock).emit('admin:toast', { tone, message });
    }
  }

  getOnlinePlayers() {
    return this.getActiveMatchPlayers().filter((p) => p.online);
  }

  setYTextContent(nextCode) {
    this.yDoc.transact(() => {
      if (this.yText.length > 0) {
        this.yText.delete(0, this.yText.length);
      }
      this.yText.insert(0, nextCode);
    }, 'server-override');
  }

  async autoSaveSnapshot() {
    try {
      const serializedPlayers = Array.from(this.players.values())
        .filter((p) => Boolean(p.isTest) === Boolean(this.isTestMode))
        .map((p) => ({
          playerId: p.playerId,
          role: p.role,
          roleAssigned: p.roleAssigned,
          points: p.points,
          roundPoints: p.roundPoints,
          warnings: p.warnings,
          accurateVotesCast: p.accurateVotesCast,
          totalVotesCast: p.totalVotesCast,
          bluffPoints: p.bluffPoints,
          editsThisRound: p.editsThisRound,
          bugChangesUsed: p.bugChangesUsed,
        }));

      const statePayload = {
        status: this.status,
        round: this.round,
        maxRounds: this.maxRounds,
        phase: this.phase,
        timerRemaining: this.timerRemaining,
        paused: this.paused,
        emergencyPaused: this.emergencyPaused,
        startedAt: this.startedAt,
        endedAt: this.endedAt,
        yTextCode: this.yText.toString(),
        roundStartCodeSnapshot: this.roundStartCodeSnapshot,
        postDeveloperCode: this.postDeveloperCode,
        bugBuffers: Array.from(this.bugBuffers.entries()),
        speakerQueue: this.speakerQueue,
        speakerIndex: this.speakerIndex,
        currentMarks: Array.from(this.currentMarks.entries()),
        suspicionById: Array.from(this.suspicionById.entries()),
        roundBadges: this.roundBadges,
        badgesHistory: this.badgesHistory,
        roundTestsSummary: this.roundTestsSummary,
        debuggerScanUsedThisRound: this.debuggerScanUsedThisRound,
        roundBonusAwarded: this.roundBonusAwarded,
        players: serializedPlayers,
      };

      const saved = await saveGameSnapshot({
        gameId: this.gameId,
        round: this.round,
        phase: this.phase,
        state: statePayload,
        isTest: this.isTestMode,
      });
      this.lastSavedAt = saved.saved_at;
    } catch {
      // Non-fatal if DB transient error occurs; health metric reflects dbLastHealthy
    }
  }

  async hydrateFromSnapshot(snap, actorName = 'HOST') {
    if (!snap || !snap.state) return false;
    const st = snap.state;
    this.matchEpoch += 1;
    this.status = st.status || 'in_progress';
    this.round = Number(st.round) || 1;
    this.phase = st.phase || PHASES.DEVELOPER_PHASE;
    this.timerRemaining = Math.max(0, Number(st.timerRemaining) || 0);
    this.paused = Boolean(st.paused);
    this.emergencyPaused = Boolean(st.emergencyPaused);
    this.startedAt = st.startedAt || this.startedAt;
    this.endedAt = st.endedAt || null;
    this.roundStartCodeSnapshot =
      st.roundStartCodeSnapshot || getChallengeForRound(this.round).starterCode;
    this.postDeveloperCode =
      st.postDeveloperCode || this.roundStartCodeSnapshot;

    if (typeof st.yTextCode === 'string') {
      this.setYTextContent(st.yTextCode);
    }
    this.bugBuffers = new Map(Array.isArray(st.bugBuffers) ? st.bugBuffers : []);
    this.speakerQueue = Array.isArray(st.speakerQueue) ? st.speakerQueue : [];
    this.speakerIndex = Number(st.speakerIndex) || 0;
    this.currentMarks = new Map(
      Array.isArray(st.currentMarks) ? st.currentMarks : []
    );
    this.suspicionById = new Map(
      Array.isArray(st.suspicionById) ? st.suspicionById : []
    );
    this.roundBadges = Array.isArray(st.roundBadges) ? st.roundBadges : [];
    this.badgesHistory = Array.isArray(st.badgesHistory) ? st.badgesHistory : [];
    if (st.roundTestsSummary) this.roundTestsSummary = st.roundTestsSummary;
    this.debuggerScanUsedThisRound = Boolean(st.debuggerScanUsedThisRound);
    this.roundBonusAwarded = Boolean(st.roundBonusAwarded);

    if (Array.isArray(st.players)) {
      for (const sp of st.players) {
        const p = this.players.get(sp.playerId);
        if (p) {
          p.role = sp.role || p.role;
          p.roleAssigned = Boolean(sp.roleAssigned);
          p.points = Number(sp.points) || 0;
          p.roundPoints = sp.roundPoints || { 1: 0, 2: 0, 3: 0 };
          p.warnings = Number(sp.warnings) || 0;
          p.accurateVotesCast = Number(sp.accurateVotesCast) || 0;
          p.totalVotesCast = Number(sp.totalVotesCast) || 0;
          p.bluffPoints = Number(sp.bluffPoints) || 0;
          p.editsThisRound = Number(sp.editsThisRound) || 0;
          p.bugChangesUsed = Number(sp.bugChangesUsed) || 0;
        }
      }
    }

    await insertAdminLog({
      admin: actorName,
      action: 'RESTORE_GAME_SNAPSHOT',
      target: this.roomName,
      details: `Restored saved snapshot (Round ${this.round}, Phase ${this.phase})`,
      isTest: this.isTestMode,
    });

    this.io.emit('yjs:snapshot_restored', {
      round: this.round,
      code: this.yText.toString(),
    });
    this.broadcastFullState();
    return true;
  }

  async restoreLatestSavedState(adminName = 'HOST') {
    const snap = await getLatestGameSnapshot(this.isTestMode);
    if (!snap) return false;
    return this.hydrateFromSnapshot(snap, adminName);
  }

  async startMatch(adminName = 'HOST') {
    this.matchEpoch += 1;
    this.status = 'in_progress';
    this.round = 1;
    this.paused = false;
    this.emergencyPaused = false;
    this.lobbyCountdownActive = false;
    this.startedAt = new Date().toISOString();
    this.endedAt = null;
    this.badgesHistory = [];
    this.assignRoles();

    for (const p of this.getActiveMatchPlayers()) {
      p.points = 0;
      p.roundPoints = { 1: 0, 2: 0, 3: 0 };
      p.accurateVotesCast = 0;
      p.totalVotesCast = 0;
      p.bluffPoints = 0;
      p.bugChangesUsed = 0;
      p.editsThisRound = 0;
    }
    this.suspicionById.clear();
    this.activityFeed = [];
    this.loadRoundChallenge(1);
    this.phase = PHASES.ROLE_REVEAL;
    this.timerRemaining = PHASE_DURATIONS[PHASES.ROLE_REVEAL];
    this.phaseElapsedSec = 0;

    await insertAdminLog({
      admin: adminName,
      action: 'START_MATCH',
      target: this.roomName,
      details: 'Started Round 1 with randomized roles (4s Role Reveal)',
      isTest: this.isTestMode,
    });
    await updateGameState(
      this.roomName,
      {
        status: 'in_progress',
        current_round: 1,
        current_phase: this.phase,
        timer_remaining: this.timerRemaining,
        started_at: this.startedAt,
        ended_at: null,
      },
      this.isTestMode
    );
    await this.autoSaveSnapshot();
    this.broadcastFullState();
  }

  async startLobbyCountdown(adminName = 'HOST') {
    this.lobbyCountdownActive = true;
    this.phase = PHASES.LOBBY;
    this.timerRemaining = PHASE_DURATIONS[PHASES.LOBBY];
    await insertAdminLog({
      admin: adminName,
      action: 'START_LOBBY_COUNTDOWN',
      target: this.roomName,
      details: 'Triggered 5s Lobby Countdown',
      isTest: this.isTestMode,
    });
    this.broadcastFullState();
  }

  async emergencyPause(adminName = 'HOST') {
    this.paused = true;
    this.emergencyPaused = true;
    await insertAdminLog({
      admin: adminName,
      action: 'EMERGENCY_PAUSE',
      target: this.roomName,
      details: `Emergency pause froze Round ${this.round} (${this.phase} at ${this.timerRemaining}s)`,
      isTest: this.isTestMode,
    });
    await this.autoSaveSnapshot();
    this.broadcastFullState();
  }

  async resumeEvent(adminName = 'HOST') {
    this.paused = false;
    this.emergencyPaused = false;
    await insertAdminLog({
      admin: adminName,
      action: 'RESUME_EVENT',
      target: this.roomName,
      details: `Resumed Round ${this.round} (${this.phase} with ${this.timerRemaining}s remaining)`,
      isTest: this.isTestMode,
    });
    this.broadcastFullState();
  }

  async endRoundEarly(adminName = 'HOST') {
    if (this.status !== 'in_progress') return;
    if (
      this.phase === PHASES.DEVELOPER_PHASE ||
      this.phase === PHASES.TIMES_UP ||
      this.phase === PHASES.BUG_PHASE ||
      this.phase === PHASES.DEBUGGER_SCAN
    ) {
      await this.evaluateChallengeAuthoritatively();
    }
    this.finalizeRoundCodeBonus();
    await insertAdminLog({
      admin: adminName,
      action: 'END_ROUND',
      target: this.roomName,
      details: `Host ended Round ${this.round} early`,
      isTest: this.isTestMode,
    });
    this.enterRoundResults();
  }

  async endEventNow(adminName = 'HOST') {
    this.stopTestBots();
    this.status = 'finished';
    this.phase = PHASES.LEADERBOARD;
    this.timerRemaining = 0;
    this.paused = false;
    this.emergencyPaused = false;
    this.endedAt = new Date().toISOString();
    await updateGameState(
      this.roomName,
      {
        status: 'finished',
        current_round: this.round,
        current_phase: this.phase,
        timer_remaining: 0,
        ended_at: this.endedAt,
      },
      this.isTestMode
    );
    await insertAdminLog({
      admin: adminName,
      action: 'END_EVENT',
      target: this.roomName,
      details: `Event ended by ${adminName}`,
      isTest: this.isTestMode,
    });
    await this.autoSaveSnapshot();
    this.broadcastFullState();
  }

  loadRoundChallenge(roundNum) {
    const challenge = getChallengeForRound(roundNum);
    this.roundStartCodeSnapshot = challenge.starterCode;
    this.postDeveloperCode = challenge.starterCode;
    this.bugBuffers.clear();
    this.privateEvidence.clear();
    this.setYTextContent(challenge.starterCode);
    this.debuggerScanUsedThisRound = false;
    this.roundBonusAwarded = false;
    this.roundBadges = [];
    for (const p of this.getActiveMatchPlayers()) {
      p.editsThisRound = 0;
      p.bugChangesUsed = 0;
    }
    this.roundTestsSummary = {
      passedCount: 0,
      totalCount: challenge.tests.length,
      results: [],
      bonusAwardedTo: null,
    };
  }

  async advanceAutomatically() {
    if (this.phase === PHASES.LOBBY && this.lobbyCountdownActive) {
      await this.startMatch('AUTO_COUNTDOWN');
    } else if (this.phase === PHASES.ROLE_REVEAL) {
      this.enterDeveloperPhase();
    } else if (this.phase === PHASES.DEVELOPER_PHASE) {
      this.enterTimesUpTransition();
    } else if (this.phase === PHASES.TIMES_UP) {
      this.enterBugPhase();
    } else if (this.phase === PHASES.BUG_PHASE) {
      this.applyMergedBugChanges();
      const hasActiveDebugger = this.getOnlinePlayers().some(
        (p) => p.role === 'DEBUGGER'
      );
      if (hasActiveDebugger) {
        this.enterDebuggerScan();
      } else {
        await this.enterCodeRunResults();
      }
    } else if (this.phase === PHASES.DEBUGGER_SCAN) {
      await this.enterCodeRunResults();
    } else if (this.phase === PHASES.CODE_RUN_RESULTS) {
      this.finalizeRoundCodeBonus();
      this.enterMeeting();
    } else if (this.phase === PHASES.MEETING) {
      this.enterMeetingSuspense();
    } else if (this.phase === PHASES.MEETING_SUSPENSE) {
      this.enterMeetingTurnReveal();
    } else if (this.phase === PHASES.MEETING_TURN_REVEAL) {
      await this.advanceMeetingTurn();
    } else if (this.phase === PHASES.ROUND_RESULTS) {
      await this.advanceFromRoundResults();
    }
  }

  enterDeveloperPhase() {
    this.phase = PHASES.DEVELOPER_PHASE;
    this.timerRemaining = PHASE_DURATIONS[PHASES.DEVELOPER_PHASE];
    this.phaseElapsedSec = 0;
    this.pushAnonymousActivity(`Round ${this.round}: Developer Phase started`);
    void this.autoSaveSnapshot();
    this.broadcastFullState();
  }

  enterTimesUpTransition() {
    this.phase = PHASES.TIMES_UP;
    this.timerRemaining = PHASE_DURATIONS[PHASES.TIMES_UP];
    this.phaseElapsedSec = 0;
    this.postDeveloperCode = this.yText.toString();
    void this.autoSaveSnapshot();
    this.broadcastFullState();
  }

  enterBugPhase() {
    this.phase = PHASES.BUG_PHASE;
    this.timerRemaining = PHASE_DURATIONS[PHASES.BUG_PHASE];
    this.phaseElapsedSec = 0;
    this.bugBuffers.clear();

    for (const p of this.getActiveMatchPlayers()) {
      p.bugChangesUsed = 0;
      if (p.role === 'BUG') {
        this.bugBuffers.set(p.playerId, {
          code: this.postDeveloperCode,
          changesCount: 0,
          modifiedLines: [],
        });
      }
    }
    this.pushAnonymousActivity('System alert: Entering Bug Phase...');
    void this.autoSaveSnapshot();
    this.broadcastFullState();
  }

  updateBugIsolatedCode(playerId, proposedCode) {
    if (this.phase !== PHASES.BUG_PHASE) {
      return { ok: false, error: 'NOT_IN_BUG_PHASE' };
    }
    if (this.paused) {
      return { ok: false, error: 'EVENT_PAUSED_BY_ADMIN' };
    }
    const player = this.players.get(playerId);
    if (
      !player ||
      player.role !== 'BUG' ||
      player.credentialStatus !== 'active'
    ) {
      return { ok: false, error: 'NOT_AUTHORIZED_BUG' };
    }

    const analysis = analyzeBugTwoChangeBudget(
      this.postDeveloperCode,
      String(proposedCode || '')
    );
    if (!analysis.valid) {
      const currentBuf = this.bugBuffers.get(playerId);
      return {
        ok: false,
        error: analysis.reason,
        changesLeft: Math.max(0, 2 - (currentBuf?.changesCount || 0)),
        code: currentBuf?.code || this.postDeveloperCode,
      };
    }

    this.bugBuffers.set(playerId, {
      code: String(proposedCode),
      changesCount: analysis.changesUsed,
      modifiedLines: analysis.modifiedLines,
    });
    player.bugChangesUsed = analysis.changesUsed;

    if (analysis.changesUsed === 0) {
      this.privateEvidence.set(
        playerId,
        (this.privateEvidence.get(playerId) || []).filter(
          (e) => !e.startsWith('Sabotaged line')
        )
      );
    } else {
      const lineList = analysis.modifiedLines
        .map((m) => `line ${m.lineNumber}`)
        .join(', ');
      this.addPrivateEvidence(playerId, `Sabotaged ${lineList}`);
    }

    this.broadcastTick();
    return {
      ok: true,
      changesLeft: Math.max(0, 2 - analysis.changesUsed),
    };
  }

  applyMergedBugChanges() {
    const mergedLines = this.postDeveloperCode.split('\n');
    for (const [playerId, buf] of this.bugBuffers.entries()) {
      if (!buf.modifiedLines || buf.modifiedLines.length === 0) {
        this.addPrivateEvidence(playerId, 'Stayed hidden (0 changes)');
        continue;
      }
      for (const mod of buf.modifiedLines) {
        if (mod.lineNumber >= 1 && mod.lineNumber <= mergedLines.length) {
          mergedLines[mod.lineNumber - 1] = mod.after;
        }
      }
    }
    this.setYTextContent(mergedLines.join('\n'));
  }

  enterDebuggerScan() {
    this.phase = PHASES.DEBUGGER_SCAN;
    this.timerRemaining = PHASE_DURATIONS[PHASES.DEBUGGER_SCAN];
    this.phaseElapsedSec = 0;
    this.debuggerScanUsedThisRound = false;
    void this.autoSaveSnapshot();
    this.broadcastFullState();
  }

  async enterCodeRunResults() {
    this.phase = PHASES.CODE_RUN_RESULTS;
    await this.evaluateChallengeAuthoritatively();
    this.timerRemaining = PHASE_DURATIONS[PHASES.CODE_RUN_RESULTS];
    this.phaseElapsedSec = 0;
    this.pushAnonymousActivity(
      `Tests passed: ${this.roundTestsSummary.passedCount} of ${this.roundTestsSummary.totalCount}`
    );
    void this.autoSaveSnapshot();
    this.broadcastFullState();
  }

  async evaluateChallengeAuthoritatively(triggerPlayerId = null) {
    const challenge = getChallengeForRound(this.round);
    const rawCode = this.yText.toString().replace(/^(\s*)export\s+/gm, '$1');

    const results = await new Promise((resolve) => {
      let settled = false;
      const worker = new Worker(EVAL_WORKER_PATH, {
        workerData: { rawCode, tests: challenge.tests },
        resourceLimits: {
          maxOldGenerationSizeMb: 64,
          maxYoungGenerationSizeMb: 32,
        },
      });

      const killTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        worker.terminate().catch(() => {});
        resolve(
          challenge.tests.map((tc) => ({
            id: tc.id,
            name: tc.name,
            passed: false,
            durationMs: 3000,
            detail: 'Time Limit Exceeded (3000ms infinite-loop guard)',
            errorLocation: 'timeout',
          }))
        );
      }, 3000);

      worker.once('message', (msg) => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        worker.terminate().catch(() => {});
        resolve(msg?.results || []);
      });

      worker.once('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        worker.terminate().catch(() => {});
        resolve(
          challenge.tests.map((tc) => ({
            id: tc.id,
            name: tc.name,
            passed: false,
            durationMs: 1,
            detail: err?.message ? String(err.message) : 'Worker error',
            errorLocation: null,
          }))
        );
      });
    });

    const passedCount = results.filter((r) => r.passed).length;
    this.roundTestsSummary = {
      passedCount,
      totalCount: results.length,
      results,
      bonusAwardedTo: this.roundTestsSummary.bonusAwardedTo,
    };

    if (triggerPlayerId) {
      this.pushAnonymousActivity(
        `Someone just ran the code (${passedCount}/${results.length} passed)`
      );
      this.addPrivateEvidence(
        triggerPlayerId,
        `Ran tests (${passedCount}/${results.length} passed)`
      );
    }
  }

  finalizeRoundCodeBonus() {
    if (this.roundBonusAwarded) return;
    this.roundBonusAwarded = true;
    const passed = this.roundTestsSummary.passedCount;
    const bonus = passed * SCORING_CONFIG.CODE_TEST_BONUS_PER_PASSED_TEST;

    if (bonus > 0) {
      for (const p of this.getActiveMatchPlayers()) {
        if (p.role === 'DEVELOPER' || p.role === 'DEBUGGER') {
          this.addPlayerPoints(p, bonus);
        }
      }
    }
    this.roundTestsSummary.bonusAwardedTo =
      passed === this.roundTestsSummary.totalCount ? 'DEVELOPERS' : 'BUGS';
  }

  enterMeeting() {
    this.phase = PHASES.MEETING;
    this.speakerQueue = shuffle(this.getOnlinePlayers().map((p) => p.playerId));
    this.speakerIndex = 0;
    this.resetTurnState();
    this.timerRemaining = PHASE_DURATIONS[PHASES.MEETING];
    this.phaseElapsedSec = 0;
    void this.autoSaveSnapshot();
    this.broadcastFullState();
  }

  enterMeetingSuspense() {
    this.speakerTyping = false;
    this.phase = PHASES.MEETING_SUSPENSE;
    this.timerRemaining = PHASE_DURATIONS[PHASES.MEETING_SUSPENSE];
    this.phaseElapsedSec = 0;
    this.broadcastFullState();
  }

  enterMeetingTurnReveal() {
    const speakerId = this.speakerQueue[this.speakerIndex];
    const speaker = this.players.get(speakerId);
    let correctVoters = 0;
    let fooledVoters = 0;

    if (speaker) {
      const trueMark = speaker.role === 'BUG' ? 'BUG' : 'DEVELOPER';
      for (const [voterId, choice] of this.currentMarks.entries()) {
        const voter = this.players.get(voterId);
        if (!voter || voterId === speakerId) continue;
        voter.totalVotesCast += 1;
        if (choice === trueMark) {
          this.addPlayerPoints(voter, SCORING_CONFIG.CORRECT_MARK);
          voter.accurateVotesCast += 1;
          correctVoters += 1;
        } else {
          this.addPlayerPoints(voter, SCORING_CONFIG.WRONG_MARK);
          fooledVoters += 1;
        }
      }

      if (speaker.role === 'BUG') {
        const deceptionPts =
          fooledVoters * SCORING_CONFIG.BUG_DECEPTION_BONUS_PER_FOOLED;
        this.addPlayerPoints(speaker, deceptionPts);
        speaker.bluffPoints += deceptionPts;
      } else {
        const trustPts =
          correctVoters * SCORING_CONFIG.DEVELOPER_TRUST_BONUS_PER_CORRECT;
        this.addPlayerPoints(speaker, trustPts);
      }

      this.turnRevealInfo = {
        playerId: speaker.playerId,
        name: speaker.name,
        role: speaker.role,
        correctVoters,
        fooledVoters,
      };
    }

    this.phase = PHASES.MEETING_TURN_REVEAL;
    this.timerRemaining = PHASE_DURATIONS[PHASES.MEETING_TURN_REVEAL];
    this.phaseElapsedSec = 0;
    void this.autoSaveSnapshot();
    this.broadcastFullState();
  }

  async advanceMeetingTurn(overridePlayerId = null) {
    if (overridePlayerId) {
      const idx = this.speakerQueue.indexOf(overridePlayerId);
      if (idx !== -1) {
        this.speakerIndex = idx;
        this.resetTurnState();
        this.phase = PHASES.MEETING;
        this.timerRemaining = PHASE_DURATIONS[PHASES.MEETING];
        this.broadcastFullState();
        return;
      }
    }

    if (this.speakerIndex < this.speakerQueue.length - 1) {
      this.speakerIndex += 1;
      this.resetTurnState();
      this.phase = PHASES.MEETING;
      this.timerRemaining = PHASE_DURATIONS[PHASES.MEETING];
      this.broadcastFullState();
    } else {
      this.enterRoundResults();
    }
  }

  resetTurnState() {
    this.meetingStatements = [];
    this.speakerTyping = false;
    this.currentMarks = new Map();
    this.currentQuestion = null;
    this.questionUsedThisTurn = false;
    this.turnRevealInfo = null;
  }

  enterRoundResults() {
    const active = this.getActiveMatchPlayers();
    const badges = [];
    const fastest = [...active]
      .filter((p) => p.role !== 'BUG')
      .sort((a, b) => b.editsThisRound - a.editsThisRound)[0];
    if (fastest) {
      badges.push({
        round: this.round,
        title: 'Fastest Fixer',
        playerName: fastest.name,
        detail: `${fastest.editsThisRound} code edits`,
      });
    }
    const sharpest = [...active].sort(
      (a, b) => b.accurateVotesCast - a.accurateVotesCast
    )[0];
    if (sharpest) {
      badges.push({
        round: this.round,
        title: 'Sharpest Detective',
        playerName: sharpest.name,
        detail: `${sharpest.accurateVotesCast} accurate marks`,
      });
    }
    const sneakiest = [...active]
      .filter((p) => p.role === 'BUG')
      .sort((a, b) => b.bluffPoints - a.bluffPoints)[0];
    if (sneakiest) {
      badges.push({
        round: this.round,
        title: 'Sneakiest Bug',
        playerName: sneakiest.name,
        detail: `+${sneakiest.bluffPoints} deception pts`,
      });
    }
    this.roundBadges = badges;
    this.badgesHistory.push(...badges);
    this.phase = PHASES.ROUND_RESULTS;
    this.timerRemaining = PHASE_DURATIONS[PHASES.ROUND_RESULTS];
    this.phaseElapsedSec = 0;
    void this.autoSaveSnapshot();
    this.broadcastFullState();
  }

  async advanceFromRoundResults() {
    if (this.round < this.maxRounds) {
      this.round += 1;
      this.loadRoundChallenge(this.round);
      this.enterDeveloperPhase();
    } else {
      await this.endEventNow('MATCH_COMPLETE');
    }
  }

  canEditDeveloperYjs(playerId) {
    if (this.paused) return false;
    const player = this.players.get(playerId);
    if (!player || player.credentialStatus !== 'active') return false;
    if (this.timerRemaining <= 0) return false;
    return this.phase === PHASES.DEVELOPER_PHASE;
  }

  async restoreSnapshot(adminName = 'HOST') {
    this.setYTextContent(this.roundStartCodeSnapshot);
    this.postDeveloperCode = this.roundStartCodeSnapshot;
    this.bugBuffers.clear();
    for (const p of this.getActiveMatchPlayers()) {
      p.bugChangesUsed = 0;
    }
    await insertAdminLog({
      admin: adminName,
      action: 'RESTORE_CODE_SNAPSHOT',
      target: this.roomName,
      details: `Restored Round ${this.round} starter code`,
      isTest: this.isTestMode,
    });
    this.io.emit('yjs:snapshot_restored', {
      round: this.round,
      code: this.roundStartCodeSnapshot,
    });
    this.broadcastFullState();
  }

  checkAndAcquireConflictVersion(playerId, adminName, expectedVersion) {
    const player = this.players.get(playerId);
    if (!player) return { ok: true, player: null };
    if (
      typeof expectedVersion === 'number' &&
      expectedVersion !== player.version
    ) {
      return {
        ok: false,
        handledBy: player.lastActionBy || 'another admin',
      };
    }
    player.version += 1;
    player.lastActionBy = adminName;
    player.lastActionAt = Date.now();
    return { ok: true, player };
  }

  async adjustPlayerScore(
    playerId,
    newPoints,
    reason,
    adminName = 'HOST',
    expectedVersion = undefined
  ) {
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: 'PLAYER_NOT_FOUND' };
    const conflict = this.checkAndAcquireConflictVersion(
      playerId,
      adminName,
      expectedVersion
    );
    if (!conflict.ok) {
      return {
        ok: false,
        conflict: true,
        error: `Already handled by ${conflict.handledBy}`,
      };
    }

    const safePoints = Math.max(0, Math.round(Number(newPoints) || 0));
    const oldPoints = player.points;
    const delta = safePoints - oldPoints;
    player.points = safePoints;
    const rk = this.round || 1;
    player.roundPoints[rk] = Math.max(0, (player.roundPoints[rk] || 0) + delta);

    await insertAdminLog({
      admin: adminName,
      action: 'ADMIN_ADJUST_SCORE',
      target: `${player.name} [Batch ${player.batchRoom}]`,
      details: `${oldPoints} -> ${safePoints} | Reason: ${reason}`,
      isTest: this.isTestMode,
    });
    await this.autoSaveSnapshot();
    this.broadcastFullState();
    return { ok: true };
  }

  disconnectUserSockets(credId, kickMessage = null) {
    const sockId = this.playerSockets.get(credId);
    if (sockId) {
      if (kickMessage) {
        this.io.to(sockId).emit('player:kicked', { message: kickMessage });
      }
      const sock = this.io.sockets.sockets.get(sockId);
      if (sock) sock.disconnect(true);
      this.playerSockets.delete(credId);
    }
    const adminSet = this.adminSocketsByUser.get(credId);
    if (adminSet) {
      for (const aSockId of adminSet) {
        if (kickMessage) {
          this.io.to(aSockId).emit('player:kicked', { message: kickMessage });
        }
        const aSock = this.io.sockets.sockets.get(aSockId);
        if (aSock) aSock.disconnect(true);
        this.adminSockets.delete(aSockId);
        this.adminPresence.delete(aSockId);
      }
      this.adminSocketsByUser.delete(credId);
    }
    const yjsSet = this.yjsSocketsByUser.get(credId);
    if (yjsSet) {
      for (const wsConn of yjsSet) {
        try {
          wsConn.close(4003, 'SESSION_TERMINATED');
        } catch {
          // Ignore close error
        }
      }
      this.yjsSocketsByUser.delete(credId);
    }
  }

  async issueManualWarning(
    playerId,
    reason,
    adminName = 'HOST',
    expectedVersion = undefined
  ) {
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: 'PLAYER_NOT_FOUND' };
    const conflict = this.checkAndAcquireConflictVersion(
      playerId,
      adminName,
      expectedVersion
    );
    if (!conflict.ok) {
      return {
        ok: false,
        conflict: true,
        error: `Already handled by ${conflict.handledBy}`,
      };
    }

    const res = await this.recordAntiCheatViolation(
      playerId,
      reason || 'admin_manual_warning',
      adminName
    );
    return { ok: true, ...res };
  }

  async recordAntiCheatViolation(playerId, reason, actorName = 'ANTI_CHEAT') {
    const player = this.players.get(playerId);
    if (!player || player.credentialStatus !== 'active') {
      return { warnings: player?.warnings || 0, disqualified: true };
    }
    const safeReason = String(reason || 'tab_switch_visibility_loss').slice(
      0,
      100
    );

    player.warnings += 1;
    const isDisqualified = player.warnings >= 2;
    if (isDisqualified) {
      player.credentialStatus = 'blocked';
      player.online = false;
    }

    await insertWarning({
      playerId,
      playerName: player.name,
      room: this.roomName,
      type: safeReason,
      isTest: this.isTestMode,
    });

    if (isDisqualified) {
      await updateCredentialById(playerId, {
        status: 'blocked',
        session_id: null,
      });
      await insertAdminLog({
        admin: actorName,
        action: 'AUTO_DISQUALIFY',
        target: `${player.name} [Batch ${player.batchRoom}]`,
        details: `2/2 violations (${safeReason})`,
        isTest: this.isTestMode,
      });
      const sockId = this.playerSockets.get(playerId);
      if (sockId) {
        this.io.to(sockId).emit('player:disqualified', {
          reason: safeReason,
          warnings: player.warnings,
        });
      }
      this.disconnectUserSockets(playerId, null);
      this.broadcastFullState();
      return { warnings: player.warnings, disqualified: true };
    }

    await insertAdminLog({
      admin: actorName,
      action: 'WARNING_ISSUED',
      target: `${player.name} [Batch ${player.batchRoom}]`,
      details: `Warning ${player.warnings}/2 (${safeReason})`,
      isTest: this.isTestMode,
    });
    const sockId = this.playerSockets.get(playerId);
    if (sockId) {
      this.io.to(sockId).emit('player:warning_modal', {
        reason: safeReason,
        warnings: player.warnings,
      });
    }
    this.broadcastAdminState();
    return { warnings: player.warnings, disqualified: false };
  }

  async kickPlayer(
    playerId,
    callerRoleType = 'admin',
    adminName = 'HOST',
    expectedVersion = undefined
  ) {
    const targetCred = await findCredentialById(playerId);
    if (!targetCred) return { ok: false, error: 'NOT_FOUND' };
    if (
      targetCred.account_type !== 'participant' &&
      callerRoleType !== 'super_admin'
    ) {
      return { ok: false, error: 'FORBIDDEN_TARGET_ROLE' };
    }
    const conflict = this.checkAndAcquireConflictVersion(
      playerId,
      adminName,
      expectedVersion
    );
    if (!conflict.ok) {
      return {
        ok: false,
        conflict: true,
        error: `Already handled by ${conflict.handledBy}`,
      };
    }

    const player = this.players.get(playerId);
    if (player) {
      player.online = false;
      player.credentialStatus = 'unused';
      player.lastActive = 'Kicked by Host';
    }
    await updateCredentialById(playerId, {
      status: 'unused',
      session_id: null,
    });
    this.disconnectUserSockets(playerId, 'Disconnected by Ergons Host.');
    await insertAdminLog({
      admin: adminName,
      action: 'KICK_PLAYER',
      target: player?.name || playerId,
      details: 'Host disconnected active player socket',
      isTest: this.isTestMode,
    });
    this.broadcastFullState();
    return { ok: true };
  }

  async sendBroadcast({
    targetType,
    targetId,
    message,
    duration = 8,
    sentBy = 'HOST',
  }) {
    const allowedTypes = new Set(['all', 'room', 'member']);
    const safeType = allowedTypes.has(targetType) ? targetType : 'all';
    const safeMessage = String(message || '').trim().slice(0, 300);
    if (!safeMessage) return null;
    const safeDur = Math.max(5, Math.min(10, Number(duration) || 8));
    const safeTargetId = targetId ? String(targetId).trim() : null;

    let displayTarget = 'ALL PLAYERS';
    if (safeType === 'room') displayTarget = safeTargetId || this.roomName;
    if (safeType === 'member' && safeTargetId) {
      const p = this.players.get(safeTargetId);
      displayTarget = p ? p.name : 'OPERATIVE';
    }

    const row = await insertBroadcast({
      message: safeMessage,
      target:
        safeType === 'member' && safeTargetId
          ? `member:${displayTarget}`
          : safeType === 'room'
            ? `room:${displayTarget}`
            : 'all',
      duration: safeDur,
      sentBy,
      isTest: this.isTestMode,
    });

    const payload = {
      id: row.id,
      target: displayTarget,
      message: safeMessage,
      duration: safeDur,
      sentBy,
      timestamp: new Date().toTimeString().slice(0, 8),
    };

    if (safeType === 'member' && safeTargetId) {
      const sockId = this.playerSockets.get(safeTargetId);
      if (sockId) this.io.to(sockId).emit('broadcast:alert', payload);
      for (const adminSock of this.adminSockets) {
        this.io.to(adminSock).emit('broadcast:alert', payload);
      }
    } else if (safeType === 'room') {
      for (const sockId of this.playerSockets.values()) {
        this.io.to(sockId).emit('broadcast:alert', payload);
      }
      for (const adminSock of this.adminSockets) {
        this.io.to(adminSock).emit('broadcast:alert', payload);
      }
    } else {
      this.io.emit('broadcast:alert', payload);
    }

    await insertAdminLog({
      admin: sentBy,
      action: 'BROADCAST_SENT',
      target: displayTarget,
      details: `[${safeDur}s] ${safeMessage}`,
      isTest: this.isTestMode,
    });
    this.broadcastAdminState();
    return row;
  }

  async submitHelpRequest(playerId, category, message) {
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: 'PLAYER_NOT_FOUND' };

    const now = Date.now();
    const lastAt = this.lastHelpRequestAt.get(playerId) || 0;
    const remainingSec = Math.ceil((60_000 - (now - lastAt)) / 1000);
    if (remainingSec > 0) {
      return {
        ok: false,
        error: `Please wait ${remainingSec}s before sending another help request.`,
      };
    }

    this.lastHelpRequestAt.set(playerId, now);
    const safeCat = String(category || 'General').trim().slice(0, 50);
    const safeMsg = String(message || '').trim().slice(0, 300) || safeCat;

    const row = await insertHelpRequest({
      playerId,
      playerName: player.name,
      room: this.roomName,
      category: safeCat,
      message: safeMsg,
      isTest: this.isTestMode,
    });

    this.emitAdminToast(
      'warning',
      `HELP REQUEST from ${player.name}: ${safeCat}`
    );
    this.broadcastAdminState();
    return { ok: true, request: row };
  }

  async resolvePlayerHelp(requestId, adminName, replyMessage = '') {
    const reqRow = await resolveHelpRequest({
      id: requestId,
      resolvedBy: adminName,
      adminReply: replyMessage ? String(replyMessage).trim().slice(0, 300) : null,
    });
    if (!reqRow) return { ok: false, error: 'HELP_REQUEST_NOT_FOUND' };

    if (reqRow.player_id && replyMessage.trim()) {
      const sockId = this.playerSockets.get(reqRow.player_id);
      if (sockId) {
        this.io.to(sockId).emit('help:reply', {
          from: adminName,
          message: replyMessage.trim(),
          timestamp: new Date().toTimeString().slice(0, 8),
        });
      }
    }

    await insertAdminLog({
      admin: adminName,
      action: 'HELP_RESOLVED',
      target: reqRow.player_name,
      details: replyMessage.trim()
        ? `Resolved with reply: ${replyMessage.trim()}`
        : `Resolved (${reqRow.category})`,
      isTest: this.isTestMode,
    });
    this.broadcastAdminState();
    return { ok: true, request: reqRow };
  }

  // ==========================================================================
  // TEST MODE (Simulated Bot Practice Event - strictly isolated via is_test)
  // ==========================================================================
  async startTestMode(adminName = 'HOST') {
    this.stopTestBots();
    await wipeTestModeData();
    this.isTestMode = true;

    const botSpecs = [
      { name: 'Bot-Alpha', college: 'Test Lab A', batchRoom: '99' },
      { name: 'Bot-Beta', college: 'Test Lab B', batchRoom: '99' },
      { name: 'Bot-Gamma', college: 'Test Lab C', batchRoom: '99' },
      { name: 'Bot-Delta', college: 'Test Lab D', batchRoom: '99' },
    ];
    for (const spec of botSpecs) {
      const { record } = await createCredentialWithMember({
        name: spec.name,
        college: spec.college,
        accountType: 'participant',
        batchRoom: spec.batchRoom,
        createdBy: adminName,
        isTest: true,
      });
      await updateCredentialById(record.id, { status: 'active' });
      const hydrated = await findCredentialById(record.id);
      const p = this.upsertPlayerRecord(hydrated, 0);
      if (p) {
        p.online = true;
        p.lastActive = 'Bot Online';
      }
    }

    await insertAdminLog({
      admin: adminName,
      action: 'TEST_MODE_STARTED',
      target: this.roomName,
      details: 'Started isolated practice mode with 4 automated bot players',
      isTest: true,
    });

    await this.startMatch(adminName);

    this._botInterval = setInterval(() => {
      this.runBotTick();
    }, 3500);
    return { ok: true };
  }

  runBotTick() {
    if (!this.isTestMode || this.paused || this.status !== 'in_progress') return;
    const bots = this.getActiveMatchPlayers().filter((p) => p.isTest);
    if (bots.length === 0) return;

    if (this.phase === PHASES.DEVELOPER_PHASE) {
      const bot = bots[Math.floor(Math.random() * bots.length)];
      this.recordLineEdit(bot.playerId, Math.floor(Math.random() * 28) + 5);
    } else if (this.phase === PHASES.MEETING) {
      const activeId = this.speakerQueue[this.speakerIndex];
      const speaker = this.players.get(activeId);
      if (speaker && speaker.isTest && this.meetingStatements.length < 2) {
        this.meetingStatements.push({
          id: `st-bot-${Date.now()}`,
          playerId: speaker.playerId,
          text: '[BOT] Checked bucket refill math on line 26.',
          timestamp: new Date().toTimeString().slice(0, 8),
        });
      }
      for (const bot of bots) {
        if (bot.playerId !== activeId && !this.currentMarks.has(bot.playerId)) {
          this.currentMarks.set(
            bot.playerId,
            Math.random() > 0.35 ? 'DEVELOPER' : 'BUG'
          );
        }
      }
      this.broadcastFullState();
    }
  }

  stopTestBots() {
    if (this._botInterval) {
      clearInterval(this._botInterval);
      this._botInterval = null;
    }
  }

  async wipeTestMode(adminName = 'HOST') {
    this.stopTestBots();
    for (const [pid, p] of this.players.entries()) {
      if (p.isTest) this.players.delete(pid);
    }
    await wipeTestModeData();
    this.isTestMode = false;
    this.status = 'waiting';
    this.round = 1;
    this.phase = PHASES.LOBBY;
    this.timerRemaining = 0;
    this.paused = false;
    this.emergencyPaused = false;
    this.lobbyCountdownActive = false;
    this.activityFeed = [];
    this.loadRoundChallenge(1);

    await insertAdminLog({
      admin: adminName,
      action: 'WIPE_TEST_DATA',
      target: this.roomName,
      details: 'Wiped isolated test mode credentials, logs, and snapshots',
      isTest: false,
    });
    this.broadcastFullState();
    return { ok: true };
  }

  buildPostEventReport() {
    const playersList = this.getActiveMatchPlayers();
    const ranked = [...playersList].sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      return b.accurateVotesCast - a.accurateVotesCast;
    });

    const collegeCounts = {};
    let totalWarnings = 0;
    for (const p of ranked) {
      const col = (p.college || 'Unassigned').trim() || 'Unassigned';
      collegeCounts[col] = (collegeCounts[col] || 0) + 1;
      totalWarnings += p.warnings || 0;
    }

    return {
      eventName: this.eventName,
      roomName: this.roomName,
      isTestMode: this.isTestMode,
      startedAt: this.startedAt,
      endedAt: this.endedAt || new Date().toISOString(),
      totalRounds: this.round,
      totalParticipants: ranked.length,
      totalWarnings,
      winners: ranked.slice(0, 3).map((p, idx) => ({
        rank: idx + 1,
        name: p.name,
        college: p.college,
        role: p.role,
        points: p.points,
      })),
      standings: ranked.map((p, idx) => ({
        rank: idx + 1,
        name: p.name,
        college: p.college,
        batchRoom: p.batchRoom,
        role: p.role,
        points: p.points,
        roundPoints: p.roundPoints,
        warnings: p.warnings,
        accurateVotesCast: p.accurateVotesCast,
        voteAccuracy:
          p.totalVotesCast > 0
            ? Math.round((p.accurateVotesCast / p.totalVotesCast) * 100)
            : 0,
      })),
      badges: this.badgesHistory.length > 0 ? this.badgesHistory : this.roundBadges,
      colleges: Object.entries(collegeCounts).map(([college, count]) => ({
        college,
        count,
      })),
    };
  }

  getPublicStateForParticipant(playerId) {
    const me = this.players.get(playerId);
    const challenge = getChallengeForRound(this.round);
    const revealScores =
      this.phase === PHASES.MEETING_TURN_REVEAL ||
      this.phase === PHASES.ROUND_RESULTS ||
      this.phase === PHASES.LEADERBOARD;
    const revealAllRoles = this.phase === PHASES.LEADERBOARD;

    const activeSpeakerId = this.speakerQueue[this.speakerIndex] || null;
    const revealedSpeaker =
      this.phase === PHASES.MEETING_TURN_REVEAL && this.turnRevealInfo
        ? this.turnRevealInfo.playerId
        : null;

    const roster = this.getActiveMatchPlayers().map((p) => ({
      playerId: p.playerId,
      name: p.name,
      college: p.college,
      batchRoom: p.batchRoom,
      online: p.online,
      isTyping: this.typingPlayers.has(p.playerId),
      avatarSeed: p.avatarSeed,
      points: revealScores || p.playerId === playerId ? p.points : 0,
      roundPoints: revealAllRoles ? p.roundPoints : undefined,
      warnings: p.warnings,
      suspicion: this.suspicionById.get(p.playerId) || 0,
      role:
        revealAllRoles || p.playerId === revealedSpeaker ? p.role : null,
      voteAccuracy:
        revealAllRoles && p.totalVotesCast > 0
          ? Math.round((p.accurateVotesCast / p.totalVotesCast) * 100)
          : 0,
      bluffPoints: revealAllRoles ? p.bluffPoints : 0,
      accurateVotesCast: revealAllRoles ? p.accurateVotesCast : 0,
    }));

    const bugBuf =
      me?.role === 'BUG' && this.phase === PHASES.BUG_PHASE
        ? this.bugBuffers.get(playerId)
        : null;

    const eligibleVoters = this.getOnlinePlayers().filter(
      (p) => p.playerId !== activeSpeakerId
    ).length;

    return {
      roomName: this.roomName,
      eventName: this.eventName,
      matchEpoch: this.matchEpoch,
      status: this.status,
      round: this.round,
      maxRounds: this.maxRounds,
      phase: this.phase,
      timerRemaining: this.timerRemaining,
      lobbyCountdownActive: this.lobbyCountdownActive,
      paused: this.paused,
      emergencyPaused: this.emergencyPaused,
      isTestMode: this.isTestMode,
      canCallMeeting:
        !this.paused &&
        this.phase === PHASES.DEVELOPER_PHASE &&
        this.phaseElapsedSec >= 15,
      myRole: me ? me.role : 'DEVELOPER',
      myPoints: me ? me.points : 0,
      myWarnings: me ? me.warnings : 0,
      myEvidence: this.privateEvidence.get(playerId) || [],
      myBugCode: bugBuf ? bugBuf.code : null,
      myBugChangesLeft: bugBuf ? Math.max(0, 2 - bugBuf.changesCount) : 2,
      currentCode: this.yText.toString(),
      activityFeed: this.activityFeed,
      challenge: {
        round: challenge.round,
        filename: challenge.filename,
        title: challenge.title,
        specSummary: challenge.specSummary,
        tests: challenge.tests,
      },
      testSummary: this.roundTestsSummary,
      debuggerScanUsedThisRound: this.debuggerScanUsedThisRound,
      meeting: {
        queue: this.speakerQueue,
        activeSpeakerId,
        speakerIndex: this.speakerIndex,
        statements: this.meetingStatements,
        speakerTyping: this.speakerTyping,
        marksLockedCount: this.currentMarks.size,
        totalVoters: Math.max(0, eligibleVoters),
        myCurrentMark: this.currentMarks.get(playerId) || null,
        currentQuestion: this.currentQuestion,
        questionUsedThisTurn: this.questionUsedThisTurn,
        turnRevealInfo: this.turnRevealInfo,
      },
      roundBadges: this.roundBadges,
      roster,
    };
  }

  async getAdminSnapshot() {
    const [creds, logs, broadcasts, helpRequests] = await Promise.all([
      listCredentials({
        includeAdmins: false,
        includeTest: this.isTestMode,
        onlyTest: this.isTestMode,
      }),
      listAdminLogs({ limit: 80, isTest: this.isTestMode }),
      listBroadcasts({ limit: 30, isTest: this.isTestMode }),
      listHelpRequests({ limit: 50, isTest: this.isTestMode }),
    ]);

    const fullCode = this.yText.toString();
    const sharedPreview = fullCode.split('\n').slice(0, 4).join('\n');

    // Track which admins are focused on which player
    const focusedByPlayer = new Map();
    const uniqueAdminsMap = new Map();
    for (const pres of this.adminPresence.values()) {
      uniqueAdminsMap.set(pres.adminId, {
        adminId: pres.adminId,
        name: pres.name,
        accountType: pres.accountType,
        focusedPlayerId: pres.focusedPlayerId || null,
      });
      if (pres.focusedPlayerId) {
        focusedByPlayer.set(pres.focusedPlayerId, pres.name);
      }
    }

    const operatives = creds.map((c) => {
      const runtime = this.players.get(c.id);
      const member = c.members || {};
      const bugBuf =
        runtime?.role === 'BUG' && this.phase === PHASES.BUG_PHASE
          ? this.bugBuffers.get(c.id)?.code
          : null;
      const previewSource = bugBuf
        ? bugBuf.split('\n').slice(0, 4).join('\n')
        : sharedPreview;

      return {
        playerId: c.id,
        name: member.name || `Player-${c.id.slice(0, 4)}`,
        college: member.college || 'Ergons Participant',
        batchRoom: c.batch_room || '01',
        isTest: Boolean(c.is_test),
        online: runtime ? runtime.online : false,
        role: this.preassignedRoles.get(c.id) || (runtime ? runtime.role : 'DEVELOPER'),
        assignedRole: this.preassignedRoles.get(c.id) || 'AUTO',
        points: runtime ? runtime.points : 0,
        roundPoints: runtime ? runtime.roundPoints : { 1: 0, 2: 0, 3: 0 },
        warnings: runtime ? runtime.warnings : 0,
        credentialStatus: c.status,
        expiresAt: c.expires_at || null,
        lastActive: c.last_login
          ? new Date(c.last_login).toLocaleTimeString()
          : runtime?.lastActive || 'Never',
        codeSnippet: previewSource,
        version: runtime ? runtime.version : 1,
        viewedByAdmin: focusedByPlayer.get(c.id) || null,
        lastActionBy: runtime?.lastActionBy || null,
        screenSharing: Boolean(runtime?.screenSharing),
        screenSharingLocalOnly: Boolean(runtime?.screenSharing),
        screenSharingWarning: runtime?.screenSharingWarning || '',
      };
    });

    return {
      roomName: this.roomName,
      eventName: this.eventName,
      eventValidFrom: this.eventValidFrom,
      status: this.status,
      round: this.round,
      maxRounds: this.maxRounds,
      phase: this.phase,
      timerRemaining: this.timerRemaining,
      paused: this.paused,
      emergencyPaused: this.emergencyPaused,
      isTestMode: this.isTestMode,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      activeSpeakerId: this.speakerQueue[this.speakerIndex] || null,
      serverHealth: this.getServerHealth(),
      adminsOnline: Array.from(uniqueAdminsMap.values()),
      operatives,
      broadcasts,
      helpRequests,
      auditLogs: logs.map((l) => ({
        id: l.id,
        timestamp: l.time ? new Date(l.time).toTimeString().slice(0, 8) : '',
        admin: l.admin,
        action: l.action,
        target: l.target || 'SYSTEM',
        detail: l.details || '',
      })),
    };
  }

  broadcastTick() {
    this.io.emit('room:tick', {
      timerRemaining: this.timerRemaining,
      paused: this.paused,
      emergencyPaused: this.emergencyPaused,
      phase: this.phase,
      round: this.round,
      canCallMeeting:
        !this.paused &&
        this.phase === PHASES.DEVELOPER_PHASE &&
        this.phaseElapsedSec >= 15,
      typingCodes: Array.from(this.typingPlayers),
    });
  }

  broadcastFullState() {
    for (const [playerId, sockId] of this.playerSockets.entries()) {
      this.io
        .to(sockId)
        .emit('room:state', this.getPublicStateForParticipant(playerId));
    }
    void this.broadcastAdminState();
  }

  async broadcastAdminState() {
    if (this.adminSockets.size === 0) return;
    const snap = await this.getAdminSnapshot();
    for (const adminSock of this.adminSockets) {
      this.io.to(adminSock).emit('admin:state', snap);
    }
  }
}
