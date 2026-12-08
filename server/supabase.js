import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import {
  generateFormattedId,
  hashAccessId,
  normalizeAccessId,
  normalizeBatchRoom,
} from './utils/idCrypto.js';

dotenv.config();

const SUPABASE_URL = process.env.SUPABASE_URL?.trim();
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

const isPublishableKey = Boolean(
  SUPABASE_SERVICE_ROLE_KEY &&
    SUPABASE_SERVICE_ROLE_KEY.startsWith('sb_publishable_')
);
if (isPublishableKey) {
  console.warn(
    '[SUPABASE WARNING] SUPABASE_SERVICE_ROLE_KEY is set to a sb_publishable_ key, which is blocked by RLS. Use your sb_secret_ / service_role key instead. Falling back to local memory store.'
  );
}

const supabase =
  SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY && !isPublishableKey
    ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;

export function isSupabaseConnected() {
  return Boolean(supabase);
}

function requireSupabaseForMonitoring() {
  return Boolean(supabase);
}

const MONITORING_LEASE_MS = 45_000;
const CONSENT_LEASE_MS = 30_000;
const MAX_MONITORING_SESSIONS = 3;

function pruneExpiredMonitoringInMemory() {
  const now = Date.now();
  for (const s of mem.monitoringSessions) {
    if (s.status === 'active' && new Date(s.expires_at).getTime() <= now) {
      s.status = 'expired';
      s.connection_status = 'disconnected';
      s.ended_at = new Date(now).toISOString();
    }
  }
}

function resolveMemActorName(actorId) {
  const cred = mem.credentials.find((c) => c.id === actorId);
  if (cred?.member_id) {
    const member = mem.members.find((m) => m.id === cred.member_id);
    if (member?.name) return member.name;
  }
  const envCfg = getEnvSuperAdminConfig();
  if (envCfg.id && actorId === '00000000-0000-4000-8000-000000000099') {
    return 'Super Admin';
  }
  return cred?.account_type === 'super_admin' ? 'Super Admin' : 'Admin';
}

async function monitoringRpc(functionName, args) {
  if (!requireSupabaseForMonitoring()) {
    throw new Error('MONITORING_REQUIRES_SUPABASE_CONFIGURATION');
  }
  const { data, error } = await supabase.rpc(functionName, args);
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data;
}

export async function acquireMonitoringSession({
  adminId,
  participantId,
  replaceExisting = false,
  adminName = 'Admin',
}) {
  if (supabase) {
    return monitoringRpc('monitoring_acquire', {
      p_admin_id: adminId,
      p_participant_id: participantId,
      p_replace_existing: replaceExisting,
    });
  }

  pruneExpiredMonitoringInMemory();
  const now = Date.now();
  const consent = mem.screenConsent.get(participantId);
  if (!consent || !consent.active || new Date(consent.expires_at).getTime() <= now) {
    return { ok: false, error: 'PARTICIPANT_NOT_CONSENTED' };
  }

  const existingByAdmin = mem.monitoringSessions.find(
    (s) => s.status === 'active' && s.admin_id === adminId
  );
  if (existingByAdmin && existingByAdmin.participant_id === participantId) {
    existingByAdmin.heartbeat_at = new Date(now).toISOString();
    existingByAdmin.expires_at = new Date(now + MONITORING_LEASE_MS).toISOString();
    return { ok: true, session: { ...existingByAdmin } };
  }

  const existingByParticipant = mem.monitoringSessions.find(
    (s) => s.status === 'active' && s.participant_id === participantId
  );
  if (existingByParticipant) {
    return {
      ok: false,
      error: 'PARTICIPANT_ALREADY_VIEWED',
      assigned_admin_id: existingByParticipant.admin_id,
      assigned_admin_name:
        existingByParticipant.admin_name || resolveMemActorName(existingByParticipant.admin_id),
    };
  }

  if (existingByAdmin && !replaceExisting) {
    return { ok: false, error: 'ADMIN_ALREADY_VIEWING' };
  }

  const activeCount = mem.monitoringSessions.filter((s) => s.status === 'active').length;
  if (activeCount >= MAX_MONITORING_SESSIONS && !existingByAdmin) {
    return { ok: false, error: 'MONITORING_CAPACITY_FULL' };
  }

  if (existingByAdmin) {
    existingByAdmin.status = 'released';
    existingByAdmin.connection_status = 'disconnected';
    existingByAdmin.ended_at = new Date(now).toISOString();
  }

  const session = {
    id: crypto.randomUUID(),
    admin_id: adminId,
    admin_name: adminName || resolveMemActorName(adminId),
    participant_id: participantId,
    lease_token: crypto.randomUUID(),
    status: 'active',
    connection_status: 'connecting',
    created_at: new Date(now).toISOString(),
    heartbeat_at: new Date(now).toISOString(),
    expires_at: new Date(now + MONITORING_LEASE_MS).toISOString(),
    ended_at: null,
  };
  mem.monitoringSessions.push(session);
  return { ok: true, session: { ...session } };
}

