import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { Server as SocketIOServer } from 'socket.io';
import { WebSocketServer } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

import {
  findCredentialByCode,
  findCredentialById,
  getActiveMonitoringSessionById,
  getEnvSuperAdminConfig,
  getMonitoringStatusSnapshot,
  insertAdminLog,
  isSupabaseConnected,
  acquireMonitoringSession,
  heartbeatParticipantScreenConsent,
  heartbeatMonitoringSession,
  listActiveMonitoringSessions,
  listCredentials,
  releaseMonitoringSessionByActor,
  setParticipantScreenConsent,
  updateCredentialById,
} from './supabase.js';
import {
  hashAccessId,
  normalizeAccessId,
  signSessionToken,
  timingSafeEquals,
  verifySessionToken,
} from './utils/idCrypto.js';
import { GameEngine, PHASES } from './gameEngine.js';
import { createAdminRouter } from './routes/adminRoutes.js';

dotenv.config();

const PORT = Number(process.env.PORT || 4000);
const RAW_ORIGINS =
  process.env.CLIENT_ORIGIN ||
  'http://localhost:5173,http://127.0.0.1:5173';
const ALLOWED_ORIGINS = Array.from(
  new Set([
    ...RAW_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    ...(process.env.VERCEL_URL ? [`https://${process.env.VERCEL_URL}`] : []),
    ...(process.env.VERCEL_BRANCH_URL
      ? [`https://${process.env.VERCEL_BRANCH_URL}`]
      : []),
    ...(process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? [`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`]
      : []),
  ])
);
const ADMIN_SESSION_TTL_MINUTES = Math.max(
  5,
  Number(process.env.ADMIN_SESSION_TTL_MINUTES || 30)
);
const ADMIN_INACTIVITY_MS = ADMIN_SESSION_TTL_MINUTES * 60 * 1000;

const app = express();
const isAllowedOrigin = (origin, cb) => {
  if (!origin) return cb(null, true);
  if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
  if (
    process.env.ALLOW_VERCEL_PREVIEWS !== 'false' &&
    /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)
  ) {
    return cb(null, true);
  }
  return cb(new Error('CORS_ORIGIN_NOT_ALLOWED'));
};

app.use(
  cors({
    origin: isAllowedOrigin,
    credentials: true,
  })
);
app.use(express.json({ limit: '150kb' }));

