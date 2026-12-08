import React, { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Download,
  FileText,
  FlaskConical,
  History,
  LifeBuoy,
  Send,
  Trash2,
} from 'lucide-react';
import {
  HelpRequestRow,
  PostEventReport,
  ServerHealth,
} from '../../types';
import { Badge, Button, Panel } from '../ui';

interface SafetyReportToolsProps {
  health: ServerHealth;
  isTestMode: boolean;
  helpRequests: HelpRequestRow[];
  onRestoreSnapshot: () => Promise<void>;
  onStartTestMode: () => Promise<void>;
  onWipeTestMode: () => Promise<void>;
  onResolveHelp: (requestId: string, replyMessage: string) => Promise<void>;
  onDownloadReportData: () => Promise<PostEventReport>;
}

export const SafetyReportTools: React.FC<SafetyReportToolsProps> = ({
  health,
  isTestMode,
  helpRequests,
  onRestoreSnapshot,
  onStartTestMode,
  onWipeTestMode,
  onResolveHelp,
  onDownloadReportData,
}) => {
  const [confirmKind, setConfirmKind] = useState<
    'restore' | 'start-test' | 'wipe-test' | null
  >(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const openRequests = helpRequests.filter((h) => h.status === 'open');
  const resolvedRequests = helpRequests.filter((h) => h.status === 'resolved');

  const handleDownloadCsvReport = async () => {
    setBusy(true);
    try {
      const rep = await onDownloadReportData();
      const lines = [
        `Event,${rep.eventName}`,
        `Started At,${rep.startedAt || 'Not started'}`,
        `Ended At,${rep.endedAt}`,
        `Total Rounds,${rep.totalRounds}`,
        `Total Participants,${rep.totalParticipants}`,
        `Total Warnings,${rep.totalWarnings}`,
        '',
        'Rank,Name,College,Batch,Role,R1,R2,R3,Total Points,Accurate Marks,Warnings',
        ...rep.standings.map(
          (s) =>
            `${s.rank},"${s.name}","${s.college}","${s.batchRoom}",${s.role},${s.roundPoints?.[1] ?? 0},${s.roundPoints?.[2] ?? 0},${s.roundPoints?.[3] ?? 0},${s.points},${s.accurateVotesCast},${s.warnings}`
        ),
        '',
        'Badges',
        'Round,Award,Player,Detail',
        ...rep.badges.map(
          (b) => `${b.round ?? rep.totalRounds},"${b.title}","${b.playerName}","${b.detail}"`
        ),
        '',
        'Participants Per College',
        'College,Count',
        ...rep.colleges.map((c) => `"${c.college}",${c.count}`),
      ];
      const blob = new Blob([lines.join('\n')], {
        type: 'text/csv;charset=utf-8;',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ergons-code-mafia-report-${Date.now()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadHtmlReport = async () => {
    setBusy(true);
    try {
      const rep = await onDownloadReportData();
      const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${rep.eventName} — Event Summary Report</title>
<style>
  body { font-family: system-ui, sans-serif; color: #0f172a; margin: 32px; line-height: 1.5; }
  h1 { margin-bottom: 4px; }
  .meta { color: #475569; font-size: 13px; margin-bottom: 24px; }
  table { width: 100%; border-collapse: collapse; margin: 16px 0 28px; font-size: 13px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
  th { background: #f1f5f9; }
</style>
</head>
<body>
  <h1>${rep.eventName} — Final Event Report</h1>
  <div class="meta">
    Room: ${rep.roomName} | Rounds: ${rep.totalRounds} | Participants: ${rep.totalParticipants} | Total Warnings: ${rep.totalWarnings}<br/>
    Started: ${rep.startedAt || 'N/A'} | Ended: ${rep.endedAt}
  </div>
  <h2>Winners (Top 3)</h2>
  <table>
    <tr><th>Rank</th><th>Name</th><th>College</th><th>Role</th><th>Score</th></tr>
    ${rep.winners.map((w) => `<tr><td>#${w.rank}</td><td>${w.name}</td><td>${w.college}</td><td>${w.role}</td><td>${w.points}</td></tr>`).join('')}
  </table>
  <h2>Full Scoreboard &amp; Per-Round Breakdown</h2>
  <table>
    <tr><th>Rank</th><th>Name</th><th>College</th><th>Role</th><th>R1</th><th>R2</th><th>R3</th><th>Total</th><th>Warnings</th></tr>
    ${rep.standings.map((s) => `<tr><td>#${s.rank}</td><td>${s.name}</td><td>${s.college}</td><td>${s.role}</td><td>${s.roundPoints?.[1] ?? 0}</td><td>${s.roundPoints?.[2] ?? 0}</td><td>${s.roundPoints?.[3] ?? 0}</td><td>${s.points}</td><td>${s.warnings}</td></tr>`).join('')}
  </table>
  <h2>Badges Awarded</h2>
  <table>
    <tr><th>Title</th><th>Player</th><th>Detail</th></tr>
    ${rep.badges.map((b) => `<tr><td>${b.title}</td><td>${b.playerName}</td><td>${b.detail}</td></tr>`).join('')}
  </table>
  <h2>Participants Per College</h2>
  <table>
    <tr><th>College</th><th>Participants</th></tr>
    ${rep.colleges.map((c) => `<tr><td>${c.college}</td><td>${c.count}</td></tr>`).join('')}
  </table>
</body>
</html>`;
      const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ergons-code-mafia-summary-${Date.now()}.html`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top 3 Reliability Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Server Health + Auto-Save */}
        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs uppercase font-semibold inline-flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-[#7C3AED]" />
              Server Health &amp; Snapshots
            </span>
            <Badge
              tone={
                health.status === 'DOWN'
                  ? 'crimson'
                  : health.status === 'SLOW'
                    ? 'amber'
                    : 'emerald'
              }
            >
              {health.status}
            </Badge>
          </div>
          <div className="text-xs font-mono space-y-1 text-[#94A3B8]">
            <p>
              Connected sockets:{' '}
              <strong className="text-[#F1F5F9]">
                {health.connectedSockets}
              </strong>
            </p>
            <p>
              Rooms in play:{' '}
              <strong className="text-[#F1F5F9]">{health.roomsInPlay}</strong>
            </p>
            <p>
              Avg response delay:{' '}
              <strong className="text-[#F1F5F9]">
                {health.avgResponseDelayMs} ms
              </strong>
            </p>
            <p>
              Last auto-save:{' '}
              <strong className="text-[#10B981]">
                {health.lastSavedAt
                  ? new Date(health.lastSavedAt).toLocaleTimeString()
                  : 'Waiting for phase save'}
              </strong>
            </p>
          </div>
          <Button
            variant="secondary"
            onClick={() => setConfirmKind('restore')}
            className="w-full"
          >
            <History className="w-4 h-4 text-[#C084FC]" />
            Restore Last Saved State
          </Button>
        </Panel>

        {/* Test Mode Bot Practice Event */}
        <Panel className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs uppercase font-semibold inline-flex items-center gap-1.5">
              <FlaskConical className="w-4 h-4 text-[#F59E0B]" />
              Practice Test Mode
            </span>
            <Badge tone={isTestMode ? 'amber' : 'neutral'}>
              {isTestMode ? 'ACTIVE' : 'OFF'}
            </Badge>
          </div>
          <p className="text-xs text-[#94A3B8]">
            Runs simulated bots that type, mark, and vote in isolation without
            touching real event scores, IDs, or logs.
          </p>
          <div className="flex flex-col gap-2">
            {!isTestMode ? (
              <Button
                variant="primary"
                onClick={() => setConfirmKind('start-test')}
              >
                <FlaskConical className="w-4 h-4" />
                Start Test Mode (4 Bots)
              </Button>
            ) : (
              <Button
                variant="danger"
                onClick={() => setConfirmKind('wipe-test')}
              >
                <Trash2 className="w-4 h-4" />
                Exit &amp; Wipe Test Data
              </Button>
            )}
          </div>
        </Panel>

        {/* Post-Event Report */}
        <Panel className="p-4 space-y-3">
          <div className="flex items-center gap-2 font-mono text-xs uppercase font-semibold">
            <FileText className="w-4 h-4 text-[#7C3AED]" />
            Post-Event Report Download
          </div>
          <p className="text-xs text-[#94A3B8]">
            Includes winners, per-round points, badges, warnings, college totals,
            and start/end timestamps (plain-text IDs omitted).
          </p>
          <div className="flex flex-col gap-2">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void handleDownloadCsvReport()}
            >
              <Download className="w-4 h-4" />
              Download Table Report (.CSV)
            </Button>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => void handleDownloadHtmlReport()}
            >
              <Download className="w-4 h-4" />
              Download Summary (.HTML / Print PDF)
            </Button>
          </div>
        </Panel>
      </div>

      {/* Help Requests Queue */}
      <Panel className="overflow-hidden">
        <div className="px-4 py-3 border-b border-[#262834] bg-[#111114] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <LifeBuoy className="w-4 h-4 text-[#7C3AED]" />
            <h2 className="text-xs font-mono font-semibold uppercase tracking-wider">
              Player Help Requests ({openRequests.length} Open •{' '}
              {resolvedRequests.length} Resolved)
            </h2>
          </div>
        </div>

        <div className="divide-y divide-[#232530]">
          {helpRequests.length === 0 ? (
            <p className="py-8 text-center text-xs font-mono text-[#64748B]">
              No player help requests submitted yet.
            </p>
          ) : (
            helpRequests.map((req) => (
              <div
                key={req.id}
                className={`p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                  req.status === 'open' ? 'bg-[#191625]/40' : 'opacity-70'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                    <Badge
                      tone={req.status === 'open' ? 'amber' : 'emerald'}
                    >
                      {req.status}
                    </Badge>
                    <strong className="text-[#F1F5F9]">
                      {req.player_name}
                    </strong>
                    <span className="text-[#94A3B8]">{req.room}</span>
                    <span className="text-[#C084FC]">{req.category}</span>
                    <span className="text-[#64748B]">
                      {new Date(req.created_at).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="text-sm text-[#E2E8F0]">{req.message}</p>
                  {req.status === 'resolved' && req.admin_reply && (
                    <p className="text-xs font-mono text-[#10B981]">
                      Replied by {req.resolved_by}: &quot;{req.admin_reply}&quot;
                    </p>
                  )}
                </div>

                {req.status === 'open' && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                    <input
                      type="text"
                      maxLength={200}
                      value={replyDrafts[req.id] || ''}
                      onChange={(e) =>
                        setReplyDrafts((prev) => ({
                          ...prev,
                          [req.id]: e.target.value,
                        }))
                      }
                      placeholder="Optional direct reply..."
                      className="min-h-[40px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs text-[#F1F5F9] sm:w-56"
                    />
                    <Button
                      variant="success"
                      onClick={() =>
                        void onResolveHelp(req.id, replyDrafts[req.id] || '')
                      }
                    >
                      {replyDrafts[req.id]?.trim() ? (
                        <>
                          <Send className="w-3.5 h-3.5" /> Reply &amp; Resolve
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" /> Resolve
                        </>
                      )}
                    </Button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </Panel>

      {/* Confirmations */}
      {confirmKind && (
        <div className="fixed inset-0 z-50 bg-[#0A0A0C]/80 backdrop-blur-sm flex items-center justify-center p-4">
          <Panel className="max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-bold text-[#F1F5F9]">
              {confirmKind === 'restore'
                ? 'Restore Last Saved Snapshot?'
                : confirmKind === 'start-test'
                  ? 'Start Practice Test Mode?'
                  : 'Wipe All Test Mode Data?'}
            </h3>
            <p className="text-xs text-[#94A3B8]">
              {confirmKind === 'restore'
                ? 'Overwrites current match state with the last auto-saved snapshot (round, phase, timers, roles, scores, and code).'
                : confirmKind === 'start-test'
                  ? 'Creates isolated test bot accounts and launches a practice match flagged as test data.'
                  : 'Removes all test credentials, snapshots, broadcasts, and test logs and returns the live lobby to waiting state.'}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmKind(null)}>
                Cancel
              </Button>
              <Button
                variant={confirmKind === 'wipe-test' ? 'danger' : 'primary'}
                onClick={() => {
                  const k = confirmKind;
                  setConfirmKind(null);
                  if (k === 'restore') void onRestoreSnapshot();
                  else if (k === 'start-test') void onStartTestMode();
                  else void onWipeTestMode();
                }}
              >
                Confirm
              </Button>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
};