export async function setParticipantScreenConsent({ participantId, granted }) {
  if (supabase) {
    return monitoringRpc('monitoring_set_consent', {
      p_participant_id: participantId,
      p_granted: granted,
    });
  }

  const now = Date.now();
  if (granted) {
    mem.screenConsent.set(participantId, {
      participant_id: participantId,
      active: true,
      share_state: 'active',
      granted_at: new Date(now).toISOString(),
      heartbeat_at: new Date(now).toISOString(),
      expires_at: new Date(now + CONSENT_LEASE_MS).toISOString(),
    });
  } else {
    mem.screenConsent.set(participantId, {
      participant_id: participantId,
      active: false,
      share_state: 'stopped',
      granted_at: null,
      heartbeat_at: new Date(now).toISOString(),
      expires_at: new Date(now).toISOString(),
    });
    for (const s of mem.monitoringSessions) {
      if (s.participant_id === participantId && s.status === 'active') {
        s.status = 'released';
        s.connection_status = 'disconnected';
        s.ended_at = new Date(now).toISOString();
      }
    }
  }
  return { ok: true, active: granted };
}

export async function heartbeatParticipantScreenConsent(participantId) {
  if (supabase) {
    return monitoringRpc('monitoring_consent_heartbeat', {
      p_participant_id: participantId,
    });
  }
  const consent = mem.screenConsent.get(participantId);
  if (!consent || !consent.active) {
    return { ok: false, error: 'CONSENT_NOT_ACTIVE' };
  }
  const now = Date.now();
  consent.heartbeat_at = new Date(now).toISOString();
  consent.expires_at = new Date(now + CONSENT_LEASE_MS).toISOString();
  return { ok: true };
}

export async function heartbeatMonitoringSession({
  sessionId,
  adminId,
  leaseToken,
  connectionStatus = null,
}) {
  if (supabase) {
    return monitoringRpc('heartbeat_monitoring_session', {
      p_session_id: sessionId,
      p_admin_id: adminId,
      p_lease_token: leaseToken,
      p_connection_status: connectionStatus,
    });
  }

  pruneExpiredMonitoringInMemory();
  const now = Date.now();
  const session = mem.monitoringSessions.find(
    (s) =>
      s.id === sessionId &&
      s.admin_id === adminId &&
      s.lease_token === leaseToken &&
      s.status === 'active'
  );
  if (!session) {
    return { ok: false, error: 'SESSION_NOT_OWNED_OR_EXPIRED' };
  }
  const consent = mem.screenConsent.get(session.participant_id);
  if (!consent || !consent.active || new Date(consent.expires_at).getTime() <= now) {
    session.status = 'released';
    session.connection_status = 'disconnected';
    session.ended_at = new Date(now).toISOString();
    return { ok: false, error: 'SESSION_NOT_OWNED_OR_CONSENT_EXPIRED' };
  }

  session.heartbeat_at = new Date(now).toISOString();
  session.expires_at = new Date(now + MONITORING_LEASE_MS).toISOString();
  if (
    connectionStatus &&
    ['connecting', 'connected', 'failed', 'disconnected'].includes(connectionStatus)
  ) {
    session.connection_status = connectionStatus;
  }
  return { ok: true, session: { ...session } };
}