const httpServer = http.createServer(app);
const io = new SocketIOServer(httpServer, {
  cors: {
    origin: isAllowedOrigin,
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

const engine = new GameEngine({ io, roomName: 'ROOM-01' });
const SUPABASE_JWT_SECRET = process.env.SUPABASE_JWT_SECRET?.trim();

function base64Url(value) {
  return Buffer.from(value)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function createRealtimeAccessToken(credential) {
  if (!SUPABASE_JWT_SECRET) {
    throw new Error('SUPABASE_JWT_SECRET_NOT_CONFIGURED');
  }
  const issuedAt = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64Url(
    JSON.stringify({
      aud: 'authenticated',
      role: 'authenticated',
      sub: credential.id,
      iat: issuedAt,
      exp: issuedAt + 300,
      app_metadata: { provider: 'custom', providers: ['custom'] },
    })
  );
  const signingInput = `${header}.${payload}`;
  const signature = crypto
    .createHmac('sha256', SUPABASE_JWT_SECRET)
    .update(signingInput)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${signingInput}.${signature}`;
}

// Track HTTP response timings for server health metrics
app.use((req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    engine.recordHttpDelay(Date.now() - started);
  });
  next();
});

// ============================================================================
// Brute-Force Rate Limiting & Per-ID Lockout
// ============================================================================
const loginAttemptsByIp = new Map();
const failedAttemptsByCodeHash = new Map();
const adminLastActivityByCredId = new Map();

function allowIpLoginAttempt(ip) {
  const now = Date.now();
  const entry = loginAttemptsByIp.get(ip) || { count: 0, windowStart: now };
  if (now - entry.windowStart > 60_000) {
    entry.count = 0;
    entry.windowStart = now;
  }
  entry.count += 1;
  loginAttemptsByIp.set(ip, entry);
  return entry.count <= 25;
}

function isIdHashLocked(codeHash) {
  const rec = failedAttemptsByCodeHash.get(codeHash);
  if (!rec) return false;
  if (rec.lockedUntil && Date.now() < rec.lockedUntil) return true;
  if (rec.lockedUntil && Date.now() >= rec.lockedUntil) {
    failedAttemptsByCodeHash.delete(codeHash);
  }
  return false;
}

async function recordFailedLoginForHash(codeHash, reason) {
  const now = Date.now();
  const rec = failedAttemptsByCodeHash.get(codeHash) || {
    count: 0,
    firstAt: now,
    lockedUntil: 0,
  };
  if (now - rec.firstAt > 15 * 60_000) {
    rec.count = 0;
    rec.firstAt = now;
    rec.lockedUntil = 0;
  }
  rec.count += 1;
  if (rec.count >= 5) {
    rec.lockedUntil = now + 5 * 60_000;
    await insertAdminLog({
      admin: 'SECURITY',
      action: 'AUTH_ID_TEMPORARY_LOCKOUT',
      target: codeHash.slice(0, 10),
      details: `Locked ID hash for 5m after 5 failed attempts (${reason})`,
      isTest: engine.isTestMode,
    });
  }
  failedAttemptsByCodeHash.set(codeHash, rec);
}

function clearFailedLoginForHash(codeHash) {
  failedAttemptsByCodeHash.delete(codeHash);
}

function invalidateSessionCache(credId) {
  adminLastActivityByCredId.delete(credId);
}

// ============================================================================
// Signed Session Authentication & Inactivity Expiry Verification
// ============================================================================
async function resolveVerifiedCredential(token) {
  const parsed = verifySessionToken(token);
  if (!parsed) return { error: 'INVALID_OR_EXPIRED_TOKEN', status: 401 };

  const cred = await findCredentialById(parsed.cid);
  if (!cred || cred.status !== 'active') {
    return { error: 'SESSION_INACTIVE', status: 403 };
  }
  const isColdEnvSuperAdmin =
    parsed.cid === '00000000-0000-4000-8000-000000000099' &&
    cred.account_type === 'super_admin' &&
    cred.session_id === null &&
    Boolean(process.env.VERCEL);
  if (!isColdEnvSuperAdmin && cred.session_id !== parsed.sid) {
    return { error: 'SESSION_REVOKED', status: 401 };
  }
  if (cred.expires_at && new Date(cred.expires_at).getTime() <= Date.now()) {
    return { error: 'ACCOUNT_EXPIRED', status: 403 };
  }

  if (cred.account_type === 'admin' || cred.account_type === 'super_admin') {
    const lastActive = adminLastActivityByCredId.get(cred.id);
    if (lastActive && Date.now() - lastActive > ADMIN_INACTIVITY_MS) {
      adminLastActivityByCredId.delete(cred.id);
      await updateCredentialById(cred.id, { status: 'unused', session_id: null });
      return { error: 'ADMIN_SESSION_EXPIRED_INACTIVITY', status: 401 };
    }
    adminLastActivityByCredId.set(cred.id, Date.now());
  }

  return { cred, parsed };
}

function extractToken(req) {
  const authHeader = req.headers.authorization || '';
  const bearer = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  return bearer || req.headers['x-session-token'] || null;
}

async function requireAdmin(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) return res.status(401).json({ error: 'ADMIN_AUTH_REQUIRED' });
    const resolved = await resolveVerifiedCredential(token);
    if (resolved.error) {
      return res.status(resolved.status).json({ error: resolved.error });
    }
    const { cred } = resolved;
    if (cred.account_type !== 'admin' && cred.account_type !== 'super_admin') {
      return res.status(403).json({ error: 'FORBIDDEN_PARTICIPANT_ACCESS' });
    }
    req.adminCred = cred;
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function requireSuperAdmin(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) return res.status(401).json({ error: 'SUPER_ADMIN_AUTH_REQUIRED' });
    const resolved = await resolveVerifiedCredential(token);
    if (resolved.error) {
      return res.status(resolved.status).json({ error: resolved.error });
    }
    const { cred } = resolved;
    if (cred.account_type !== 'super_admin') {
      return res.status(403).json({ error: 'FORBIDDEN_SUPER_ADMIN_ONLY' });
    }
    req.adminCred = cred;
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// ============================================================================
// Yjs WebSocket Server (/yjs/:room) — Strictly Participant-Only
// ============================================================================
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
const awareness = new awarenessProtocol.Awareness(engine.yDoc);
const yjsClients = new Set();

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;

function broadcastYjsUpdate(update, origin) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  syncProtocol.writeUpdate(encoder, update);
  const message = encoding.toUint8Array(encoder);
  for (const conn of yjsClients) {
    if (conn !== origin && conn.readyState === 1) {
      conn.send(message);
    }
  }
}

engine.yDoc.on('update', broadcastYjsUpdate);

awareness.on('update', ({ added, updated, removed }, origin) => {
  const changed = added.concat(updated, removed);
  for (const clientId of changed) {
    const st = awareness.getStates().get(clientId);
    if (st) {
      const safeUser =
        st.user && typeof st.user === 'object'
          ? {
              name: 'Anonymous',
              color:
                typeof st.user.color === 'string' ? st.user.color : '#38BDF8',
              line: Number(st.user.line) || 1,
            }
          : { name: 'Anonymous', color: '#38BDF8', line: 1 };
      for (const key of Object.keys(st)) {
        if (key !== 'user') delete st[key];
      }
      st.user = safeUser;
    }
  }
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
  encoding.writeVarUint8Array(
    encoder,
    awarenessProtocol.encodeAwarenessUpdate(awareness, changed)
  );
  const buf = encoding.toUint8Array(encoder);
  for (const conn of yjsClients) {
    if (conn !== origin && conn.readyState === 1) {
      conn.send(buf);
    }
  }
});

wss.on('connection', async (conn, req) => {
  const url = new URL(req.url || '/yjs', `http://${req.headers.host}`);
  const sessionToken = url.searchParams.get('sessionToken') || '';
  const resolved = await resolveVerifiedCredential(sessionToken).catch(() => ({
    error: 'UNAUTHORIZED',
  }));
  const cred = resolved.cred;
  if (!cred || cred.account_type !== 'participant') {
    conn.close(4001, 'UNAUTHORIZED_YJS');
    return;
  }

  const playerId = cred.id;
  const connAwarenessIds = new Set();
  yjsClients.add(conn);
  if (!engine.yjsSocketsByUser.has(playerId)) {
    engine.yjsSocketsByUser.set(playerId, new Set());
  }
  engine.yjsSocketsByUser.get(playerId).add(conn);

  let yjsRateCount = 0;
  let yjsRateWindowStart = Date.now();

  const syncEncoder = encoding.createEncoder();
  encoding.writeVarUint(syncEncoder, MESSAGE_SYNC);
  syncProtocol.writeSyncStep1(syncEncoder, engine.yDoc);
  conn.send(encoding.toUint8Array(syncEncoder));

  const states = awareness.getStates();
  if (states.size > 0) {
    const awEncoder = encoding.createEncoder();
    encoding.writeVarUint(awEncoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      awEncoder,
      awarenessProtocol.encodeAwarenessUpdate(awareness, Array.from(states.keys()))
    );
    conn.send(encoding.toUint8Array(awEncoder));
  }

  const emitForceResync = (reason) => {
    const sockId = engine.playerSockets.get(playerId);
    if (sockId) {
      io.to(sockId).emit('yjs:force_resync', {
        reason,
        code: engine.yText.toString(),
      });
    }
  };

  conn.on('message', (raw) => {
    const now = Date.now();
    if (now - yjsRateWindowStart >= 1000) {
      yjsRateWindowStart = now;
      yjsRateCount = 0;
    }
    if (++yjsRateCount > 20) return;
    try {
      const data = new Uint8Array(raw);
      const decoder = decoding.createDecoder(data);
      const messageType = decoding.readVarUint(decoder);

      if (messageType === MESSAGE_SYNC) {
        const subType = decoding.peekVarUint(decoder);
        if (subType === 1 || subType === 2) {
          if (!engine.canEditDeveloperYjs(playerId)) {
            emitForceResync('EDIT_LOCKED_IN_PHASE');
            return;
          }
          const st = Array.from(connAwarenessIds)
            .map((cid) => awareness.getStates().get(cid))
            .find((s) => s?.user?.line);
          const editedLine = Number(st?.user?.line) || 1;
          engine.recordLineEdit(playerId, editedLine);
        }

        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        syncProtocol.readSyncMessage(decoder, encoder, engine.yDoc, conn);
        if (encoding.length(encoder) > 1) {
          conn.send(encoding.toUint8Array(encoder));
        }
      } else if (messageType === MESSAGE_AWARENESS) {
        const update = decoding.readVarUint8Array(decoder);
        const awDec = decoding.createDecoder(update);
        const len = decoding.readVarUint(awDec);
        for (let i = 0; i < len; i++) {
          const clientId = decoding.readVarUint(awDec);
          decoding.readVarUint(awDec);
          const stateStr = decoding.readVarString(awDec);
          if (stateStr !== 'null') {
            connAwarenessIds.add(clientId);
          } else {
            connAwarenessIds.delete(clientId);
          }
        }
        awarenessProtocol.applyAwarenessUpdate(awareness, update, conn);
      }
    } catch {
      // Ignore malformed Yjs frame
    }
  });

  conn.on('close', () => {
    yjsClients.delete(conn);
    const set = engine.yjsSocketsByUser.get(playerId);
    if (set) {
      set.delete(conn);
      if (set.size === 0) engine.yjsSocketsByUser.delete(playerId);
    }
    if (connAwarenessIds.size > 0) {
      awarenessProtocol.removeAwarenessStates(
        awareness,
        Array.from(connAwarenessIds),
        null
      );
    }
  });
});

httpServer.on('upgrade', (req, socket, head) => {
  if (req.url && req.url.startsWith('/yjs')) {
    const origin = req.headers.origin;
    if (origin && !ALLOWED_ORIGINS.includes(origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  }
});

// ============================================================================
// REST Endpoints: Health, Single Login, & Admin Router
// ============================================================================
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    supabase: isSupabaseConnected(),
    room: engine.roomName,
    phase: engine.phase,
    round: engine.round,
  });
});

app.post('/api/login', async (req, res) => {
  try {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (!allowIpLoginAttempt(clientIp)) {
      return res.status(429).json({ error: 'TOO_MANY_LOGIN_ATTEMPTS_RETRY_LATER' });
    }

    const body = req.body || {};
    const clientToken = body.sessionToken || body.session_token || null;

    // 1. Resume existing signed session if client already holds a valid token
    if (!body.accessId && !body.login_code && clientToken) {
      const resolved = await resolveVerifiedCredential(clientToken);
      if (resolved.error) {
        return res.status(resolved.status).json({ error: resolved.error });
      }
      const { cred } = resolved;
      if (cred.account_type === 'participant') {
        engine.upsertPlayerRecord(cred);
        engine.assignRoleToNewPlayer(cred.id);
      }
      return res.json({
        accountType: cred.account_type,
        sessionToken: clientToken,
        user: {
          playerId: cred.id,
          name:
            cred.members?.name ||
            (cred.account_type === 'super_admin' ? 'Super Admin' : 'User'),
          college: cred.members?.college || 'Ergons',
          batchRoom: cred.batch_room || '01',
        },
      });
    }

    const rawId = String(body.accessId || body.login_code || '');
    const normalized = normalizeAccessId(rawId);
    if (!normalized) {
      return res.status(400).json({ error: 'ACCESS_ID_REQUIRED' });
    }

    const codeHash = hashAccessId(normalized);
    if (isIdHashLocked(codeHash)) {
      return res.status(429).json({
        error: 'ID TEMPORARILY LOCKED FOR 5 MINUTES DUE TO REPEATED FAILED ATTEMPTS',
      });
    }

    const cred = await findCredentialByCode(normalized);
    if (!cred || cred.status === 'deleted') {
      await recordFailedLoginForHash(codeHash, 'invalid_id');
      return res.status(404).json({ error: 'INVALID ACCESS ID' });
    }
    if (cred.status === 'blocked') {
      await recordFailedLoginForHash(codeHash, 'blocked_id');
      return res.status(403).json({ error: 'ACCESS DENIED — ID BLOCKED BY HOST' });
    }
    if (cred.expires_at && new Date(cred.expires_at).getTime() <= Date.now()) {
      return res.status(403).json({ error: 'ACCESS DENIED — ID EXPIRED' });
    }
    if (
      cred.account_type === 'participant' &&
      engine.eventValidFrom &&
      Date.now() < new Date(engine.eventValidFrom).getTime()
    ) {
      return res.status(403).json({
        error: `EVENT NOT STARTED YET — IDs OPEN AT ${new Date(engine.eventValidFrom).toLocaleString()}`,
      });
    }

    // Super Admin requires second-factor secret from environment variable
    if (cred.account_type === 'super_admin') {
      const envSA = getEnvSuperAdminConfig();
      const suppliedSecret = String(body.secret || '').trim();
      const canReuseToken =
        clientToken &&
        cred.status === 'active' &&
        verifySessionToken(clientToken)?.sid === cred.session_id;

      if (!canReuseToken) {
        if (!suppliedSecret) {
          return res.status(401).json({
            error: 'SECOND_FACTOR_REQUIRED',
            requiresSecondFactor: true,
          });
        }
        if (!envSA.secret || !timingSafeEquals(suppliedSecret, envSA.secret)) {
          await recordFailedLoginForHash(codeHash, 'bad_super_admin_secret');
          return res.status(401).json({
            error: 'INVALID AUTHORIZATION SECRET',
            requiresSecondFactor: true,
          });
        }
      }

      clearFailedLoginForHash(codeHash);
      const sessionId =
        canReuseToken && cred.session_id ? cred.session_id : crypto.randomUUID();
      const sessionToken =
        canReuseToken
          ? clientToken
          : signSessionToken({
              sessionId,
              credId: cred.id,
              accountType: 'super_admin',
              ttlMinutes: ADMIN_SESSION_TTL_MINUTES,
            });

      await updateCredentialById(cred.id, {
        status: 'active',
        session_id: sessionId,
        last_login: new Date().toISOString(),
      });
      adminLastActivityByCredId.set(cred.id, Date.now());

      await insertAdminLog({
        admin: 'Super Admin',
        action: 'SUPER_ADMIN_LOGIN',
        target: 'Admin Console',
        details: 'Authenticated with ID + second-factor secret',
        isTest: engine.isTestMode,
      });

      return res.json({
        accountType: 'super_admin',
        sessionToken,
        user: {
          playerId: cred.id,
          name: 'Super Admin',
          college: 'Ergons HQ',
          batchRoom: cred.batch_room || '01',
        },
      });
    }

    // Regular Admin Account
    if (cred.account_type === 'admin') {
      clearFailedLoginForHash(codeHash);
      const canReuseToken =
        clientToken &&
        cred.status === 'active' &&
        verifySessionToken(clientToken)?.sid === cred.session_id;
      const sessionId =
        canReuseToken && cred.session_id ? cred.session_id : crypto.randomUUID();
      const sessionToken = canReuseToken
        ? clientToken
        : signSessionToken({
            sessionId,
            credId: cred.id,
            accountType: 'admin',
            ttlMinutes: ADMIN_SESSION_TTL_MINUTES,
          });

      const updated = await updateCredentialById(cred.id, {
        status: 'active',
        session_id: sessionId,
        last_login: new Date().toISOString(),
      });
      adminLastActivityByCredId.set(cred.id, Date.now());

      const adminName = updated?.members?.name || 'Host Admin';
      await insertAdminLog({
        admin: adminName,
        action: 'ADMIN_LOGIN',
        target: 'Admin Console',
        details: `Host authenticated (Batch ${cred.batch_room || '01'})`,
        isTest: engine.isTestMode,
      });

      return res.json({
        accountType: 'admin',
        sessionToken,
        user: {
          playerId: cred.id,
          name: adminName,
          college: updated?.members?.college || 'Ergons Host',
          batchRoom: cred.batch_room || '01',
        },
      });
    }

    // Participant Account (1 ID = 1 Device enforcement)
    if (cred.status === 'active' && cred.session_id) {
      const parsedToken = clientToken ? verifySessionToken(clientToken) : null;
      if (
        !parsedToken ||
        parsedToken.sid !== cred.session_id ||
        parsedToken.cid !== cred.id
      ) {
        return res.status(409).json({
          error: 'SESSION LOCKED — ID ALREADY ACTIVE ON ANOTHER DEVICE',
        });
      }
    }

    clearFailedLoginForHash(codeHash);
    const reusing =
      cred.status === 'active' &&
      cred.session_id &&
      clientToken &&
      verifySessionToken(clientToken)?.sid === cred.session_id;
    const sessionId = reusing ? cred.session_id : crypto.randomUUID();
    const sessionToken = reusing
      ? clientToken
      : signSessionToken({
          sessionId,
          credId: cred.id,
          accountType: 'participant',
          ttlMinutes: 12 * 60,
        });

    const updated = await updateCredentialById(cred.id, {
      status: 'active',
      session_id: sessionId,
      last_login: new Date().toISOString(),
    });

    engine.upsertPlayerRecord(updated);
    if (!engine.players.get(updated.id)?.roleAssigned) {
      engine.assignRoleToNewPlayer(updated.id);
    }

    return res.json({
      accountType: 'participant',
      sessionToken,
      user: {
        playerId: updated.id,
        name: updated?.members?.name || 'Participant',
        college: updated?.members?.college || 'Ergons',
        batchRoom: updated.batch_room || '01',
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const monitoringRouter = express.Router();

function buildIceServersConfig() {
  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
  const turnUrls = (process.env.TURN_URLS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const turnUsername = (process.env.TURN_USERNAME || '').trim();
  const turnCredential = (process.env.TURN_CREDENTIAL || '').trim();
  if (turnUrls.length > 0 && turnUsername && turnCredential) {
    iceServers.push({
      urls: turnUrls,
      username: turnUsername,
      credential: turnCredential,
    });
  }
  return {
    iceServers,
    turnConfigured: turnUrls.length > 0 && Boolean(turnUsername && turnCredential),
  };
}

function emitToAllAdmins(event, payload) {
  for (const sockId of engine.adminSockets) {
    io.to(sockId).emit(event, payload);
  }
}

function emitToAdminUser(adminId, event, payload) {
  const sockIds = engine.adminSocketsByUser.get(adminId);
  if (!sockIds) return;
  for (const sockId of sockIds) {
    io.to(sockId).emit(event, payload);
  }
}

function emitToParticipantUser(participantId, event, payload) {
  const sockId = engine.playerSockets.get(participantId);
  if (sockId) {
    io.to(sockId).emit(event, payload);
  }
}

async function broadcastMonitoringStatus(notification = null) {
  try {
    const snapshot = await getMonitoringStatusSnapshot();
    const { turnConfigured } = buildIceServersConfig();
    emitToAllAdmins('monitoring:status_changed', {
      ...snapshot,
      supabaseConnected: isSupabaseConnected(),
      realtimeSignalingAvailable: Boolean(isSupabaseConnected() && SUPABASE_JWT_SECRET),
      turnConfigured,
      notification,
    });
    void engine.broadcastAdminState();
  } catch {
    // Non-fatal
  }
}

async function getMonitoringParticipant(req, res) {
  const token = extractToken(req);
  if (!token) {
    res.status(401).json({ error: 'SESSION_AUTH_REQUIRED' });
    return null;
  }
  const resolved = await resolveVerifiedCredential(token).catch(() => null);
  if (!resolved?.cred) {
    res
      .status(resolved?.status || 401)
      .json({ error: resolved?.error || 'INVALID_SESSION' });
    return null;
  }
  if (resolved.cred.account_type !== 'participant') {
    res.status(403).json({ error: 'PARTICIPANT_ONLY' });
    return null;
  }
  return resolved.cred;
}

monitoringRouter.post('/consent', async (req, res) => {
  const participant = await getMonitoringParticipant(req, res);
  if (!participant) return;
  const granted = req.body?.granted;
  if (typeof granted !== 'boolean') {
    return res.status(400).json({ error: 'GRANTED_BOOLEAN_REQUIRED' });
  }
  try {
    const result = await setParticipantScreenConsent({
      participantId: participant.id,
      granted,
    });
    if (!result?.ok) {
      return res.status(409).json({ error: result?.error || 'CONSENT_UPDATE_FAILED' });
    }
    return res.json(result);
  } catch (err) {
    return res.status(503).json({
      error: err.message === 'MONITORING_REQUIRES_SUPABASE_CONFIGURATION'
        ? err.message
        : 'MONITORING_STORAGE_UNAVAILABLE',
    });
  }
});

monitoringRouter.post('/consent/heartbeat', async (req, res) => {
  const participant = await getMonitoringParticipant(req, res);
  if (!participant) return;
  try {
    const result = await heartbeatParticipantScreenConsent(participant.id);
    if (!result?.ok) {
      return res.status(409).json({ error: result?.error || 'CONSENT_NOT_ACTIVE' });
    }
    return res.json(result);
  } catch (err) {
    return res.status(503).json({
      error: err.message === 'MONITORING_REQUIRES_SUPABASE_CONFIGURATION'
        ? err.message
        : 'MONITORING_STORAGE_UNAVAILABLE',
    });
  }
});

monitoringRouter.get('/realtime-token', async (req, res) => {
  const token = extractToken(req);
  if (!token) return res.status(401).json({ error: 'SESSION_AUTH_REQUIRED' });
  const resolved = await resolveVerifiedCredential(token).catch(() => null);
  if (!resolved?.cred) {
    return res
      .status(resolved?.status || 401)
      .json({ error: resolved?.error || 'INVALID_SESSION' });
  }
  if (!isSupabaseConnected() || !SUPABASE_JWT_SECRET) {
    return res.status(503).json({ error: 'MONITORING_REALTIME_NOT_CONFIGURED' });
  }
  try {
    return res.json({
      accessToken: createRealtimeAccessToken(resolved.cred),
      expiresIn: 300,
    });
  } catch {
    return res.status(503).json({ error: 'MONITORING_REALTIME_NOT_CONFIGURED' });
  }
});

monitoringRouter.get('/ice-servers', async (req, res) => {
  const token = extractToken(req);
  if (!token) return res.status(401).json({ error: 'SESSION_AUTH_REQUIRED' });
  const resolved = await resolveVerifiedCredential(token).catch(() => null);
  if (!resolved?.cred) {
    return res
      .status(resolved?.status || 401)
      .json({ error: resolved?.error || 'INVALID_SESSION' });
  }
  return res.json(buildIceServersConfig());
});

monitoringRouter.get('/status', requireAdmin, async (req, res) => {
  try {
    const snapshot = await getMonitoringStatusSnapshot();
    const { turnConfigured } = buildIceServersConfig();
    const visibleSessions =
      req.adminCred.account_type === 'super_admin'
        ? snapshot.sessions
        : snapshot.sessions;
    res.json({
      ...snapshot,
      sessions: visibleSessions,
      supabaseConnected: isSupabaseConnected(),
      realtimeSignalingAvailable: Boolean(isSupabaseConnected() && SUPABASE_JWT_SECRET),
      turnConfigured,
    });
  } catch (err) {
    res.status(503).json({
      error: err.message === 'MONITORING_REQUIRES_SUPABASE_CONFIGURATION'
        ? err.message
        : 'MONITORING_STORAGE_UNAVAILABLE',
    });
  }
});

monitoringRouter.get('/sessions', requireAdmin, async (req, res) => {
  try {
    const sessions = await listActiveMonitoringSessions();
    const visibleSessions =
      req.adminCred.account_type === 'super_admin'
        ? sessions
        : sessions.filter((session) => session.admin_id === req.adminCred.id);
    res.json({ sessions: visibleSessions });
  } catch (err) {
    res.status(503).json({
      error: err.message === 'MONITORING_REQUIRES_SUPABASE_CONFIGURATION'
        ? err.message
        : 'MONITORING_STORAGE_UNAVAILABLE',
    });
  }
});

async function acquireMonitoring(req, res, replaceExisting) {
  const participantId = String(req.body?.participantId || '').trim();
  if (!participantId) {
    return res.status(400).json({ error: 'PARTICIPANT_ID_REQUIRED' });
  }
  try {
    const participant = await findCredentialById(participantId);
    if (
      !participant ||
      participant.account_type !== 'participant' ||
      participant.status !== 'active'
    ) {
      return res.status(404).json({ error: 'PARTICIPANT_NOT_ACTIVE' });
    }
    if (
      req.adminCred.account_type !== 'super_admin' &&
      participant.batch_room !== req.adminCred.batch_room
    ) {
      return res.status(403).json({ error: 'PARTICIPANT_OUTSIDE_ADMIN_ROOM' });
    }

    const participantPlayer = engine.players.get(participantId);
    const participantName = participantPlayer?.name || 'Participant';

    // Capture previous session if switching so we can notify the old participant after atomic switch succeeds
    const existingSessions = await listActiveMonitoringSessions().catch(() => []);
    const previousAdminSession = replaceExisting
      ? existingSessions.find((s) => s.admin_id === req.adminCred.id)
      : null;

    const result = await acquireMonitoringSession({
      adminId: req.adminCred.id,
      participantId,
      replaceExisting,
      adminName: req.adminCred.name || 'Admin',
    });
    if (!result?.ok) {
      let message = result?.error || 'MONITORING_LOCK_FAILED';
      if (result?.error === 'PARTICIPANT_ALREADY_VIEWED') {
        message = `${participantName} is already being monitored by ${result.assigned_admin_name || 'another Admin'}.`;
      } else if (result?.error === 'MONITORING_CAPACITY_FULL') {
        message = 'Maximum 3 simultaneous monitoring sessions reached (3/3).';
      } else if (result?.error === 'PARTICIPANT_NOT_CONSENTED') {
        message = `${participantName} has not started screen sharing.`;
      } else if (result?.error === 'ADMIN_ALREADY_VIEWING') {
        message = 'You already have an active monitoring session. Use switch instead.';
      }
      return res.status(409).json({
        error: result?.error || 'MONITORING_LOCK_FAILED',
        message,
        assignedAdminId: result?.assigned_admin_id || null,
        assignedAdminName: result?.assigned_admin_name || null,
      });
    }

    if (
      previousAdminSession &&
      previousAdminSession.participant_id !== participantId
    ) {
      const oldPlayer = engine.players.get(previousAdminSession.participant_id);
      emitToParticipantUser(
        previousAdminSession.participant_id,
        'monitoring:session_ended',
        {
          sessionId: previousAdminSession.id,
          reason: 'admin_switched',
        }
      );
      await broadcastMonitoringStatus({
        tone: 'info',
        message: `${oldPlayer?.name || 'Participant'} is now available.`,
      });
    }

    emitToParticipantUser(participantId, 'monitoring:session_started', {
      sessionId: result.session.id,
      adminId: req.adminCred.id,
      adminName: req.adminCred.name || 'Admin',
      leaseToken: result.session.lease_token,
    });

    await broadcastMonitoringStatus({
      tone: 'success',
      message: 'Monitoring started successfully.',
    });

    res.json(result);
  } catch (err) {
    res.status(503).json({
      error: err.message === 'MONITORING_REQUIRES_SUPABASE_CONFIGURATION'
        ? err.message
        : 'MONITORING_STORAGE_UNAVAILABLE',
    });
  }
}

monitoringRouter.post('/sessions', requireAdmin, (req, res) =>
  acquireMonitoring(req, res, false)
);
monitoringRouter.post('/sessions/switch', requireAdmin, (req, res) =>
  acquireMonitoring(req, res, true)
);

monitoringRouter.post('/sessions/:sessionId/heartbeat', requireAdmin, async (req, res) => {
  try {
    const connectionStatus = req.body?.connectionStatus
      ? String(req.body.connectionStatus)
      : null;
    const result = await heartbeatMonitoringSession({
      sessionId: req.params.sessionId,
      adminId: req.adminCred.id,
      leaseToken: String(req.body?.leaseToken || ''),
      connectionStatus,
    });
    if (!result?.ok) {
      return res.status(409).json({ error: result?.error || 'MONITORING_LEASE_EXPIRED' });
    }
    if (connectionStatus) {
      void broadcastMonitoringStatus(null);
    }
    res.json(result);
  } catch (err) {
    res.status(503).json({
      error: err.message === 'MONITORING_REQUIRES_SUPABASE_CONFIGURATION'
        ? err.message
        : 'MONITORING_STORAGE_UNAVAILABLE',
    });
  }
});

monitoringRouter.delete('/sessions/mine', async (req, res) => {
  const token = extractToken(req);
  if (!token) return res.status(401).json({ error: 'SESSION_AUTH_REQUIRED' });
  const resolved = await resolveVerifiedCredential(token).catch(() => null);
  if (!resolved?.cred) {
    return res
      .status(resolved?.status || 401)
      .json({ error: resolved?.error || 'INVALID_SESSION' });
  }
  try {
    const sessions = await listActiveMonitoringSessions().catch(() => []);
    const mine = sessions.filter(
      (s) => s.admin_id === resolved.cred.id || s.participant_id === resolved.cred.id
    );
    for (const s of mine) {
      const released = await releaseMonitoringSessionByActor({
        sessionId: s.id,
        actorId: resolved.cred.id,
      }).catch(() => null);
      if (released?.ok && released.session) {
        emitToParticipantUser(released.session.participant_id, 'monitoring:session_ended', {
          sessionId: released.session.id,
          reason: 'actor_logout',
        });
        emitToAdminUser(released.session.admin_id, 'monitoring:session_ended', {
          sessionId: released.session.id,
          reason: 'actor_logout',
        });
      }
    }
    if (mine.length > 0) {
      await broadcastMonitoringStatus({
        tone: 'info',
        message: 'Monitoring session released on logout.',
      });
    }
    res.json({ ok: true, releasedCount: mine.length });
  } catch {
    res.json({ ok: false });
  }
});

monitoringRouter.delete('/sessions/:sessionId', async (req, res) => {
  const token = extractToken(req);
  if (!token) return res.status(401).json({ error: 'SESSION_AUTH_REQUIRED' });
  const resolved = await resolveVerifiedCredential(token).catch(() => null);
  if (!resolved?.cred) {
    return res
      .status(resolved?.status || 401)
      .json({ error: resolved?.error || 'INVALID_SESSION' });
  }
  try {
    const result = await releaseMonitoringSessionByActor({
      sessionId: req.params.sessionId,
      actorId: resolved.cred.id,
      leaseToken: req.body?.leaseToken ? String(req.body.leaseToken) : null,
    });
    if (!result?.ok) {
      return res.status(403).json({ error: result?.error || 'SESSION_NOT_OWNED' });
    }
    const released = result.session;
    if (released) {
      emitToParticipantUser(released.participant_id, 'monitoring:session_ended', {
        sessionId: released.id,
        reason: 'stopped',
      });
      emitToAdminUser(released.admin_id, 'monitoring:session_ended', {
        sessionId: released.id,
        reason: 'stopped',
      });
      const pName = engine.players.get(released.participant_id)?.name || 'Participant';
      await broadcastMonitoringStatus({
        tone: 'info',
        message: `${pName} is now available.`,
      });
    }
    res.json(result);
  } catch (err) {
    res.status(503).json({
      error: err.message === 'MONITORING_REQUIRES_SUPABASE_CONFIGURATION'
        ? err.message
        : 'MONITORING_STORAGE_UNAVAILABLE',
    });
  }
});

app.use('/api/monitoring', monitoringRouter);

app.get('/api/room/state', async (req, res) => {
  const token = extractToken(req);
  if (!token) return res.status(401).json({ error: 'SESSION_AUTH_REQUIRED' });
  const resolved = await resolveVerifiedCredential(token).catch(() => null);
  if (!resolved?.cred) {
    return res
      .status(resolved?.status || 401)
      .json({ error: resolved?.error || 'INVALID_SESSION' });
  }
  if (resolved.cred.account_type !== 'participant') {
    return res.status(403).json({ error: 'PARTICIPANT_ONLY' });
  }
  engine.upsertPlayerRecord(resolved.cred);
  return res.json(engine.getPublicStateForParticipant(resolved.cred.id));
});

app.use(
  '/api/admin',
  createAdminRouter({
    engine,
    requireAdmin,
    requireSuperAdmin,
    invalidateSessionCache,
  })
);

// ============================================================================
// Socket.IO Real-Time Gameplay, Multi-Admin Coordination & Help Events
// ============================================================================
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.sessionToken;
    if (!token) return next(new Error('AUTH_REQUIRED'));
    const resolved = await resolveVerifiedCredential(token);
    if (resolved.error || !resolved.cred) {
      return next(new Error(resolved.error || 'INVALID_SESSION'));
    }
    socket.data.credId = resolved.cred.id;
    socket.data.accountType = resolved.cred.account_type;
    socket.data.cred = resolved.cred;
    socket.data.displayName =
      resolved.cred.members?.name ||
      (resolved.cred.account_type === 'super_admin' ? 'Super Admin' : 'Admin');
    next();
  } catch (err) {
    next(err);
  }
});

io.on('connection', async (socket) => {
  const { credId, accountType, cred, displayName } = socket.data;

  // Per-socket sliding rate limiter (max 25 events/second)
  let sockEventCount = 0;
  let sockWindowStart = Date.now();
  socket.use((_packet, next) => {
    const now = Date.now();
    if (now - sockWindowStart >= 1000) {
      sockWindowStart = now;
      sockEventCount = 0;
    }
    if (++sockEventCount > 25) {
      return next(new Error('RATE_LIMIT_EXCEEDED'));
    }
    next();
  });

  if (accountType === 'admin' || accountType === 'super_admin') {
    engine.adminSockets.add(socket.id);
    if (!engine.adminSocketsByUser.has(credId)) {
      engine.adminSocketsByUser.set(credId, new Set());
    }
    engine.adminSocketsByUser.get(credId).add(socket.id);
    engine.adminPresence.set(socket.id, {
      adminId: credId,
      name: displayName,
      accountType,
      focusedPlayerId: null,
    });
    socket.emit('admin:state', await engine.getAdminSnapshot());
    void engine.broadcastAdminState();
  } else {
    // Disconnect prior socket for this participant (strict 1 device)
    const oldSockId = engine.playerSockets.get(credId);
    if (oldSockId && oldSockId !== socket.id) {
      const oldSock = io.sockets.sockets.get(oldSockId);
      if (oldSock) oldSock.disconnect(true);
    }
    engine.upsertPlayerRecord(cred);
    const p = engine.players.get(credId);
    if (p) {
      p.online = true;
      p.lastActive = 'Online';
    }
    engine.playerSockets.set(credId, socket.id);
    socket.emit('room:state', engine.getPublicStateForParticipant(credId));
    if (engine.hostMicActive && engine.hostMicSpeakerId) {
      socket.emit('host:mic_started', {
        hostId: engine.hostMicSpeakerId,
        hostName: engine.hostMicHostName || 'Super Admin',
      });
    }
    engine.broadcastFullState();
  }

  const isActiveParticipant = () => {
    if (accountType !== 'participant') return false;
    const p = engine.players.get(credId);
    return Boolean(p && p.credentialStatus === 'active');
  };

  const isVerifiedAdmin = () =>
    accountType === 'admin' || accountType === 'super_admin';

  socket.on('monitoring:share-status', async (payload, cb) => {
    if (!isActiveParticipant()) {
      return cb?.({ ok: false, error: 'UNAUTHORIZED' });
    }
    const player = engine.players.get(credId);
    if (!player) return cb?.({ ok: false, error: 'PARTICIPANT_NOT_FOUND' });

    const active = payload?.active === true;
    player.screenSharing = active;
    player.screenShareState = active ? 'active' : 'stopped';
    player.screenSharingWarning = '';

    if (!active) {
      // Immediately terminate any active monitoring session and notify assigned admin
      const sessions = await listActiveMonitoringSessions().catch(() => []);
      const activeSession = sessions.find((s) => s.participant_id === credId);
      if (activeSession) {
        await releaseMonitoringSessionByActor({
          sessionId: activeSession.id,
          actorId: credId,
        }).catch(() => {});
        emitToAdminUser(activeSession.admin_id, 'monitoring:session_ended', {
          sessionId: activeSession.id,
          reason: 'participant_stopped',
        });
      }
      await setParticipantScreenConsent({ participantId: credId, granted: false }).catch(
        () => {}
      );
      await broadcastMonitoringStatus({
        tone: 'warning',
        message: 'Participant stopped screen sharing.',
      });
    } else {
      await broadcastMonitoringStatus({
        tone: 'info',
        message: `${player.name} is now available.`,
      });
    }

    void engine.broadcastAdminState();
    cb?.({ ok: true });
  });

  socket.on('monitoring:signal', async (payload, cb) => {
    const data = payload && typeof payload === 'object' ? payload : {};
    const sessionId = String(data.sessionId || '').trim();
    const targetId = String(data.targetId || '').trim();
    const type = String(data.type || '').trim();
    if (!sessionId || !targetId || !['offer', 'answer', 'ice-candidate', 'viewer-ready'].includes(type)) {
      return cb?.({ ok: false, error: 'INVALID_SIGNAL_PAYLOAD' });
    }
    const session = await getActiveMonitoringSessionById(sessionId).catch(() => null);
    if (!session) {
      return cb?.({ ok: false, error: 'SESSION_NOT_ACTIVE' });
    }
    const isAdminSender = session.admin_id === credId && session.participant_id === targetId;
    const isParticipantSender =
      session.participant_id === credId && session.admin_id === targetId;
    if (!isAdminSender && !isParticipantSender) {
      return cb?.({ ok: false, error: 'MONITORING_SIGNAL_UNAUTHORIZED' });
    }

    const forwardPayload = {
      sessionId,
      fromId: credId,
      type,
      sdp: data.sdp || null,
      candidate: data.candidate || null,
    };
    if (isAdminSender) {
      const pSock = engine.playerSockets.get(targetId);
      console.log(`[MONITORING SIGNAL] ${type} admin(${credId.slice(0, 8)}) -> participant(${targetId.slice(0, 8)}) sock=${Boolean(pSock)}`);
      emitToParticipantUser(targetId, 'monitoring:signal', forwardPayload);
    } else {
      const aSocks = engine.adminSocketsByUser.get(targetId);
      console.log(`[MONITORING SIGNAL] ${type} participant(${credId.slice(0, 8)}) -> admin(${targetId.slice(0, 8)}) socks=${aSocks?.size || 0}`);
      emitToAdminUser(targetId, 'monitoring:signal', forwardPayload);
    }
    cb?.({ ok: true });
  });

  // ---------------------- Participant Events (Strictly Blocked for Admins) ---
  socket.on('player:help_request', async (payload, cb) => {
    if (!isActiveParticipant()) return cb?.({ ok: false, error: 'UNAUTHORIZED' });
    const data = payload && typeof payload === 'object' ? payload : {};
    const result = await engine.submitHelpRequest(
      credId,
      data.category,
      data.message
    );
    cb?.(result);
  });

  socket.on('player:debugger_scan', (payload, cb) => {
    if (!isActiveParticipant()) return cb?.({ error: 'UNAUTHORIZED' });
    const data = payload && typeof payload === 'object' ? payload : {};
    const me = engine.players.get(credId);
    if (
      !me ||
      me.role !== 'DEBUGGER' ||
      engine.phase !== PHASES.DEBUGGER_SCAN ||
      engine.debuggerScanUsedThisRound
    ) {
      return cb?.({ error: 'SCAN_UNAVAILABLE' });
    }
    const targetId = String(data.targetPlayerId || '').trim();
    const target = engine.players.get(targetId);
    if (!target || targetId === credId) {
      return cb?.({ error: 'INVALID_TARGET' });
    }
    engine.debuggerScanUsedThisRound = true;
    engine.addPrivateEvidence(
      credId,
      `Scanned ${target.name} -> ${target.role === 'BUG' ? 'BUG' : 'DEVELOPER'}`
    );
    engine.broadcastFullState();
    cb?.({
      playerId: target.playerId,
      name: target.name,
      college: target.college,
      alignment: target.role === 'BUG' ? 'BUG' : 'DEVELOPER',
    });
  });

  socket.on('player:test_results', async () => {
    if (!isActiveParticipant()) return;
    if (
      engine.phase !== PHASES.DEVELOPER_PHASE &&
      engine.phase !== PHASES.CODE_RUN_RESULTS
    ) {
      return;
    }
    await engine.evaluateChallengeAuthoritatively(credId);
    engine.broadcastFullState();
  });

  socket.on('editor:line_edit', (payload) => {
    if (!isActiveParticipant() || engine.phase !== PHASES.DEVELOPER_PHASE) return;
    if (engine.paused) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    const line = Math.max(1, Math.min(500, Number(data.line) || 1));
    engine.recordLineEdit(credId, line);
  });

  socket.on('bug:update_code', (payload, cb) => {
    if (!isActiveParticipant()) return cb?.({ ok: false, error: 'UNAUTHORIZED' });
    const data = payload && typeof payload === 'object' ? payload : {};
    const result = engine.updateBugIsolatedCode(credId, data.code);
    cb?.(result);
  });

  // Participants cannot trigger meetings manually; meetings start when timer ends or Admin triggers it.
  socket.on('player:call_meeting', () => {
    return;
  });

  socket.on('player:spotlight_typing', (payload) => {
    if (!isActiveParticipant() || engine.phase !== PHASES.MEETING) return;
    if (engine.speakerQueue[engine.speakerIndex] !== credId) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    engine.speakerTyping = Boolean(data.isTyping);
    io.emit('spotlight:typing', { playerId: credId, isTyping: engine.speakerTyping });
  });

  socket.on('player:spotlight_statement', (payload) => {
    if (!isActiveParticipant() || engine.phase !== PHASES.MEETING) return;
    if (engine.speakerQueue[engine.speakerIndex] !== credId) return;
    if (engine.meetingStatements.length >= 50) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    const cleaned = String(data.text || '').trim().slice(0, 280);
    if (!cleaned) return;
    engine.meetingStatements.push({
      id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      playerId: credId,
      text: cleaned,
      timestamp: new Date().toTimeString().slice(0, 8),
    });
    engine.speakerTyping = false;
    engine.broadcastFullState();
  });

  socket.on('player:cast_vote', (payload) => {
    if (!isActiveParticipant() || engine.phase !== PHASES.MEETING) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    const choice = data.choice;
    if (choice !== 'DEVELOPER' && choice !== 'BUG') return;
    const activeSpeaker = engine.speakerQueue[engine.speakerIndex];
    if (!activeSpeaker || activeSpeaker === credId) return;
    engine.currentMarks.set(credId, choice);
    if (choice === 'BUG') {
      const prevSus = engine.suspicionById.get(activeSpeaker) || 0;
      engine.suspicionById.set(activeSpeaker, Math.min(100, prevSus + 12));
    }
    engine.broadcastFullState();
  });

  socket.on('meeting:react', (payload) => {
    if (!isActiveParticipant() || engine.phase !== PHASES.MEETING) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    const allowedEmojis = new Set(['🤨', '🤝', '🤥', '👏', '🔍']);
    const emoji = allowedEmojis.has(data.emoji) ? data.emoji : '🤨';
    const targetId = engine.speakerQueue[engine.speakerIndex];
    if (!targetId) return;
    const delta = emoji === '🤨' || emoji === '🤥' ? 8 : emoji === '🤝' ? -4 : 0;
    const currentSus = engine.suspicionById.get(targetId) || 0;
    const nextSus = Math.max(0, Math.min(100, currentSus + delta));
    engine.suspicionById.set(targetId, nextSus);

    io.emit('meeting:reaction', {
      id: `rx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      emoji,
      targetId,
      suspicion: nextSus,
    });
    engine.broadcastFullState();
  });

  socket.on('meeting:ask_question', (payload, cb) => {
    if (!isActiveParticipant() || engine.phase !== PHASES.MEETING) {
      return cb?.({ ok: false, error: 'NOT_IN_MEETING' });
    }
    const activeSpeaker = engine.speakerQueue[engine.speakerIndex];
    if (!activeSpeaker || activeSpeaker === credId) {
      return cb?.({ ok: false, error: 'SPEAKER_CANNOT_QUESTION_SELF' });
    }
    if (engine.questionUsedThisTurn) {
      return cb?.({ ok: false, error: 'QUESTION_ALREADY_USED_THIS_TURN' });
    }
    const data = payload && typeof payload === 'object' ? payload : {};
    const text = String(data.text || '').trim().slice(0, 140);
    if (!text) return cb?.({ ok: false, error: 'EMPTY_QUESTION' });

    const sender = engine.players.get(credId);
    engine.questionUsedThisTurn = true;
    engine.currentQuestion = {
      askerAlias: sender?.name || 'Teammate',
      text,
    };
    engine.timerRemaining = Math.min(45, engine.timerRemaining + 10);
    engine.broadcastFullState();
    cb?.({ ok: true });
  });

  socket.on('player:anti_cheat_violation', async (payload) => {
    if (!isActiveParticipant()) return;
    if (
      engine.phase !== PHASES.DEVELOPER_PHASE &&
      engine.phase !== PHASES.BUG_PHASE
    ) {
      return;
    }
    const data = payload && typeof payload === 'object' ? payload : {};
    await engine.recordAntiCheatViolation(
      credId,
      String(data.reason || 'tab_switch_visibility_loss')
    );
  });

  // WebRTC Voice Signaling
  socket.on('webrtc:speaker_ready', () => {
    if (!isActiveParticipant() || engine.phase !== PHASES.MEETING) return;
    if (engine.speakerQueue[engine.speakerIndex] !== credId) return;
    socket.broadcast.emit('webrtc:speaker_ready', { speakerId: credId });
  });

  socket.on('webrtc:ready_to_listen', () => {
    if (!isActiveParticipant() || engine.phase !== PHASES.MEETING) return;
    const activeSpeaker = engine.speakerQueue[engine.speakerIndex];
    if (!activeSpeaker || activeSpeaker === credId) return;
    const speakerSock = engine.playerSockets.get(activeSpeaker);
    if (speakerSock) {
      io.to(speakerSock).emit('webrtc:listener_joined', { listenerId: credId });
    }
  });

  socket.on('webrtc:offer', (payload) => {
    if (!isActiveParticipant() || engine.phase !== PHASES.MEETING) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    if (engine.speakerQueue[engine.speakerIndex] !== credId) return;
    const targetSock = engine.playerSockets.get(String(data.targetId || ''));
    if (targetSock) {
      io.to(targetSock).emit('webrtc:offer', {
        speakerId: credId,
        sdp: data.sdp,
      });
    }
  });

  socket.on('webrtc:answer', (payload) => {
    if (!isActiveParticipant() || engine.phase !== PHASES.MEETING) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    const activeSpeaker = engine.speakerQueue[engine.speakerIndex];
    if (data.targetId !== activeSpeaker) return;
    const targetSock = engine.playerSockets.get(String(data.targetId || ''));
    if (targetSock) {
      io.to(targetSock).emit('webrtc:answer', {
        listenerId: credId,
        sdp: data.sdp,
      });
    }
  });

  socket.on('webrtc:ice_candidate', (payload) => {
    if (!isActiveParticipant() || engine.phase !== PHASES.MEETING) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    const targetSock = engine.playerSockets.get(String(data.targetId || ''));
    if (targetSock) {
      io.to(targetSock).emit('webrtc:ice_candidate', {
        fromId: credId,
        candidate: data.candidate,
      });
    }
  });

  // ---------------------- Admin Events (Strictly Server-Verified) ------------
  socket.on('admin:focus_player', (payload) => {
    if (!isVerifiedAdmin()) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    const pres = engine.adminPresence.get(socket.id);
    if (pres) {
      pres.focusedPlayerId = data.playerId ? String(data.playerId) : null;
      void engine.broadcastAdminState();
    }
  });

  socket.on('admin:start_lobby_countdown', async () => {
    if (!isVerifiedAdmin()) return;
    await engine.startLobbyCountdown(displayName);
  });

  socket.on('admin:start_match', async () => {
    if (!isVerifiedAdmin()) return;
    await engine.startMatch(displayName);
  });

  socket.on('admin:emergency_pause', async () => {
    if (!isVerifiedAdmin()) return;
    await engine.emergencyPause(displayName);
  });

  socket.on('admin:pause_resume', async () => {
    if (!isVerifiedAdmin()) return;
    if (engine.paused) {
      await engine.resumeEvent(displayName);
    } else {
      await engine.emergencyPause(displayName);
    }
  });

  socket.on('admin:end_round', async () => {
    if (!isVerifiedAdmin()) return;
    await engine.endRoundEarly(displayName);
  });

  socket.on('admin:end_event', async () => {
    if (!isVerifiedAdmin()) return;
    await engine.endEventNow(displayName);
  });

  socket.on('admin:select_speaker', async (payload) => {
    if (!isVerifiedAdmin()) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    const targetSpeaker = data.playerId ? String(data.playerId).trim() : null;
    if (engine.phase === PHASES.CODE_RUN_RESULTS) {
      engine.finalizeRoundCodeBonus();
    }
    await insertAdminLog({
      admin: displayName,
      action: 'SELECT_NEXT_SPEAKER',
      target: targetSpeaker || 'Current Turn',
      details: 'Host advanced Meeting turn',
      isTest: engine.isTestMode,
    });
    if (targetSpeaker) {
      if (engine.phase !== PHASES.MEETING) engine.enterMeeting();
      await engine.advanceMeetingTurn(targetSpeaker);
    } else if (engine.phase === PHASES.MEETING) {
      engine.enterMeetingSuspense();
    } else if (engine.phase === PHASES.MEETING_SUSPENSE) {
      engine.enterMeetingTurnReveal();
    } else if (engine.phase === PHASES.MEETING_TURN_REVEAL) {
      await engine.advanceMeetingTurn();
    } else {
      engine.enterMeeting();
    }
  });

  socket.on('admin:trigger_vote', async () => {
    if (!isVerifiedAdmin()) return;
    if (engine.phase === PHASES.CODE_RUN_RESULTS) {
      engine.finalizeRoundCodeBonus();
    }
    await insertAdminLog({
      admin: displayName,
      action: 'TRIGGER_MEETING',
      target: engine.roomName,
      details: 'Host triggered Emergency Meeting',
      isTest: engine.isTestMode,
    });
    engine.enterMeeting();
  });

  socket.on('admin:restore_snapshot', async () => {
    if (!isVerifiedAdmin()) return;
    await engine.restoreSnapshot(displayName);
  });

  // ---------------------- Super Admin Live Voice Broadcast -------------------
  socket.on('host:mic_start', () => {
    if (accountType !== 'super_admin') return;
    engine.hostMicActive = true;
    engine.hostMicSpeakerId = credId;
    engine.hostMicHostName = displayName || 'Super Admin';
    for (const pSock of engine.playerSockets.values()) {
      io.to(pSock).emit('host:mic_started', {
        hostId: credId,
        hostName: engine.hostMicHostName,
      });
    }
  });

  socket.on('host:mic_stop', () => {
    if (accountType !== 'super_admin') return;
    if (engine.hostMicSpeakerId === credId) {
      engine.hostMicActive = false;
      engine.hostMicSpeakerId = null;
      for (const pSock of engine.playerSockets.values()) {
        io.to(pSock).emit('host:mic_stopped');
      }
    }
  });

  socket.on('host:mic_signal', (payload) => {
    if (!engine.hostMicActive || !engine.hostMicSpeakerId) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    const targetId = String(data.targetId || '').trim();
    const type = String(data.type || '').trim();
    if (!targetId || !['offer', 'answer', 'ice-candidate', 'listener-ready'].includes(type)) {
      return;
    }

    if (accountType === 'super_admin' && credId === engine.hostMicSpeakerId) {
      emitToParticipantUser(targetId, 'host:mic_signal', {
        fromId: credId,
        type,
        sdp: data.sdp || null,
        candidate: data.candidate || null,
      });
    } else if (isActiveParticipant() && targetId === engine.hostMicSpeakerId) {
      emitToAdminUser(targetId, 'host:mic_signal', {
        fromId: credId,
        type,
        sdp: data.sdp || null,
        candidate: data.candidate || null,
      });
    }
  });

  socket.on('disconnect', () => {
    if (isVerifiedAdmin()) {
      engine.adminSockets.delete(socket.id);
      engine.adminPresence.delete(socket.id);
      const aSet = engine.adminSocketsByUser.get(credId);
      if (aSet) {
        aSet.delete(socket.id);
        if (aSet.size === 0) {
          engine.adminSocketsByUser.delete(credId);
          if (accountType === 'super_admin' && engine.hostMicSpeakerId === credId) {
            engine.hostMicActive = false;
            engine.hostMicSpeakerId = null;
            for (const pSock of engine.playerSockets.values()) {
              io.to(pSock).emit('host:mic_stopped');
            }
          }
        }
      }
      void engine.broadcastAdminState();
    } else if (engine.playerSockets.get(credId) === socket.id) {
      engine.playerSockets.delete(credId);
      const p = engine.players.get(credId);
      if (p) {
        p.online = false;
        p.lastActive = 'Disconnected';
        p.screenSharing = false;
        p.screenSharingWarning = '';
      }
      engine.broadcastFullState();
    }
  });
});

// ============================================================================
// Boot Sequence
// ============================================================================
await engine.initFromDb();

if (!process.env.VERCEL) {
  httpServer.listen(PORT, () => {
    console.log(
      `[CODE IMPOSTER SERVER] Listening on http://127.0.0.1:${PORT} | Supabase: ${
        isSupabaseConnected() ? 'CONNECTED (SERVICE_ROLE)' : 'LOCAL MEMORY FALLBACK'
      }`
    );
  });
}

export default app;
