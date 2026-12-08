import {
  AccountType,
  AdminAccountRow,
  AdminStateSnapshot,
  CreatedCredentialItem,
  MonitoringConnectionStatus,
  MonitoringSessionRecord,
  MonitoringStatusSnapshot,
  PostEventReport,
  PublicRoomState,
} from '../types';

export const API_URL =
  import.meta.env.VITE_API_URL ||
  (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:4000');

export const WS_URL =
  import.meta.env.VITE_WS_URL || API_URL.replace(/^http/, 'ws');

export interface LoginResponse {
  accountType: AccountType;
  sessionToken: string;
  user: {
    playerId: string;
    name: string;
    college: string;
    batchRoom: string;
  };
}

export class ApiError extends Error {
  status: number;
  requiresSecondFactor?: boolean;
  data?: Record<string, unknown>;
  constructor(
    message: string,
    status: number,
    requiresSecondFactor?: boolean,
    data?: Record<string, unknown>
  ) {
    super(message);
    this.status = status;
    this.requiresSecondFactor = requiresSecondFactor;
    this.data = data;
  }
}

export async function apiLogin(
  accessId?: string,
  sessionToken?: string | null,
  secret?: string
): Promise<LoginResponse> {
  const res = await fetch(`${API_URL}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accessId: accessId || undefined,
      secret: secret || undefined,
      sessionToken: sessionToken || undefined,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new ApiError(
      data?.error || 'LOGIN_FAILED',
      res.status,
      Boolean(data?.requiresSecondFactor)
    );
  }
  return data;
}

function authHeaders(sessionToken: string) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${sessionToken}`,
  };
}

async function adminPost<T>(
  path: string,
  sessionToken: string,
  body: Record<string, unknown> = {}
): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: authHeaders(sessionToken),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data?.error || 'REQUEST_FAILED', res.status);
  }
  return data as T;
}

export async function fetchRoomState(
  sessionToken: string
): Promise<PublicRoomState> {
  const res = await fetch(`${API_URL}/api/room/state`, {
    headers: authHeaders(sessionToken),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data?.error || 'ROOM_STATE_FAILED', res.status);
  return data as PublicRoomState;
}

export async function fetchAdminState(
  sessionToken: string
): Promise<AdminStateSnapshot> {
  const res = await fetch(`${API_URL}/api/admin/state`, {
    headers: authHeaders(sessionToken),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data?.error || 'ADMIN_STATE_FAILED', res.status);
  return data as AdminStateSnapshot;
}

async function monitoringPost<T>(
  path: string,
  sessionToken: string,
  body: Record<string, unknown>
): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: authHeaders(sessionToken),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      data?.message || data?.error || 'MONITORING_REQUEST_FAILED',
      res.status,
      false,
      data
    );
  }
  return data as T;
}

export async function fetchMonitoringIceServers(
  sessionToken: string
): Promise<{ iceServers: RTCIceServer[]; turnConfigured: boolean }> {
  const res = await fetch(`${API_URL}/api/monitoring/ice-servers`, {
    headers: authHeaders(sessionToken),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data?.error || 'ICE_SERVERS_FAILED', res.status, false, data);
  }
  return data;
}

export async function fetchMonitoringStatus(
  sessionToken: string
): Promise<MonitoringStatusSnapshot> {
  const res = await fetch(`${API_URL}/api/monitoring/status`, {
    headers: authHeaders(sessionToken),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data?.error || 'MONITORING_STATUS_FAILED', res.status, false, data);
  }
  return data as MonitoringStatusSnapshot;
}

export async function fetchMonitoringRealtimeToken(
  sessionToken: string
): Promise<{ accessToken: string; expiresIn: number } | null> {
  const res = await fetch(`${API_URL}/api/monitoring/realtime-token`, {
    headers: authHeaders(sessionToken),
  });
  if (!res.ok) return null;
  return res.json().catch(() => null);
}

export async function acquireMonitoringLock(
  sessionToken: string,
  participantId: string,
  replaceExisting = false
): Promise<{ ok: boolean; session: MonitoringSessionRecord }> {
  const path = replaceExisting
    ? '/api/monitoring/sessions/switch'
    : '/api/monitoring/sessions';
  return monitoringPost(path, sessionToken, { participantId });
}

export async function heartbeatMonitoringSessionApi(
  sessionToken: string,
  sessionId: string,
  leaseToken: string,
  connectionStatus?: MonitoringConnectionStatus
): Promise<{ ok: boolean; session: MonitoringSessionRecord }> {
  return monitoringPost(`/api/monitoring/sessions/${sessionId}/heartbeat`, sessionToken, {
    leaseToken,
    ...(connectionStatus ? { connectionStatus } : {}),
  });
}