export async function releaseMonitoringSessionByActor({
  sessionId,
  actorId,
  leaseToken = null,
}) {
  if (supabase) {
    return monitoringRpc('release_monitoring_lock', {
      p_session_id: sessionId,
      p_actor_id: actorId,
      p_lease_token: leaseToken,
    });
  }

  pruneExpiredMonitoringInMemory();
  const now = Date.now();
  const session = mem.monitoringSessions.find(
    (s) =>
      s.id === sessionId &&
      s.status === 'active' &&
      (s.admin_id === actorId || s.participant_id === actorId) &&
      (!leaseToken || s.lease_token === leaseToken)
  );
  if (!session) {
    return { ok: false, error: 'SESSION_NOT_OWNED' };
  }
  session.status = 'released';
  session.connection_status = 'disconnected';
  session.ended_at = new Date(now).toISOString();
  return { ok: true, session: { ...session } };
}

export async function listActiveMonitoringSessions() {
  if (supabase) {
    const res = await monitoringRpc('get_monitoring_status', {});
    return res?.sessions || [];
  }
  pruneExpiredMonitoringInMemory();
  return mem.monitoringSessions
    .filter((s) => s.status === 'active')
    .map((s) => ({
      id: s.id,
      admin_id: s.admin_id,
      admin_name: s.admin_name || resolveMemActorName(s.admin_id),
      participant_id: s.participant_id,
      status: s.status,
      connection_status: s.connection_status,
      created_at: s.created_at,
      heartbeat_at: s.heartbeat_at,
      expires_at: s.expires_at,
    }));
}

export async function getMonitoringStatusSnapshot() {
  if (supabase) {
    return monitoringRpc('get_monitoring_status', {});
  }
  pruneExpiredMonitoringInMemory();
  const now = Date.now();
  const sessions = await listActiveMonitoringSessions();
  const consents = Array.from(mem.screenConsent.values()).map((c) => {
    const isActive = c.active && new Date(c.expires_at).getTime() > now;
    return {
      participant_id: c.participant_id,
      active: isActive,
      share_state: isActive ? 'active' : c.share_state === 'stopped' ? 'stopped' : 'not_started',
      heartbeat_at: c.heartbeat_at,
      expires_at: c.expires_at,
    };
  });
  return {
    ok: true,
    max_sessions: MAX_MONITORING_SESSIONS,
    active_count: sessions.length,
    sessions,
    consents,
  };
}

export async function getActiveMonitoringSessionById(sessionId) {
  if (supabase) {
    const { data, error } = await supabase
      .from('screen_monitoring_sessions')
      .select('id, admin_id, participant_id, lease_token, status, connection_status, expires_at')
      .eq('id', sessionId)
      .eq('status', 'active')
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();
    if (error) return null;
    return data || null;
  }
  pruneExpiredMonitoringInMemory();
  return (
    mem.monitoringSessions.find(
      (s) => s.id === sessionId && s.status === 'active'
    ) || null
  );
}

export function getEnvSuperAdminConfig() {
  return {
    id: normalizeAccessId(process.env.SUPER_ADMIN_ID || ''),
    secret: (process.env.SUPER_ADMIN_SECRET || '').trim(),
  };
}

