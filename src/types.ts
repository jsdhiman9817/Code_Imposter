export type ScreenId =
  | 'login'
  | 'lobby'
  | 'role-reveal'
  | 'arena'
  | 'meeting'
  | 'round-results'
  | 'leaderboard'
  | 'admin'
  | 'screen-consent'
  | 'not-found';

export type AccountType = 'participant' | 'admin' | 'super_admin';

export type RoleType = 'DEVELOPER' | 'BUG' | 'DEBUGGER';

export type ServerPhase =
  | 'LOBBY'
  | 'ROLE_REVEAL'
  | 'DEVELOPER_PHASE'
  | 'TIMES_UP'
  | 'BUG_PHASE'
  | 'DEBUGGER_SCAN'
  | 'CODE_RUN_RESULTS'
  | 'MEETING'
  | 'MEETING_SUSPENSE'
  | 'MEETING_TURN_REVEAL'
  | 'ROUND_RESULTS'
  | 'LEADERBOARD';

export type CredentialStatus = 'active' | 'unused' | 'blocked' | 'deleted';

export interface ChallengeTestDef {
  id: string;
  name: string;
  fnBody: string;
}

export interface UnitTestCase {
  id: string;
  name: string;
  passed: boolean;
  durationMs: number;
  detail: string;
  errorLocation?: string | null;
}

export interface RosterOperative {
  playerId: string;
  name: string;
  college: string;
  batchRoom: string;
  online: boolean;
  isTyping: boolean;
  avatarSeed: number;
  points: number;
  roundPoints?: Record<number, number>;
  warnings: number;
  suspicion: number;
  role: RoleType | null;
  voteAccuracy: number;
  bluffPoints: number;
  accurateVotesCast: number;
}

export interface ActivityEvent {
  id: string;
  text: string;
  timestamp: string;
}

export interface SpotlightStatement {
  id: string;
  playerId: string;
  text: string;
  timestamp: string;
}

export interface TurnRevealInfo {
  playerId: string;
  name: string;
  role: RoleType;
  correctVoters: number;
  fooledVoters: number;
}

export interface RoundBadge {
  round?: number;
  title: string;
  playerName: string;
  detail: string;
}

export interface PublicRoomState {
  roomName: string;
  eventName: string;
  matchEpoch: number;
  status: 'waiting' | 'in_progress' | 'finished';
  round: number;
  maxRounds: number;
  phase: ServerPhase;
  timerRemaining: number;
  lobbyCountdownActive: boolean;
  paused: boolean;
  emergencyPaused: boolean;
  isTestMode: boolean;
  canCallMeeting: boolean;
  myRole: RoleType;
  myPoints: number;
  myWarnings: number;
  myEvidence: string[];
  myBugCode: string | null;
  myBugChangesLeft: number;
  currentCode?: string;
  activityFeed: ActivityEvent[];
  challenge: {
    round: number;
    filename: string;
    title: string;
    specSummary: string;
    tests: ChallengeTestDef[];
  };
  testSummary: {
    passedCount: number;
    totalCount: number;
    results: UnitTestCase[];
    bonusAwardedTo: 'DEVELOPERS' | 'BUGS' | null;
  };
  debuggerScanUsedThisRound: boolean;
  meeting: {
    queue: string[];
    activeSpeakerId: string | null;
    speakerIndex: number;
    statements: SpotlightStatement[];
    speakerTyping: boolean;
    marksLockedCount: number;
    totalVoters: number;
    myCurrentMark: 'DEVELOPER' | 'BUG' | null;
    currentQuestion: { askerAlias: string; text: string } | null;
    questionUsedThisTurn: boolean;
    turnRevealInfo: TurnRevealInfo | null;
  };
  roundBadges: RoundBadge[];
  roster: RosterOperative[];
}

export interface AdminOperative {
  playerId: string;
  name: string;
  college: string;
  batchRoom: string;
  isTest: boolean;
  online: boolean;
  role: RoleType;
  points: number;
  roundPoints: Record<number, number>;
  warnings: number;
  credentialStatus: CredentialStatus;
  expiresAt: string | null;
  lastActive: string;
  codeSnippet: string;
  version: number;
  viewedByAdmin: string | null;
  lastActionBy: string | null;
  screenSharing: boolean;
  screenShareState?: MonitoringShareState;
  screenSharingLocalOnly: boolean;
  screenSharingWarning: string;
  monitoringConnectionStatus?: MonitoringConnectionStatus;
  assignedRole?: RoleType | 'AUTO';
}