export async function releaseMonitoringSessionApi(
  sessionToken: string,
  sessionId: string,
  leaseToken?: string
): Promise<{ ok: boolean }> {
  const res = await fetch(`${API_URL}/api/monitoring/sessions/${sessionId}`, {
    method: 'DELETE',
    headers: authHeaders(sessionToken),
    body: JSON.stringify(leaseToken ? { leaseToken } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data?.error || 'RELEASE_FAILED', res.status, false, data);
  }
  return data;
}

export async function setParticipantScreenConsent(
  sessionToken: string,
  granted: boolean
): Promise<void> {
  await monitoringPost('/api/monitoring/consent', sessionToken, { granted });
}

export async function heartbeatParticipantScreenConsent(
  sessionToken: string
): Promise<void> {
  await monitoringPost('/api/monitoring/consent/heartbeat', sessionToken, {});
}

// Participant ID Manager
export async function adminCreateCredentials(
  sessionToken: string,
  payload: {
    name?: string;
    college?: string;
    whatsapp?: string;
    email?: string;
    batchRoom?: string;
    count?: number;
    csvText?: string;
    assignedRole?: 'AUTO' | 'DEVELOPER' | 'BUG' | 'DEBUGGER';
  }
): Promise<{ created: CreatedCredentialItem[] }> {
  return adminPost('/api/admin/credentials/create', sessionToken, payload);
}

export async function adminSetEventSchedule(
  sessionToken: string,
  validFrom: string | null
): Promise<{ ok: boolean; eventValidFrom: string | null }> {
  return adminPost('/api/admin/schedule', sessionToken, { validFrom });
}

export async function adminBlockCredential(
  sessionToken: string,
  credId: string,
  blocked: boolean,
  expectedVersion?: number
) {
  return adminPost('/api/admin/credentials/block', sessionToken, {
    credId,
    blocked,
    expectedVersion,
  });
}

export async function adminResetCredential(
  sessionToken: string,
  credId: string,
  expectedVersion?: number
) {
  return adminPost('/api/admin/credentials/reset', sessionToken, {
    credId,
    expectedVersion,
  });
}

export async function adminDeleteCredential(
  sessionToken: string,
  credId: string,
  expectedVersion?: number
) {
  return adminPost('/api/admin/credentials/delete', sessionToken, {
    credId,
    expectedVersion,
  });
}

// Live Match Controls (REST fallback when Socket.IO is unavailable)
export async function adminMatchAction(
  sessionToken: string,
  action:
    | 'start_lobby_countdown'
    | 'start_match'
    | 'emergency_pause'
    | 'pause_resume'
    | 'end_round'
    | 'end_event'
): Promise<{ ok: boolean; phase: string; status: string }> {
  return adminPost('/api/admin/match/action', sessionToken, { action });
}

// Live Player Actions & Scores
export async function adminWarnPlayer(
  sessionToken: string,
  playerId: string,
  reason: string,
  expectedVersion?: number
) {
  return adminPost('/api/admin/player/warn', sessionToken, {
    playerId,
    reason,
    expectedVersion,
  });
}

export async function adminKickPlayer(
  sessionToken: string,
  playerId: string,
  expectedVersion?: number
) {
  return adminPost('/api/admin/player/kick', sessionToken, {
    playerId,
    expectedVersion,
  });
}

export async function adminAdjustScore(
  sessionToken: string,
  playerId: string,
  points: number,
  reason: string,
  expectedVersion?: number
) {
  return adminPost('/api/admin/score/adjust', sessionToken, {
    playerId,
    points,
    reason,
    expectedVersion,
  });
}

export async function adminSendBroadcast(
  sessionToken: string,
  payload: {
    message: string;
    targetType: 'all' | 'room' | 'member';
    targetId?: string | null;
    duration: number;
  }
) {
  return adminPost('/api/admin/broadcasts', sessionToken, payload);
}

export async function adminResolveHelpRequest(
  sessionToken: string,
  requestId: string,
  replyMessage?: string
) {
  return adminPost('/api/admin/help/resolve', sessionToken, {
    requestId,
    replyMessage,
  });
}

export async function adminRestoreLatestSnapshot(sessionToken: string) {
  return adminPost('/api/admin/snapshot/restore', sessionToken, {});
}

export async function adminStartTestMode(sessionToken: string) {
  return adminPost('/api/admin/test-mode/start', sessionToken, {});
}

export async function adminWipeTestMode(sessionToken: string) {
  return adminPost('/api/admin/test-mode/wipe', sessionToken, {});
}

export async function fetchPostEventReport(
  sessionToken: string
): Promise<PostEventReport> {
  const res = await fetch(`${API_URL}/api/admin/report`, {
    headers: authHeaders(sessionToken),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data?.error || 'REPORT_FAILED', res.status);
  return data as PostEventReport;
}

// Super Admin Only — Admin Accounts
export async function fetchAdminsList(
  sessionToken: string
): Promise<AdminAccountRow[]> {
  const res = await fetch(`${API_URL}/api/admin/admins`, {
    headers: authHeaders(sessionToken),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data?.error || 'LOAD_ADMINS_FAILED', res.status);
  return data.admins || [];
}

export async function superAdminCreateAdminAccount(
  sessionToken: string,
  payload: { name: string; batchRoom: string; expiresAt?: string | null }
): Promise<{ created: AdminAccountRow; plainCode: string }> {
  return adminPost('/api/admin/admins/create', sessionToken, payload);
}

export async function superAdminBlockAdmin(
  sessionToken: string,
  credId: string,
  blocked: boolean
) {
  return adminPost('/api/admin/admins/block', sessionToken, { credId, blocked });
}

export async function superAdminSetAdminExpiry(
  sessionToken: string,
  credId: string,
  expiresAt: string | null
) {
  return adminPost('/api/admin/admins/expiry', sessionToken, {
    credId,
    expiresAt,
  });
}

export async function superAdminResetAdminId(
  sessionToken: string,
  credId: string
): Promise<{ plainCode: string }> {
  return adminPost('/api/admin/admins/reset', sessionToken, { credId });
}

export async function superAdminDeleteAdmin(
  sessionToken: string,
  credId: string
) {
  return adminPost('/api/admin/admins/delete', sessionToken, { credId });
}