// ============================================================================
// In-Memory Fallback Store (Stores code_hash ONLY - zero plaintext IDs persisted)
// ============================================================================
const mem = {
  members: [],
  credentials: [],
  games: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      room_name: 'ROOM-01',
      event_name: 'CODE IMPOSTER // SEASON 01',
      status: 'waiting',
      current_round: 1,
      current_phase: 'LOBBY',
      timer_remaining: 180,
      is_test: false,
      started_at: null,
      ended_at: null,
      created_at: new Date().toISOString(),
    },
  ],
  broadcasts: [],
  game_snapshots: [],
  help_requests: [],
  warnings: [],
  admin_log: [],
  monitoringSessions: [],
  screenConsent: new Map(),
  envSuperAdminSessionId: null,
  envSuperAdminLastLogin: null,
};

let dbLastHealthy = true;
export function isDbHealthy() {
  return dbLastHealthy;
}

function attachMember(cred) {
  if (!cred) return null;
  const member = mem.members.find((m) => m.id === cred.member_id) || null;
  return { ...cred, members: member };
}

async function generateUniqueCredentialPair(accountType, batchRoom = '01') {
  const safeRoom = normalizeBatchRoom(batchRoom);
  for (let attempt = 0; attempt < 200; attempt++) {
    const plainCode = generateFormattedId(accountType, safeRoom);
    const codeHash = hashAccessId(plainCode);

    if (!supabase) {
      const clash = mem.credentials.some((c) => c.code_hash === codeHash);
      if (!clash) return { plainCode, codeHash, batchRoom: safeRoom };
    } else {
      const { data, error } = await supabase
        .from('credentials')
        .select('id')
        .eq('code_hash', codeHash)
        .maybeSingle();
      if (error) {
        dbLastHealthy = false;
        throw error;
      }
      dbLastHealthy = true;
      if (!data) return { plainCode, codeHash, batchRoom: safeRoom };
    }
  }
  throw new Error('UNABLE_TO_ALLOCATE_UNIQUE_ID');
}

export async function findCredentialByCode(rawAccessId) {
  const normalized = normalizeAccessId(rawAccessId);
  if (!normalized) return null;
  const codeHash = hashAccessId(normalized);
  const envSA = getEnvSuperAdminConfig();

  if (envSA.id && codeHash === hashAccessId(envSA.id)) {
    if (!supabase) {
      return {
        id: '00000000-0000-4000-8000-0000000000sa',
        code_hash: codeHash,
        account_type: 'super_admin',
        batch_room: '01',
        member_id: null,
        status: mem.envSuperAdminSessionId ? 'active' : 'unused',
        session_id: mem.envSuperAdminSessionId,
        last_login: mem.envSuperAdminLastLogin,
        expires_at: null,
        created_by: 'SYSTEM_ENV',
        is_test: false,
        created_at: new Date().toISOString(),
        members: { name: 'Super Admin', college: 'Ergons HQ' },
        isEnvSuperAdmin: true,
      };
    }

    const { data, error } = await supabase
      .from('credentials')
      .select('*, members(*)')
      .eq('code_hash', codeHash)
      .maybeSingle();
    if (error) {
      dbLastHealthy = false;
      throw error;
    }
    dbLastHealthy = true;
    if (data) return { ...data, isEnvSuperAdmin: true };

    const { data: created, error: insErr } = await supabase
      .from('credentials')
      .insert({
        code_hash: codeHash,
        account_type: 'super_admin',
        batch_room: '01',
        status: 'unused',
        created_by: 'SYSTEM_ENV',
      })
      .select('*, members(*)')
      .single();
    if (insErr) {
      dbLastHealthy = false;
      throw insErr;
    }
    return { ...created, isEnvSuperAdmin: true };
  }

  if (!supabase) {
    const cred = mem.credentials.find((c) => c.code_hash === codeHash);
    return attachMember(cred);
  }

  const { data, error } = await supabase
    .from('credentials')
    .select('*, members(*)')
    .eq('code_hash', codeHash)
    .maybeSingle();
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data;
}

