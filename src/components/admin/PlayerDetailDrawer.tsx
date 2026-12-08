import React, { useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  MonitorUp,
  RotateCcw,
  UserX,
  X,
} from 'lucide-react';
import { AdminOperative } from '../../types';
import { Badge, Button, Panel } from '../ui';

interface PlayerDetailDrawerProps {
  player: AdminOperative | null;
  onClose: () => void;
  onWarn: (player: AdminOperative, reason: string) => Promise<void>;
  onKick: (player: AdminOperative) => Promise<void>;
  onBlockToggle: (player: AdminOperative) => Promise<void>;
  onResetSession: (player: AdminOperative) => Promise<void>;
}

export const PlayerDetailDrawer: React.FC<PlayerDetailDrawerProps> = ({
  player,
  onClose,
  onWarn,
  onKick,
  onBlockToggle,
  onResetSession,
}) => {
  const [warnReason, setWarnReason] = useState('Suspicious activity warning');
  const [confirmKind, setConfirmKind] = useState<'kick' | 'block' | 'reset' | null>(
    null
  );
  const [busy, setBusy] = useState(false);

  if (!player) return null;

  const isBlocked = player.credentialStatus === 'blocked';
  const roleTone =
    player.role === 'BUG'
      ? 'crimson'
      : player.role === 'DEBUGGER'
        ? 'amber'
        : 'emerald';

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      setConfirmKind(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="w-full lg:w-[360px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#262834] bg-[#111114] flex flex-col max-h-[80vh] lg:max-h-none overflow-y-auto animate-phase-enter">
      <div className="px-4 py-3 border-b border-[#262834] flex items-center justify-between gap-2 sticky top-0 bg-[#111114] z-10">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-[#858597]">
            Player details · Batch {player.batchRoom}
          </p>
          <h3 className="text-sm font-bold text-[#F1F5F9] truncate">
            {player.name}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded border border-[#262834] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
          aria-label="Close player drawer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 space-y-4">
        <Panel
          className={`p-3.5 ${
            player.screenSharing
              ? 'border-[#10B981]/30 bg-[#101A16]'
              : 'border-[#292936]'
          }`}
        >
          <div className="flex items-center gap-2 text-xs font-semibold">
            <MonitorUp
              className={`h-4 w-4 ${
                player.screenSharing ? 'text-[#6EE7B7]' : 'text-[#858597]'
              }`}
            />
            <span
              className={
                player.screenSharing ? 'text-[#A7F3D0]' : 'text-[#A1A1B2]'
              }
            >
              {player.screenSharing
                ? 'Screen sharing active'
                : 'Screen sharing off'}
            </span>
          </div>
          {player.screenSharing && player.screenSharingWarning && (
            <p className="mt-2 pl-6 text-[11px] leading-5 text-[#FCD34D]">
              {player.screenSharingWarning}
            </p>
          )}
          {player.screenSharing && (
            <p className="mt-2 pl-6 text-[11px] leading-5 text-[#94A3B8]">
              Closing an admin viewer will not stop the participant’s local capture.
            </p>
          )}
        </Panel>

        <Panel className="p-3.5 space-y-2 text-xs font-mono">
          <div className="flex items-center justify-between">
            <span className="text-[#94A3B8]">College</span>
            <span className="text-[#F1F5F9] truncate max-w-[180px]">
              {player.college || 'Unassigned'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#94A3B8]">Role</span>
            <Badge tone={roleTone}>{player.role}</Badge>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#94A3B8]">Total Score</span>
            <span className="text-[#10B981] font-bold">{player.points} pts</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#94A3B8]">Round scores</span>
            <span className="text-[#F1F5F9]">
              R1:{player.roundPoints?.[1] ?? 0} • R2:
              {player.roundPoints?.[2] ?? 0} • R3:{player.roundPoints?.[3] ?? 0}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#94A3B8]">Warnings</span>
            <span
              className={
                player.warnings >= 2
                  ? 'text-[#EF4444]'
                  : player.warnings === 1
                    ? 'text-[#F59E0B]'
                    : 'text-[#94A3B8]'
              }
            >
              {player.warnings} / 2
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#94A3B8]">Account status</span>
            <span className="text-[#C084FC]">
              v{player.version} • {player.credentialStatus}
            </span>
          </div>
        </Panel>

        {/* Live Editor Preview */}
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-[#A1A1B2]">
            Recent code activity
          </span>
          <pre className="p-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] font-mono text-[11px] text-[#E2E8F0] overflow-x-auto max-h-36 whitespace-pre">
            {player.codeSnippet || '// No code edits yet'}
          </pre>
        </div>

        {/* Manual Warn */}
        <Panel className="p-3.5 space-y-2.5">
          <label
            htmlFor="warn-reason-input"
            className="block text-[11px] font-mono uppercase text-[#F59E0B]"
          >
            Issue Manual Warning
          </label>
          <input
            id="warn-reason-input"
            type="text"
            value={warnReason}
            onChange={(e) => setWarnReason(e.target.value)}
            maxLength={100}
            className="w-full min-h-[38px] px-2.5 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs text-[#F1F5F9] focus:border-[#7C3AED] focus:outline-none"
          />
          <Button
            variant="secondary"
            disabled={busy || !warnReason.trim()}
            onClick={() => void runAction(() => onWarn(player, warnReason))}
            className="w-full text-[#F59E0B]"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B]" />
            Warn Player
          </Button>
        </Panel>

        {/* Kick, Block/Unblock, Reset */}
        <div className="grid grid-cols-1 gap-2">
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => setConfirmKind('reset')}
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#7C3AED]" />
            Reset Session Lock
          </Button>

          <Button
            variant="danger"
            disabled={busy || !player.online}
            onClick={() => setConfirmKind('kick')}
          >
            <UserX className="w-3.5 h-3.5" />
            Kick Active Socket
          </Button>

          <Button
            variant={isBlocked ? 'success' : 'danger'}
            disabled={busy}
            onClick={() => setConfirmKind('block')}
          >
            {isBlocked ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" />
                Unblock Credential
              </>
            ) : (
              <>
                <Ban className="w-3.5 h-3.5" />
                Block &amp; Disconnect
              </>
            )}
          </Button>
        </div>

        {/* Inline Confirmation */}
        {confirmKind && (
          <Panel className="p-3.5 border-[#EF4444]/60 space-y-2.5 bg-[#191215]">
            <p className="text-xs font-mono text-[#F1F5F9]">
              {confirmKind === 'kick'
                ? `Disconnect ${player.name} from the active match?`
                : confirmKind === 'block'
                  ? `${isBlocked ? 'Unblock' : 'Block and disconnect'} ${player.name}?`
                  : `Reset session lock for ${player.name}? Their role and score stay intact for re-entry.`}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => setConfirmKind(null)}
              >
                Cancel
              </Button>
              <Button
                variant={confirmKind === 'reset' ? 'primary' : 'danger'}
                disabled={busy}
                onClick={() =>
                  void runAction(() =>
                    confirmKind === 'kick'
                      ? onKick(player)
                      : confirmKind === 'block'
                        ? onBlockToggle(player)
                        : onResetSession(player)
                  )
                }
              >
                Confirm
              </Button>
            </div>
          </Panel>
        )}
      </div>
    </aside>
  );
};
