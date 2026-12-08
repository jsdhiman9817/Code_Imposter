import express from 'express';
import {
  createCredentialWithMember,
  findCredentialById,
  insertAdminLog,
  listCredentials,
  rotateCredentialCode,
  updateCredentialById,
  updateGameState,
} from '../supabase.js';
import { normalizeBatchRoom } from '../utils/idCrypto.js';

function getActorName(cred) {
  if (!cred) return 'ADMIN';
  return cred.members?.name || (cred.account_type === 'super_admin' ? 'Super Admin' : 'Admin');
}

function parseCsvNames(csvText) {
  return String(csvText || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 60)
    .map((line) => {
      const cols = line.split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
      return {
        name: (cols[0] || 'Participant').slice(0, 80),
        college: (cols[1] || 'Unassigned').slice(0, 80),
        whatsapp: (cols[2] || '').slice(0, 32),
        email: (cols[3] || '').slice(0, 120),
      };
    });
}

export function createAdminRouter({
  engine,
  requireAdmin,
  requireSuperAdmin,
  invalidateSessionCache,
}) {
  const router = express.Router();

  router.get('/state', requireAdmin, async (req, res) => {
    try {
      const snapshot = await engine.getAdminSnapshot();
      res.json({
        ...snapshot,
        self: {
          credId: req.adminCred.id,
          name: getActorName(req.adminCred),
          accountType: req.adminCred.account_type,
        },
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/health', requireAdmin, (_req, res) => {
    res.json(engine.getServerHealth());
  });

  router.post('/match/action', requireAdmin, async (req, res) => {
    const action = String(req.body?.action || '').trim();
    const actor = getActorName(req.adminCred);
    if (action === 'start_lobby_countdown') {
      engine.startLobbyCountdown(actor);
    } else if (action === 'start_match') {
      await engine.startMatch(actor);
    } else if (action === 'emergency_pause') {
      await engine.emergencyPause(actor);
    } else if (action === 'pause_resume') {
      await engine.resumeFromPause(actor);
    } else if (action === 'end_round') {
      await engine.forceEndRound(actor);
    } else if (action === 'end_event') {
      await engine.forceEndEvent(actor);
    } else {
      return res.status(400).json({ error: 'INVALID_MATCH_ACTION' });
    }
    return res.json({ ok: true, phase: engine.phase, status: engine.status });
  });

  // ==========================================================================
  // Participant ID Manager (/api/admin/credentials/*)
  // ==========================================================================
  router.post('/credentials/create', requireAdmin, async (req, res) => {
    try {
      const body = req.body || {};
      const actor = getActorName(req.adminCred);
      const batchRoom = normalizeBatchRoom(body.batchRoom || '01');
      const expiresAt = body.expiresAt ? new Date(body.expiresAt).toISOString() : null;
      const rawRole = String(body.assignedRole || 'AUTO').toUpperCase();
      const assignedRole = ['DEVELOPER', 'BUG', 'DEBUGGER'].includes(rawRole)
        ? rawRole
        : 'AUTO';
      const created = [];

      if (typeof body.csvText === 'string' && body.csvText.trim()) {
        const rows = parseCsvNames(body.csvText);
        if (rows.length === 0) {
          return res.status(400).json({ error: 'CSV_CONTAINS_NO_VALID_ROWS' });
        }
        for (const r of rows) {
          const item = await createCredentialWithMember({
            name: r.name,
            college: r.college,
            whatsapp: r.whatsapp,
            email: r.email,
            accountType: 'participant',
            batchRoom,
            assignedRole,
            expiresAt,
            createdBy: actor,
            isTest: engine.isTestMode,
          });
          if (assignedRole !== 'AUTO') {
            engine.preassignedRoles.set(item.record.id, assignedRole);
          }
          engine.upsertPlayerRecord(item.record, 0);
          created.push({ record: item.record, plainCode: item.plainCode });
        }
      } else if (Number(body.count) > 1 || (!body.name && Number(body.count) >= 1)) {
        const safeCount = Math.max(1, Math.min(50, Number(body.count) || 1));
        for (let i = 0; i < safeCount; i++) {
          const item = await createCredentialWithMember({
            name: `Participant-${batchRoom}-${i + 1}`,
            college: String(body.college || 'Unassigned').trim().slice(0, 80),
            accountType: 'participant',
            batchRoom,
            assignedRole,
            expiresAt,
            createdBy: actor,
            isTest: engine.isTestMode,
          });
          if (assignedRole !== 'AUTO') {
            engine.preassignedRoles.set(item.record.id, assignedRole);
          }
          engine.upsertPlayerRecord(item.record, 0);
          created.push({ record: item.record, plainCode: item.plainCode });
        }
      } else {
        const cleanName = String(body.name || '').trim().slice(0, 80);
        if (!cleanName) {
          return res.status(400).json({ error: 'PARTICIPANT_NAME_REQUIRED' });
        }
        const item = await createCredentialWithMember({
          name: cleanName,
          college: String(body.college || '').trim().slice(0, 80),
          whatsapp: String(body.whatsapp || '').trim().slice(0, 32),
          email: String(body.email || '').trim().slice(0, 120),
          accountType: 'participant',
          batchRoom,
          assignedRole,
          expiresAt,
          createdBy: actor,
          isTest: engine.isTestMode,
        });
        if (assignedRole !== 'AUTO') {
          engine.preassignedRoles.set(item.record.id, assignedRole);
        }
        engine.upsertPlayerRecord(item.record, 0);
        created.push({ record: item.record, plainCode: item.plainCode });
      }

      await updateGameState(
        engine.roomName,
        { valid_from: engine.eventValidFrom },
        engine.isTestMode
      ).catch(() => {});
      await insertAdminLog({
        admin: actor,
        action: 'CREATE_PARTICIPANT_IDS',
        target: `Batch ${batchRoom} (${created.length})`,
        details: `Created ${created.length} participant ID(s) cleanly (hashed in DB)`,
        isTest: engine.isTestMode,
      });

      engine.broadcastFullState();
      res.json({
        created: created.map(({ record, plainCode }) => ({
          id: record.id,
          name: record.members?.name || 'Participant',
          college: record.members?.college || '',
          batchRoom: record.batch_room,
          accountType: record.account_type,
          status: record.status,
          assignedRole: engine.preassignedRoles.get(record.id) || 'AUTO',
          plainCode,
        })),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/schedule', requireAdmin, async (req, res) => {
    try {
      const actor = getActorName(req.adminCred);
      const rawValidFrom = req.body?.validFrom;
      if (!rawValidFrom) {
        engine.eventValidFrom = null;
      } else {
        const dt = new Date(String(rawValidFrom));
        if (Number.isNaN(dt.getTime())) {
          return res.status(400).json({ error: 'INVALID_START_DATE' });
        }
        engine.eventValidFrom = dt.toISOString();
      }
      await updateGameState(
        engine.roomName,
        { valid_from: engine.eventValidFrom },
        engine.isTestMode
      ).catch(() => {});
      await insertAdminLog({
        admin: actor,
        action: 'UPDATE_EVENT_SCHEDULE',
        target: engine.eventValidFrom || 'IMMEDIATE',
        details: engine.eventValidFrom
          ? `Participant logins locked until ${engine.eventValidFrom}`
          : 'Participant logins unlocked immediately',
        isTest: engine.isTestMode,
      });
      void engine.broadcastAdminState();
      return res.json({ ok: true, eventValidFrom: engine.eventValidFrom });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/credentials/block', requireAdmin, async (req, res) => {
    try {
      const credId = String(req.body?.credId || '').trim();
      if (!credId) return res.status(400).json({ error: 'CREDENTIAL_ID_REQUIRED' });
      const target = await findCredentialById(credId);
      if (!target || target.status === 'deleted') {
        return res.status(404).json({ error: 'NOT_FOUND' });
      }
      if (target.account_type !== 'participant') {
        return res.status(403).json({ error: 'FORBIDDEN_TARGET_ROLE' });
      }

      const actor = getActorName(req.adminCred);
      const conflict = engine.checkAndAcquireConflictVersion(
        credId,
        actor,
        req.body?.expectedVersion
      );
      if (!conflict.ok) {
        return res.status(409).json({
          error: `Already handled by ${conflict.handledBy}`,
        });
      }

      const blocked = req.body?.blocked !== false;
      const nextStatus = blocked ? 'blocked' : 'unused';
      await updateCredentialById(credId, {
        status: nextStatus,
        session_id: null,
      });
      invalidateSessionCache(credId);

      const player = engine.players.get(credId);
      if (player) {
        player.credentialStatus = nextStatus;
        if (blocked) player.online = false;
      }
      if (blocked) {
        engine.disconnectUserSockets(
          credId,
          'Your Access ID has been blocked by the Host.'
        );
      }

      await updateGameState(
        engine.roomName,
        { valid_from: engine.eventValidFrom },
        engine.isTestMode
      ).catch(() => {});
      await insertAdminLog({
        admin: actor,
        action: blocked ? 'BLOCK_PARTICIPANT' : 'UNBLOCK_PARTICIPANT',
        target: player?.name || credId,
        details: blocked
          ? 'Blocked credential and terminated socket'
          : 'Unblocked credential',
        isTest: engine.isTestMode,
      });
      engine.broadcastFullState();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/credentials/reset', requireAdmin, async (req, res) => {
    try {
      const credId = String(req.body?.credId || '').trim();
      if (!credId) return res.status(400).json({ error: 'CREDENTIAL_ID_REQUIRED' });
      const target = await findCredentialById(credId);
      if (!target || target.status === 'deleted') {
        return res.status(404).json({ error: 'NOT_FOUND' });
      }
      if (target.account_type !== 'participant') {
        return res.status(403).json({ error: 'FORBIDDEN_TARGET_ROLE' });
      }

      const actor = getActorName(req.adminCred);
      const conflict = engine.checkAndAcquireConflictVersion(
        credId,
        actor,
        req.body?.expectedVersion
      );
      if (!conflict.ok) {
        return res.status(409).json({
          error: `Already handled by ${conflict.handledBy}`,
        });
      }

      await updateCredentialById(credId, {
        status: 'unused',
        session_id: null,
      });
      invalidateSessionCache(credId);

      const player = engine.players.get(credId);
      if (player) {
        player.credentialStatus = 'unused';
        player.online = false;
        player.lastActive = 'Session Reset (Ready to Rejoin)';
      }
      engine.disconnectUserSockets(
        credId,
        'Session reset by Host. Log back in to restore your match state.'
      );

      await updateGameState(
        engine.roomName,
        { valid_from: engine.eventValidFrom },
        engine.isTestMode
      ).catch(() => {});
      await insertAdminLog({
        admin: actor,
        action: 'RESET_SESSION',
        target: player?.name || credId,
        details: 'Cleared session lock; role/score preserved for rejoin',
        isTest: engine.isTestMode,
      });
      engine.broadcastFullState();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/credentials/delete', requireAdmin, async (req, res) => {
    try {
      const credId = String(req.body?.credId || '').trim();
      if (!credId) return res.status(400).json({ error: 'CREDENTIAL_ID_REQUIRED' });
      const target = await findCredentialById(credId);
      if (!target || target.status === 'deleted') {
        return res.status(404).json({ error: 'NOT_FOUND' });
      }
      if (target.account_type !== 'participant') {
        return res.status(403).json({ error: 'FORBIDDEN_TARGET_ROLE' });
      }

      const actor = getActorName(req.adminCred);
      await updateCredentialById(credId, {
        status: 'deleted',
        session_id: null,
      });
      invalidateSessionCache(credId);

      const playerName = engine.players.get(credId)?.name || credId;
      engine.players.delete(credId);
      engine.disconnectUserSockets(credId, 'Your Access ID was removed by Host.');

      await updateGameState(
        engine.roomName,
        { valid_from: engine.eventValidFrom },
        engine.isTestMode
      ).catch(() => {});
      await insertAdminLog({
        admin: actor,
        action: 'DELETE_PARTICIPANT',
        target: playerName,
        details: 'Marked credential deleted (audit record kept)',
        isTest: engine.isTestMode,
      });
      engine.broadcastFullState();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==========================================================================
  // Super Admin Only — Admin Account Management (/api/admin/admins/*)
  // Strictly blocked for regular admins via requireSuperAdmin
  // ==========================================================================
  router.get('/admins', requireSuperAdmin, async (_req, res) => {
    try {
      const rows = await listCredentials({
        includeAdmins: true,
        includeTest: false,
      });
      const admins = rows
        .filter((r) => r.account_type === 'admin')
        .map((r) => ({
          id: r.id,
          name: r.members?.name || 'Host Admin',
          college: r.members?.college || 'Ergons Host',
          batchRoom: r.batch_room || '01',
          status: r.status,
          expiresAt: r.expires_at || null,
          lastLogin: r.last_login || null,
          createdBy: r.created_by || 'Super Admin',
          createdAt: r.created_at,
        }));
      res.json({ admins });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/admins/create', requireSuperAdmin, async (req, res) => {
    try {
      const name = String(req.body?.name || '').trim().slice(0, 80);
      if (!name) return res.status(400).json({ error: 'ADMIN_NAME_REQUIRED' });
      const batchRoom = normalizeBatchRoom(req.body?.batchRoom || '01');
      const expiresAt = req.body?.expiresAt
        ? new Date(req.body.expiresAt).toISOString()
        : null;
      const actor = getActorName(req.adminCred);

      const { record, plainCode } = await createCredentialWithMember({
        name,
        college: 'Ergons Host',
        accountType: 'admin',
        batchRoom,
        expiresAt,
        createdBy: actor,
        isTest: false,
      });

      await updateGameState(
        engine.roomName,
        { valid_from: engine.eventValidFrom },
        engine.isTestMode
      ).catch(() => {});
      await insertAdminLog({
        admin: actor,
        action: 'CREATE_ADMIN',
        target: name,
        details: `Provisioned admin (Batch ${batchRoom})${expiresAt ? ` expires ${expiresAt}` : ''}`,
      });

      res.json({
        created: {
          id: record.id,
          name: record.members?.name || name,
          college: record.members?.college || 'Ergons Host',
          batchRoom: record.batch_room,
          status: record.status,
          expiresAt: record.expires_at,
          lastLogin: record.last_login,
          createdBy: record.created_by,
          createdAt: record.created_at,
        },
        plainCode,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/admins/block', requireSuperAdmin, async (req, res) => {
    try {
      const credId = String(req.body?.credId || '').trim();
      const target = await findCredentialById(credId);
      if (!target || target.account_type !== 'admin') {
        return res.status(404).json({ error: 'ADMIN_NOT_FOUND' });
      }
      const blocked = req.body?.blocked !== false;
      const nextStatus = blocked ? 'blocked' : 'unused';
      await updateCredentialById(credId, { status: nextStatus, session_id: null });
      invalidateSessionCache(credId);
      if (blocked) {
        engine.disconnectUserSockets(
          credId,
          'Admin access blocked by Super Admin.'
        );
      }
      await updateGameState(
        engine.roomName,
        { valid_from: engine.eventValidFrom },
        engine.isTestMode
      ).catch(() => {});
      await insertAdminLog({
        admin: getActorName(req.adminCred),
        action: blocked ? 'BLOCK_ADMIN' : 'UNBLOCK_ADMIN',
        target: target.members?.name || credId,
        details: blocked ? 'Blocked admin access' : 'Unblocked admin access',
      });
      engine.broadcastAdminState();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/admins/expiry', requireSuperAdmin, async (req, res) => {
    try {
      const credId = String(req.body?.credId || '').trim();
      const target = await findCredentialById(credId);
      if (!target || target.account_type !== 'admin') {
        return res.status(404).json({ error: 'ADMIN_NOT_FOUND' });
      }
      const expiresAt = req.body?.expiresAt
        ? new Date(req.body.expiresAt).toISOString()
        : null;
      await updateCredentialById(credId, { expires_at: expiresAt });
      await updateGameState(
        engine.roomName,
        { valid_from: engine.eventValidFrom },
        engine.isTestMode
      ).catch(() => {});
      await insertAdminLog({
        admin: getActorName(req.adminCred),
        action: 'SET_ADMIN_EXPIRY',
        target: target.members?.name || credId,
        details: expiresAt ? `Expiry set to ${expiresAt}` : 'Expiry cleared',
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/admins/reset', requireSuperAdmin, async (req, res) => {
    try {
      const credId = String(req.body?.credId || '').trim();
      const rotated = await rotateCredentialCode(credId);
      if (!rotated || rotated.record.account_type !== 'admin') {
        return res.status(404).json({ error: 'ADMIN_NOT_FOUND' });
      }
      invalidateSessionCache(credId);
      engine.disconnectUserSockets(
        credId,
        'Your Admin ID was rotated by Super Admin.'
      );
      await updateGameState(
        engine.roomName,
        { valid_from: engine.eventValidFrom },
        engine.isTestMode
      ).catch(() => {});
      await insertAdminLog({
        admin: getActorName(req.adminCred),
        action: 'RESET_ADMIN_ID',
        target: rotated.record.members?.name || credId,
        details: 'Generated fresh cryptographic Admin ID and invalidated prior ID',
      });
      res.json({ plainCode: rotated.plainCode });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/admins/delete', requireSuperAdmin, async (req, res) => {
    try {
      const credId = String(req.body?.credId || '').trim();
      const target = await findCredentialById(credId);
      if (!target || target.account_type !== 'admin') {
        return res.status(404).json({ error: 'ADMIN_NOT_FOUND' });
      }
      await updateCredentialById(credId, { status: 'deleted', session_id: null });
      invalidateSessionCache(credId);
      engine.disconnectUserSockets(
        credId,
        'Admin account deleted by Super Admin.'
      );
      await updateGameState(
        engine.roomName,
        { valid_from: engine.eventValidFrom },
        engine.isTestMode
      ).catch(() => {});
      await insertAdminLog({
        admin: getActorName(req.adminCred),
        action: 'DELETE_ADMIN',
        target: target.members?.name || credId,
        details: 'Deleted admin credential',
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ==========================================================================
  // Player Controls, Scores, Broadcasts, Help, Snapshots, Test Mode & Reports
  // ==========================================================================
  router.post('/player/warn', requireAdmin, async (req, res) => {
    try {
      const { playerId, reason, expectedVersion } = req.body || {};
      if (!playerId) return res.status(400).json({ error: 'PLAYER_ID_REQUIRED' });
      const result = await engine.issueManualWarning(
        String(playerId),
        String(reason || 'Host manual warning').trim().slice(0, 100),
        getActorName(req.adminCred),
        expectedVersion
      );
      if (result.conflict) return res.status(409).json({ error: result.error });
      if (!result.ok) return res.status(404).json({ error: result.error });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/player/kick', requireAdmin, async (req, res) => {
    try {
      const { playerId, expectedVersion } = req.body || {};
      if (!playerId) return res.status(400).json({ error: 'PLAYER_ID_REQUIRED' });
      const result = await engine.kickPlayer(
        String(playerId),
        req.adminCred.account_type,
        getActorName(req.adminCred),
        expectedVersion
      );
      if (result.conflict) return res.status(409).json({ error: result.error });
      if (!result.ok) return res.status(404).json({ error: result.error });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/score/adjust', requireAdmin, async (req, res) => {
    try {
      const { playerId, points, reason, expectedVersion } = req.body || {};
      const cleanReason = String(reason || '').trim();
      if (!playerId || !Number.isFinite(Number(points)) || !cleanReason) {
        return res.status(400).json({
          error: 'PLAYER_ID, NUMERIC POINTS, AND REASON ARE REQUIRED',
        });
      }
      const result = await engine.adjustPlayerScore(
        String(playerId),
        Number(points),
        cleanReason.slice(0, 160),
        getActorName(req.adminCred),
        expectedVersion
      );
      if (result.conflict) return res.status(409).json({ error: result.error });
      if (!result.ok) return res.status(404).json({ error: result.error });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/broadcasts', requireAdmin, async (req, res) => {
    try {
      const { message, targetType, targetId, duration } = req.body || {};
      if (!String(message || '').trim()) {
        return res.status(400).json({ error: 'BROADCAST_MESSAGE_REQUIRED' });
      }
      const row = await engine.sendBroadcast({
        targetType: targetType || 'all',
        targetId: targetId || null,
        message: String(message),
        duration: Number(duration) || 8,
        sentBy: getActorName(req.adminCred),
      });
      res.json({ ok: true, broadcast: row });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/help/resolve', requireAdmin, async (req, res) => {
    try {
      const { requestId, replyMessage } = req.body || {};
      if (!requestId) {
        return res.status(400).json({ error: 'REQUEST_ID_REQUIRED' });
      }
      const result = await engine.resolvePlayerHelp(
        String(requestId),
        getActorName(req.adminCred),
        String(replyMessage || '')
      );
      if (!result.ok) return res.status(404).json({ error: result.error });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/snapshot/restore', requireAdmin, async (req, res) => {
    try {
      const ok = await engine.restoreLatestSavedState(getActorName(req.adminCred));
      if (!ok) {
        return res.status(404).json({ error: 'NO_SAVED_SNAPSHOT_FOUND' });
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/test-mode/start', requireAdmin, async (req, res) => {
    try {
      await engine.startTestMode(getActorName(req.adminCred));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/test-mode/wipe', requireAdmin, async (req, res) => {
    try {
      await engine.wipeTestMode(getActorName(req.adminCred));
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/report', requireAdmin, (_req, res) => {
    res.json(engine.buildPostEventReport());
  });

  return router;
}
