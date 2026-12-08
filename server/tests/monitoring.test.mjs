import assert from 'node:assert/strict';
import {
  acquireMonitoringSession,
  getMonitoringStatusSnapshot,
  heartbeatMonitoringSession,
  releaseMonitoringSessionByActor,
  setParticipantScreenConsent,
} from '../supabase.js';

const A1 = '00000000-0000-4000-8000-00000000a001';
const A2 = '00000000-0000-4000-8000-00000000a002';
const A3 = '00000000-0000-4000-8000-00000000a003';
const A4 = '00000000-0000-4000-8000-00000000a004';

const P25 = '00000000-0000-4000-8000-00000000p025';
const P40 = '00000000-0000-4000-8000-00000000p040';
const P55 = '00000000-0000-4000-8000-00000000p055';
const P66 = '00000000-0000-4000-8000-00000000p066';

async function runTests() {
  // 1. Participant 25 & 40 & 55 & 66 start screen sharing
  for (const pid of [P25, P40, P55, P66]) {
    const c = await setParticipantScreenConsent({ participantId: pid, granted: true });
    assert.equal(c.ok, true);
  }

  // 2. Admin 1 monitors Player 25
  const s1 = await acquireMonitoringSession({
    adminId: A1,
    participantId: P25,
    adminName: 'Admin 1',
  });
  assert.equal(s1.ok, true);
  assert.equal(s1.session.participant_id, P25);

  // 3. Admin 2 attempts to monitor Player 25 -> rejected with Admin 1 info
  const s2Fail = await acquireMonitoringSession({
    adminId: A2,
    participantId: P25,
    adminName: 'Admin 2',
  });
  assert.equal(s2Fail.ok, false);
  assert.equal(s2Fail.error, 'PARTICIPANT_ALREADY_VIEWED');
  assert.equal(s2Fail.assigned_admin_name, 'Admin 1');

  // 4. Admin 1 switches from Player 25 to Player 40
  const s1Switch = await acquireMonitoringSession({
    adminId: A1,
    participantId: P40,
    replaceExisting: true,
    adminName: 'Admin 1',
  });
  assert.equal(s1Switch.ok, true);
  assert.equal(s1Switch.session.participant_id, P40);

  // 5 & 6. Player 25 is now available and Admin 2 can monitor Player 25
  const s2Ok = await acquireMonitoringSession({
    adminId: A2,
    participantId: P25,
    adminName: 'Admin 2',
  });
  assert.equal(s2Ok.ok, true);
  assert.equal(s2Ok.session.participant_id, P25);

  // 10. If Admin 2 tries to switch to Player 40 (held by Admin 1), switch fails AND Admin 2 keeps Player 25!
  const s2BadSwitch = await acquireMonitoringSession({
    adminId: A2,
    participantId: P40,
    replaceExisting: true,
    adminName: 'Admin 2',
  });
  assert.equal(s2BadSwitch.ok, false);
  assert.equal(s2BadSwitch.error, 'PARTICIPANT_ALREADY_VIEWED');
  const snapAfterBadSwitch = await getMonitoringStatusSnapshot();
  assert.equal(
    snapAfterBadSwitch.sessions.some((s) => s.admin_id === A2 && s.participant_id === P25),
    true,
    'Admin 2 must keep Player 25 session when switch fails'
  );

  // 7 & 8. Three admins monitor 3 different participants -> 4th session rejected
  const s3Ok = await acquireMonitoringSession({
    adminId: A3,
    participantId: P55,
    adminName: 'Admin 3',
  });
  assert.equal(s3Ok.ok, true);

  const s4Fail = await acquireMonitoringSession({
    adminId: A4,
    participantId: P66,
    adminName: 'Admin 4',
  });
  assert.equal(s4Fail.ok, false);
  assert.equal(s4Fail.error, 'MONITORING_CAPACITY_FULL');

  // 9. Simultaneous lock acquisition on same player -> only 1 succeeds
  // Release P55 first so capacity has 1 slot
  await releaseMonitoringSessionByActor({
    sessionId: s3Ok.session.id,
    actorId: A3,
    leaseToken: s3Ok.session.lease_token,
  });
  const [raceA, raceB] = await Promise.all([
    acquireMonitoringSession({ adminId: A3, participantId: P66, adminName: 'Admin 3' }),
    acquireMonitoringSession({ adminId: A4, participantId: P66, adminName: 'Admin 4' }),
  ]);
  assert.equal([raceA.ok, raceB.ok].filter(Boolean).length, 1);

  // Stale lease token cannot release active session
  const activeWinner = raceA.ok ? raceA.session : raceB.session;
  const staleRelease = await releaseMonitoringSessionByActor({
    sessionId: activeWinner.id,
    actorId: activeWinner.admin_id,
    leaseToken: '00000000-0000-4000-8000-00000000dead',
  });
  assert.equal(staleRelease.ok, false);

  // Heartbeat with valid lease token succeeds
  const hbOk = await heartbeatMonitoringSession({
    sessionId: activeWinner.id,
    adminId: activeWinner.admin_id,
    leaseToken: activeWinner.lease_token,
    connectionStatus: 'connected',
  });
  assert.equal(hbOk.ok, true);

  // 11. Participant stopping screen sharing terminates active stream/session
  await setParticipantScreenConsent({ participantId: P25, granted: false });
  const snapAfterStop = await getMonitoringStatusSnapshot();
  assert.equal(
    snapAfterStop.sessions.some((s) => s.participant_id === P25),
    false,
    'Stopping screen share must release active monitoring session'
  );

  console.log('ALL MONITORING LOCK ACCEPTANCE TESTS PASSED (11/11 assertions)');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