export async function findCredentialById(credId) {
  if (!credId) return null;
  if (credId === '00000000-0000-4000-8000-0000000000sa') {
    const envSA = getEnvSuperAdminConfig();
    return {
      id: credId,
      code_hash: envSA.id ? hashAccessId(envSA.id) : 'env-sa',
      account_type: 'super_admin',
      batch_room: '01',
      member_id: null,
      status: mem.envSuperAdminSessionId ? 'active' : 'unused',
      session_id: mem.envSuperAdminSessionId,
      last_login: mem.envSuperAdminLastLogin,
      expires_at: null,
      is_test: false,
      members: { name: 'Super Admin', college: 'Ergons HQ' },
      isEnvSuperAdmin: true,
    };
  }

  if (!supabase) {
    const cred = mem.credentials.find((c) => c.id === credId);
    return attachMember(cred);
  }

  const { data, error } = await supabase
    .from('credentials')
    .select('*, members(*)')
    .eq('id', credId)
    .maybeSingle();
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data;
}

export async function updateCredentialById(credId, patch) {
  const cleanPatch = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined)
  );
  if (credId === '00000000-0000-4000-8000-0000000000sa' && !supabase) {
    if ('session_id' in cleanPatch) {
      mem.envSuperAdminSessionId = cleanPatch.session_id;
    }
    if ('last_login' in cleanPatch) {
      mem.envSuperAdminLastLogin = cleanPatch.last_login;
    }
    return findCredentialById(credId);
  }

  if (!supabase) {
    const idx = mem.credentials.findIndex((c) => c.id === credId);
    if (idx === -1) return null;
    mem.credentials[idx] = { ...mem.credentials[idx], ...cleanPatch };
    return attachMember(mem.credentials[idx]);
  }

  const { data, error } = await supabase
    .from('credentials')
    .update(cleanPatch)
    .eq('id', credId)
    .select('*, members(*)')
    .maybeSingle();
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data;
}

export async function listCredentials({
  includeAdmins = false,
  includeTest = true,
  onlyTest = false,
} = {}) {
  if (!supabase) {
    return mem.credentials
      .filter((c) => {
        if (c.status === 'deleted') return false;
        if (onlyTest && !c.is_test) return false;
        if (!includeTest && c.is_test) return false;
        return includeAdmins
          ? c.account_type === 'participant' || c.account_type === 'admin'
          : c.account_type === 'participant';
      })
      .map(attachMember)
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  }

  let query = supabase
    .from('credentials')
    .select('*, members(*)')
    .neq('status', 'deleted')
    .order('created_at', { ascending: false });

  if (onlyTest) query = query.eq('is_test', true);
  else if (!includeTest) query = query.eq('is_test', false);

  if (includeAdmins) {
    query = query.in('account_type', ['participant', 'admin']);
  } else {
    query = query.eq('account_type', 'participant');
  }

  const { data, error } = await query;
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data || [];
}

export async function createCredentialWithMember({
  name,
  college = '',
  whatsapp = '',
  email = '',
  accountType = 'participant',
  batchRoom = '01',
  assignedRole = 'AUTO',
  expiresAt = null,
  createdBy = 'HOST',
  isTest = false,
}) {
  const { plainCode, codeHash, batchRoom: safeRoom } =
    await generateUniqueCredentialPair(accountType, batchRoom);

  if (!supabase) {
    const memberId = crypto.randomUUID();
    const member = {
      id: memberId,
      name: name || (accountType === 'admin' ? 'Host Admin' : 'Participant'),
      college: college || (accountType === 'admin' ? 'Ergons Host' : ''),
      whatsapp: whatsapp || null,
      email: email || null,
      created_at: new Date().toISOString(),
    };
    mem.members.push(member);

    const cred = {
      id: crypto.randomUUID(),
      code_hash: codeHash,
      account_type: accountType,
      batch_room: safeRoom,
      assigned_role: assignedRole,
      member_id: memberId,
      status: 'unused',
      session_id: null,
      last_login: null,
      expires_at: expiresAt || null,
      created_by: createdBy,
      is_test: Boolean(isTest),
      created_at: new Date().toISOString(),
    };
    mem.credentials.push(cred);
    return { record: attachMember(cred), plainCode };
  }

  const { data: memberRow, error: mErr } = await supabase
    .from('members')
    .insert({
      name: name || (accountType === 'admin' ? 'Host Admin' : 'Participant'),
      college: college || (accountType === 'admin' ? 'Ergons Host' : ''),
      whatsapp: whatsapp || null,
      email: email || null,
    })
    .select()
    .single();
  if (mErr) {
    dbLastHealthy = false;
    throw mErr;
  }

  const { data: credRow, error: cErr } = await supabase
    .from('credentials')
    .insert({
      code_hash: codeHash,
      account_type: accountType,
      batch_room: safeRoom,
      assigned_role: assignedRole,
      member_id: memberRow.id,
      status: 'unused',
      expires_at: expiresAt || null,
      created_by: createdBy,
      is_test: Boolean(isTest),
    })
    .select('*, members(*)')
    .single();
  if (cErr) {
    dbLastHealthy = false;
    throw cErr;
  }
  dbLastHealthy = true;
  return { record: credRow, plainCode };
}

