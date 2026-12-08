import React, { useState } from 'react';
import {
  AlertOctagon,
  LogOut,
  Mic,
  MicOff,
  PauseOctagon,
  Play,
  SkipForward,
  StopCircle,
  Flag,
  Activity,
} from 'lucide-react';
import { ErgonsEmblem } from '../ErgonsEmblem';
import { Badge, Button } from '../ui';
import { AdminStateSnapshot } from '../../types';

interface AdminTopBarProps {
  adminName: string;
  accountType: 'admin' | 'super_admin';
  adminState: AdminStateSnapshot | null;
  onStartLobby: () => void;
  onStartMatch: () => void;
  onEmergencyPause: () => void;
  onResume: () => void;
  onEndRound: () => void;
  onEndEvent: () => void;
  onSignOut: () => void;
  hostMicActive?: boolean;
  hostMicListeners?: number;
  onToggleHostMic?: () => void;
}

export const AdminTopBar: React.FC<AdminTopBarProps> = ({
  adminName,
  accountType,
  adminState,
  onStartLobby,
  onStartMatch,
  onEmergencyPause,
  onResume,
  onEndRound,
  onEndEvent,
  onSignOut,
  hostMicActive = false,
  hostMicListeners = 0,
  onToggleHostMic,
}) => {
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    detail: string;
    danger?: boolean;
    onConfirm: () => void;
  } | null>(null);

  const onlinePlayers =
    adminState?.operatives.filter((o) => o.online).length ?? 0;
  const totalPlayers = adminState?.operatives.length ?? 0;
  const paused = Boolean(adminState?.paused);
  const health = adminState?.serverHealth;
  const mins = Math.floor((adminState?.timerRemaining ?? 0) / 60);
  const secs = (adminState?.timerRemaining ?? 0) % 60;
  const timerStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  const phaseLabel = (adminState?.phase || 'LOBBY')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-[#292936] bg-[#101017]/95 px-3 py-3 shadow-[0_8px_24px_rgba(0,0,0,0.12)] backdrop-blur-sm sm:px-5">
        <div className="mx-auto max-w-[1680px] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <ErgonsEmblem size="sm" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-display text-sm font-bold tracking-tight text-[#F1F5F9]">
                    {adminState?.eventName || 'Code Imposter'}
                  </span>
                  <Badge tone="purple">
                    {accountType === 'super_admin' ? 'Super admin' : 'Admin'}
                  </Badge>
                  <span className="text-xs text-[#A1A1B2]">{adminName}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#A1A1B2]">
                  <span>
                    Round{' '}
                    <strong className="text-[#F1F5F9]">
                      {adminState?.round ?? 1} of {adminState?.maxRounds ?? 3}
                    </strong>
                  </span>
                  <span className="text-[#555564]">/</span>
                  <span className="text-[#C4B5FD]">{phaseLabel}</span>
                  <span className="font-mono font-semibold tabular-nums text-[#F1F5F9]">
                    {timerStr}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#34D399]" />
                    {onlinePlayers} of {totalPlayers} players online
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {health && (
                <div
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                    health.status === 'DOWN'
                      ? 'border-[#EF4444]/40 bg-[#EF4444]/10 text-[#FCA5A5]'
                      : health.status === 'SLOW'
                        ? 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FCD34D]'
                        : 'border-[#10B981]/30 bg-[#10B981]/[0.07] text-[#6EE7B7]'
                  }`}
                  title={`Sockets: ${health.connectedSockets}, average response: ${health.avgResponseDelayMs}ms`}
                >
                  <Activity className="h-3.5 w-3.5" />
                  <span>Server {health.status.toLowerCase()}</span>
                  <span className="font-mono tabular-nums">
                    {health.avgResponseDelayMs} ms
                  </span>
                </div>
              )}

              <div
                className="rounded-lg border border-[#292936] bg-[#15151C] px-3 py-2 text-xs text-[#A1A1B2]"
                title={adminState?.adminsOnline.map((a) => a.name).join(', ')}
              >
                Admins online{' '}
                <strong className="text-[#F1F5F9]">
                  {adminState?.adminsOnline.length ?? 1}
                </strong>
              </div>

              {accountType === 'super_admin' && onToggleHostMic && (
                <button
                  type="button"
                  onClick={onToggleHostMic}
                  className={`inline-flex min-h-[40px] items-center gap-2 rounded-full border px-3.5 text-xs font-semibold transition-all cursor-pointer ${
                    hostMicActive
                      ? 'border-[#EF4444]/60 bg-[#EF4444]/15 text-[#FCA5A5] shadow-[0_0_20px_rgba(239,68,68,0.25)] animate-pulse'
                      : 'border-[#7C3AED]/50 bg-[#7C3AED]/15 text-[#E2E8F0] hover:bg-[#7C3AED]/30'
                  }`}
                  title="Broadcast live voice announcement to all participants"
                >
                  {hostMicActive ? (
                    <>
                      <Mic className="h-4 w-4 text-[#FCA5A5]" />
                      <span>ON AIR · {hostMicListeners} listening (Stop)</span>
                    </>
                  ) : (
                    <>
                      <MicOff className="h-4 w-4 text-[#C4B5FD]" />
                      <span>Broadcast Mic</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#292936] bg-[#15151C] px-3 text-sm text-[#A1A1B2] transition hover:border-[#EF4444]/50 hover:text-[#F1F5F9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A78BFA]"
                aria-label="Sign out"
              >
                <LogOut className="h-4 w-4" />
                <span>Sign out</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#24242E] pt-3">
            <span className="text-xs font-medium text-[#858597]">
              Match controls
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                onClick={onStartLobby}
                className="min-h-[40px] px-3"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Open lobby
              </Button>

              <Button
                variant="secondary"
                onClick={onStartMatch}
                className="min-h-[40px] px-3"
              >
                Start match now
              </Button>

              {paused ? (
                <Button
                  variant="success"
                  onClick={onResume}
                  className="min-h-[40px] px-3"
                >
                  <Play className="h-3.5 w-3.5" />
                  Resume game
                </Button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      title: 'Pause the event?',
                      detail:
                        'This freezes the timers, locks player editors, and shows a pause message to everyone.',
                      danger: true,
                      onConfirm: onEmergencyPause,
                    })
                  }
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 text-sm font-semibold text-[#FCA5A5] transition hover:bg-[#EF4444]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF4444]"
                >
                  <PauseOctagon className="h-4 w-4" />
                  Pause event
                </button>
              )}

              <Button
                variant="secondary"
                onClick={() =>
                  setConfirmAction({
                    title: 'End this round early?',
                    detail:
                      'The current tests will be evaluated and the round summary will open.',
                    danger: false,
                    onConfirm: onEndRound,
                  })
                }
                className="min-h-[40px] px-3"
              >
                <SkipForward className="h-3.5 w-3.5 text-[#C4B5FD]" />
                End round
              </Button>

              <Button
                variant="danger"
                onClick={() =>
                  setConfirmAction({
                    title: 'End the event now?',
                    detail:
                      'The match will stop and all roles will be revealed. You can then download the event report.',
                    danger: true,
                    onConfirm: onEndEvent,
                  })
                }
                className="min-h-[40px] px-3"
              >
                <StopCircle className="h-3.5 w-3.5" />
                End event
              </Button>
            </div>
          </div>
        </div>
      </header>

      {/* Confirmation Dialog */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A0A0C]/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md space-y-4 rounded-xl border border-[#343340] bg-[#15151C] p-5 shadow-2xl">
            <div className="flex items-center gap-2.5">
              {confirmAction.danger ? (
                <AlertOctagon className="w-5 h-5 text-[#EF4444] shrink-0" />
              ) : (
                <Flag className="w-5 h-5 text-[#7C3AED] shrink-0" />
              )}
              <h3 className="text-base font-bold text-[#F1F5F9]">
                {confirmAction.title}
              </h3>
            </div>
            <p className="text-sm leading-relaxed text-[#A1A1B2]">
              {confirmAction.detail}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmAction(null)}>
                Cancel
              </Button>
              <Button
                variant={confirmAction.danger ? 'danger' : 'primary'}
                onClick={() => {
                  const fn = confirmAction.onConfirm;
                  setConfirmAction(null);
                  fn();
                }}
              >
                Confirm
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