export type MonitoringConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'failed'
  | 'disconnected';

export type MonitoringShareState = 'not_started' | 'active' | 'stopped';

export interface MonitoringSessionRecord {
  id: string;
  admin_id: string;
  admin_name?: string;
  participant_id: string;
  participant_name?: string;
  lease_token?: string;
  status: 'active' | 'released' | 'expired';
  connection_status: MonitoringConnectionStatus;
  created_at: string;
  heartbeat_at: string;
  expires_at: string;
}

export interface MonitoringStatusSnapshot {
  ok: boolean;
  max_sessions: number;
  active_count: number;
  sessions: MonitoringSessionRecord[];
  consents: {
    participant_id: string;
    active: boolean;
    share_state: MonitoringShareState;
    heartbeat_at: string;
    expires_at: string;
  }[];
  supabaseConnected?: boolean;
  realtimeSignalingAvailable?: boolean;
  turnConfigured?: boolean;
}

export interface MonitoringNotification {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  message: string;
  timestamp: string;
}

export interface AdminAccountRow {
  id: string;
  name: string;
  college: string;
  batchRoom: string;
  status: CredentialStatus;
  expiresAt: string | null;
  lastLogin: string | null;
  createdBy: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  admin: string;
  action: string;
  target: string;
  detail: string;
}

export interface BroadcastHistoryRow {
  id: string;
  message: string;
  target: string;
  duration: number;
  sent_by: string;
  sent_at: string;
}

export interface HelpRequestRow {
  id: string;
  player_id: string | null;
  player_name: string;
  room: string;
  category: string;
  message: string;
  status: 'open' | 'resolved';
  resolved_by: string | null;
  admin_reply: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface ServerHealth {
  status: 'OK' | 'SLOW' | 'DOWN';
  connectedSockets: number;
  roomsInPlay: number;
  avgResponseDelayMs: number;
  lastSavedAt: string | null;
  dbConnected: boolean;
}

export interface AdminOnlineEntry {
  adminId: string;
  name: string;
  accountType: AccountType;
  focusedPlayerId: string | null;
}

export interface AdminStateSnapshot {
  roomName: string;
  eventName: string;
  eventValidFrom?: string | null;
  status: string;
  round: number;
  maxRounds: number;
  phase: ServerPhase;
  timerRemaining: number;
  paused: boolean;
  emergencyPaused: boolean;
  isTestMode: boolean;
  startedAt: string | null;
  endedAt: string | null;
  activeSpeakerId: string | null;
  serverHealth: ServerHealth;
  adminsOnline: AdminOnlineEntry[];
  operatives: AdminOperative[];
  broadcasts: BroadcastHistoryRow[];
  helpRequests: HelpRequestRow[];
  auditLogs: AuditLogEntry[];
  self?: {
    credId: string;
    name: string;
    accountType: AccountType;
  };
}

export interface CreatedCredentialItem {
  id: string;
  name: string;
  college: string;
  batchRoom: string;
  accountType: AccountType;
  status: CredentialStatus;
  assignedRole?: RoleType | 'AUTO';
  plainCode: string;
}

export interface PostEventReport {
  eventName: string;
  roomName: string;
  isTestMode: boolean;
  startedAt: string | null;
  endedAt: string;
  totalRounds: number;
  totalParticipants: number;
  totalWarnings: number;
  winners: {
    rank: number;
    name: string;
    college: string;
    role: RoleType;
    points: number;
  }[];
  standings: {
    rank: number;
    name: string;
    college: string;
    batchRoom: string;
    role: RoleType;
    points: number;
    roundPoints: Record<number, number>;
    warnings: number;
    accurateVotesCast: number;
    voteAccuracy: number;
  }[];
  badges: RoundBadge[];
  colleges: { college: string; count: number }[];
}

export interface BroadcastAlert {
  id: string;
  target: string;
  message: string;
  duration?: number;
  sentBy?: string;
  timestamp: string;
}

export interface HelpReplyNotice {
  from: string;
  message: string;
  timestamp: string;
}