export async function rotateCredentialCode(credId) {
  const existing = await findCredentialById(credId);
  if (!existing || existing.isEnvSuperAdmin) return null;
  const { plainCode, codeHash } = await generateUniqueCredentialPair(
    existing.account_type,
    existing.batch_room
  );
  const updated = await updateCredentialById(credId, {
    code_hash: codeHash,
    status: 'unused',
    session_id: null,
  });
  return updated ? { record: updated, plainCode } : null;
}

export async function getOrCreateGame(roomName = 'ROOM-01', isTest = false) {
  if (!supabase) {
    let game = mem.games.find(
      (g) => g.room_name === roomName && Boolean(g.is_test) === Boolean(isTest)
    );
    if (!game) {
      game = {
        id: crypto.randomUUID(),
        room_name: roomName,
        event_name: isTest
          ? 'CODE MAFIA // PRACTICE TEST'
          : 'CODE MAFIA // SEASON 01',
        status: 'waiting',
        current_round: 1,
        current_phase: 'LOBBY',
        timer_remaining: 180,
        is_test: Boolean(isTest),
        started_at: null,
        ended_at: null,
        created_at: new Date().toISOString(),
      };
      mem.games.push(game);
    }
    return game;
  }

  const lookupRoom = isTest ? `${roomName}-TEST` : roomName;
  const { data: existing, error: selErr } = await supabase
    .from('games')
    .select('*')
    .eq('room_name', lookupRoom)
    .maybeSingle();
  if (selErr) {
    dbLastHealthy = false;
    throw selErr;
  }
  if (existing) {
    dbLastHealthy = true;
    return existing;
  }

  const { data: inserted, error: insErr } = await supabase
    .from('games')
    .insert({
      room_name: lookupRoom,
      event_name: isTest
        ? 'CODE IMPOSTER // PRACTICE TEST'
        : 'CODE IMPOSTER // SEASON 01',
      is_test: Boolean(isTest),
    })
    .select()
    .single();
  if (insErr) {
    dbLastHealthy = false;
    throw insErr;
  }
  dbLastHealthy = true;
  return inserted;
}

export async function updateGameState(roomName, patch, isTest = false) {
  if (!supabase) {
    const idx = mem.games.findIndex(
      (g) => g.room_name === roomName && Boolean(g.is_test) === Boolean(isTest)
    );
    if (idx !== -1) mem.games[idx] = { ...mem.games[idx], ...patch };
    return;
  }
  const lookupRoom = isTest ? `${roomName}-TEST` : roomName;
  const { error } = await supabase
    .from('games')
    .update(patch)
    .eq('room_name', lookupRoom);
  dbLastHealthy = !error;
}

export async function saveGameSnapshot({
  gameId,
  round,
  phase,
  state,
  isTest = false,
}) {
  if (!supabase) {
    const row = {
      id: crypto.randomUUID(),
      game_id: gameId || mem.games[0]?.id || null,
      round,
      phase,
      state,
      is_test: Boolean(isTest),
      saved_at: new Date().toISOString(),
    };
    mem.game_snapshots.unshift(row);
    mem.game_snapshots = mem.game_snapshots.slice(0, 40);
    return row;
  }

  const { data, error } = await supabase
    .from('game_snapshots')
    .insert({
      game_id: gameId || null,
      round,
      phase,
      state,
      is_test: Boolean(isTest),
    })
    .select()
    .single();
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data;
}

export async function getLatestGameSnapshot(isTest = false) {
  if (!supabase) {
    return (
      mem.game_snapshots.find((s) => Boolean(s.is_test) === Boolean(isTest)) ||
      null
    );
  }
  const { data, error } = await supabase
    .from('game_snapshots')
    .select('*')
    .eq('is_test', Boolean(isTest))
    .order('saved_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data;
}

export async function insertWarning({
  playerId,
  playerName,
  room,
  type,
  isTest = false,
}) {
  if (!supabase) {
    const row = {
      id: crypto.randomUUID(),
      player: playerId,
      player_name: playerName,
      room,
      type,
      is_test: Boolean(isTest),
      time: new Date().toISOString(),
    };
    mem.warnings.unshift(row);
    return row;
  }
  const { data, error } = await supabase
    .from('warnings')
    .insert({
      player: playerId,
      player_name: playerName,
      room,
      type,
      is_test: Boolean(isTest),
    })
    .select()
    .single();
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data;
}

export async function getWarningCountsByPlayerId(isTest = false) {
  if (!supabase) {
    const map = {};
    for (const w of mem.warnings) {
      if (Boolean(w.is_test) !== Boolean(isTest)) continue;
      if (w.player) map[w.player] = (map[w.player] || 0) + 1;
    }
    return map;
  }
  const { data, error } = await supabase
    .from('warnings')
    .select('player')
    .eq('is_test', Boolean(isTest));
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  const map = {};
  for (const row of data || []) {
    if (row.player) map[row.player] = (map[row.player] || 0) + 1;
  }
  dbLastHealthy = true;
  return map;
}

export async function insertBroadcast({
  message,
  target,
  duration = 8,
  sentBy = 'HOST',
  isTest = false,
}) {
  const safeDur = Math.max(5, Math.min(10, Number(duration) || 8));
  if (!supabase) {
    const row = {
      id: crypto.randomUUID(),
      message,
      target: target || 'all',
      duration: safeDur,
      sent_by: sentBy,
      is_test: Boolean(isTest),
      sent_at: new Date().toISOString(),
    };
    mem.broadcasts.unshift(row);
    mem.broadcasts = mem.broadcasts.slice(0, 60);
    return row;
  }
  const { data, error } = await supabase
    .from('broadcasts')
    .insert({
      message,
      target: target || 'all',
      duration: safeDur,
      sent_by: sentBy,
      is_test: Boolean(isTest),
    })
    .select()
    .single();
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data;
}

export async function listBroadcasts({ limit = 30, isTest = false } = {}) {
  if (!supabase) {
    return mem.broadcasts
      .filter((b) => Boolean(b.is_test) === Boolean(isTest))
      .slice(0, limit);
  }
  const { data, error } = await supabase
    .from('broadcasts')
    .select('*')
    .eq('is_test', Boolean(isTest))
    .order('sent_at', { ascending: false })
    .limit(limit);
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data || [];
}

export async function insertHelpRequest({
  playerId,
  playerName,
  room,
  category,
  message,
  isTest = false,
}) {
  if (!supabase) {
    const row = {
      id: crypto.randomUUID(),
      player_id: playerId,
      player_name: playerName,
      room,
      category,
      message,
      status: 'open',
      resolved_by: null,
      admin_reply: null,
      is_test: Boolean(isTest),
      created_at: new Date().toISOString(),
      resolved_at: null,
    };
    mem.help_requests.unshift(row);
    return row;
  }
  const { data, error } = await supabase
    .from('help_requests')
    .insert({
      player_id: playerId,
      player_name: playerName,
      room,
      category,
      message,
      status: 'open',
      is_test: Boolean(isTest),
    })
    .select()
    .single();
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data;
}

export async function listHelpRequests({ limit = 50, isTest = false } = {}) {
  if (!supabase) {
    return mem.help_requests
      .filter((h) => Boolean(h.is_test) === Boolean(isTest))
      .slice(0, limit);
  }
  const { data, error } = await supabase
    .from('help_requests')
    .select('*')
    .eq('is_test', Boolean(isTest))
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data || [];
}

export async function resolveHelpRequest({ id, resolvedBy, adminReply = null }) {
  const nowIso = new Date().toISOString();
  if (!supabase) {
    const idx = mem.help_requests.findIndex((h) => h.id === id);
    if (idx === -1) return null;
    mem.help_requests[idx] = {
      ...mem.help_requests[idx],
      status: 'resolved',
      resolved_by: resolvedBy,
      admin_reply: adminReply || null,
      resolved_at: nowIso,
    };
    return mem.help_requests[idx];
  }
  const { data, error } = await supabase
    .from('help_requests')
    .update({
      status: 'resolved',
      resolved_by: resolvedBy,
      admin_reply: adminReply || null,
      resolved_at: nowIso,
    })
    .eq('id', id)
    .select()
    .maybeSingle();
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data;
}

export async function insertAdminLog({
  admin = 'SYSTEM',
  action,
  target = null,
  details = null,
  isTest = false,
}) {
  if (!supabase) {
    const row = {
      id: crypto.randomUUID(),
      admin,
      action,
      target: target || null,
      details: details || null,
      is_test: Boolean(isTest),
      time: new Date().toISOString(),
    };
    mem.admin_log.unshift(row);
    mem.admin_log = mem.admin_log.slice(0, 200);
    return row;
  }
  const { data, error } = await supabase
    .from('admin_log')
    .insert({
      admin,
      action,
      target: target || null,
      details: details || null,
      is_test: Boolean(isTest),
    })
    .select()
    .single();
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data;
}

export async function listAdminLogs({ limit = 100, isTest = false } = {}) {
  if (!supabase) {
    return mem.admin_log
      .filter((l) => Boolean(l.is_test) === Boolean(isTest))
      .slice(0, limit);
  }
  const { data, error } = await supabase
    .from('admin_log')
    .select('*')
    .eq('is_test', Boolean(isTest))
    .order('time', { ascending: false })
    .limit(limit);
  if (error) {
    dbLastHealthy = false;
    throw error;
  }
  dbLastHealthy = true;
  return data || [];
}

export async function wipeTestModeData() {
  if (!supabase) {
    const testCredMemberIds = new Set(
      mem.credentials.filter((c) => c.is_test).map((c) => c.member_id)
    );
    mem.credentials = mem.credentials.filter((c) => !c.is_test);
    mem.members = mem.members.filter((m) => !testCredMemberIds.has(m.id));
    mem.games = mem.games.filter((g) => !g.is_test);
    mem.broadcasts = mem.broadcasts.filter((b) => !b.is_test);
    mem.game_snapshots = mem.game_snapshots.filter((s) => !s.is_test);
    mem.help_requests = mem.help_requests.filter((h) => !h.is_test);
    mem.warnings = mem.warnings.filter((w) => !w.is_test);
    mem.admin_log = mem.admin_log.filter((l) => !l.is_test);
    return;
  }

  await supabase.from('help_requests').delete().eq('is_test', true);
  await supabase.from('warnings').delete().eq('is_test', true);
  await supabase.from('broadcasts').delete().eq('is_test', true);
  await supabase.from('game_snapshots').delete().eq('is_test', true);
  await supabase.from('admin_log').delete().eq('is_test', true);
  await supabase.from('credentials').delete().eq('is_test', true);
  await supabase.from('games').delete().eq('is_test', true);
  dbLastHealthy = true;
}
