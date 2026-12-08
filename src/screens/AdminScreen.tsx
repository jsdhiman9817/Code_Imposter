import React, { useCallback, useEffect, useState } from 'react';
import { Socket } from 'socket.io-client';
import {
  Activity,
  CheckCircle2,
  History,
  KeyRound,
  LifeBuoy,
  Megaphone,
  Monitor,
  Radio,
  Shield,
  SkipForward,
  Trophy,
  Users,
  XCircle,
} from 'lucide-react';
import {
  adminAdjustScore,
  adminBlockCredential,
  adminCreateCredentials,
  adminDeleteCredential,
  adminKickPlayer,
  adminMatchAction,
  adminResetCredential,
  adminResolveHelpRequest,
  adminRestoreLatestSnapshot,
  adminSendBroadcast,
  adminSetEventSchedule,
  adminStartTestMode,
  adminWarnPlayer,
  adminWipeTestMode,
  fetchPostEventReport,
} from '../lib/api';
import { AccountType, AdminStateSnapshot } from '../types';
import { HostVoiceBroadcaster } from '../lib/webrtcHostAudio';
import { Button } from '../components/ui';
import { AdminTopBar } from '../components/admin/AdminTopBar';
import { PlayersTab } from '../components/admin/PlayersTab';
import { PlayerDetailDrawer } from '../components/admin/PlayerDetailDrawer';
import { BroadcastTab } from '../components/admin/BroadcastTab';
import { IdManagerTab } from '../components/admin/IdManagerTab';
import { ScoresTab } from '../components/admin/ScoresTab';
import { ActivityLogTab } from '../components/admin/ActivityLogTab';
import { AdminManagementTab } from '../components/admin/AdminManagementTab';
import { MonitoringTab } from '../components/admin/MonitoringTab';
import { SafetyReportTools } from '../components/admin/SafetyReportTools';

interface AdminScreenProps {
  adminName: string;
  accountType: Extract<AccountType, 'admin' | 'super_admin'>;
  sessionToken: string;
  adminState: AdminStateSnapshot | null;
  socket: Socket | null;
  onRefreshState: () => Promise<void>;
  onSignOut: () => void;
}

type AdminTab =
  | 'players'
  | 'monitoring'
  | 'broadcast'
  | 'ids'
  | 'scores'
  | 'log'
  | 'safety'
  | 'admins';

export const AdminScreen: React.FC<AdminScreenProps> = ({
  adminName,
  accountType,
  sessionToken,
  adminState,
  socket,
  onRefreshState,
  onSignOut,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('players');
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    tone: 'ok' | 'err';
    msg: string;
  } | null>(null);
  const [hostMicActive, setHostMicActive] = useState(false);
  const [hostMicListeners, setHostMicListeners] = useState(0);
  const hostMicRef = React.useRef<HostVoiceBroadcaster | null>(null);

  const showToast = useCallback((tone: 'ok' | 'err', msg: string) => {
    setToast({ tone, msg });
    window.setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    if (accountType !== 'super_admin' || !socket) return;
    const broadcaster = new HostVoiceBroadcaster({
      socket,
      sessionToken,
      onListenerCountChange: (count) => setHostMicListeners(count),
    });
    hostMicRef.current = broadcaster;
    return () => {
      broadcaster.destroy();
      hostMicRef.current = null;
      setHostMicActive(false);
      setHostMicListeners(0);
    };
  }, [accountType, socket, sessionToken]);

  const handleToggleHostMic = useCallback(async () => {
    const b = hostMicRef.current;
    if (!b) return;
    if (hostMicActive) {
      b.stop();
      setHostMicActive(false);
      showToast('ok', 'Host mic broadcast stopped.');
    } else {
      try {
        await b.start();
        setHostMicActive(true);
        showToast('ok', 'Live voice broadcast started for all participants.');
      } catch (err) {
        showToast(
          'err',
          err instanceof Error ? err.message : 'Unable to access microphone.'
        );
      }
    }
  }, [hostMicActive, showToast]);

  useEffect(() => {
    if (!socket) return;
    const onServerToast = (p: { tone?: string; message?: string }) => {
      if (p?.message) {
        showToast(p.tone === 'error' ? 'err' : 'ok', p.message);
      }
    };
    socket.on('admin:toast', onServerToast);
    return () => {
      socket.off('admin:toast', onServerToast);
    };
  }, [socket]);

  useEffect(() => {
    socket?.emit('admin:focus_player', { playerId: selectedPlayerId });
  }, [selectedPlayerId, socket]);

  const operatives = adminState?.operatives || [];
  const selectedPlayer =
    operatives.find((op) => op.playerId === selectedPlayerId) || null;
  const openHelpCount =
    adminState?.helpRequests.filter((h) => h.status === 'open').length || 0;

  const navItems: {
    id: AdminTab;
    label: string;
    icon: React.FC<{ className?: string }>;
    badge?: number;
  }[] = [
    { id: 'players', label: 'Players', icon: Users },
    { id: 'monitoring', label: 'Monitoring', icon: Monitor },
    { id: 'broadcast', label: 'Broadcast', icon: Radio },
    { id: 'ids', label: 'IDs', icon: KeyRound },
    { id: 'scores', label: 'Scores', icon: Trophy },
    { id: 'log', label: 'Log', icon: Activity },
    {
      id: 'safety',
      label: 'Safety & Help',
      icon: LifeBuoy,
      badge: openHelpCount > 0 ? openHelpCount : undefined,
    },
    ...(accountType === 'super_admin'
      ? [{ id: 'admins' as const, label: 'Admins', icon: Shield }]
      : []),
  ];

  const handleApiError = (err: unknown) => {
    const msg = err instanceof Error ? err.message : 'Request failed';
    showToast('err', msg);
    void onRefreshState();
  };

  return (
    <div className="min-h-screen w-full bg-[#0A0A0C] text-[#F1F5F9] flex flex-col">
      <AdminTopBar
        adminName={adminName}
        accountType={accountType}
        adminState={adminState}
        onStartLobby={() => {
          if (socket?.connected) {
            socket.emit('admin:start_lobby_countdown');
          } else {
            void adminMatchAction(sessionToken, 'start_lobby_countdown').then(() =>
              onRefreshState()
            );
          }
          showToast('ok', 'Started 5s Lobby Countdown');
        }}
        onStartMatch={() => {
          if (socket?.connected) {
            socket.emit('admin:start_match');
          } else {
            void adminMatchAction(sessionToken, 'start_match').then(() =>
              onRefreshState()
            );
          }
          showToast('ok', 'Started Round 1 Match');
        }}
        onEmergencyPause={() => {
          if (socket?.connected) {
            socket.emit('admin:emergency_pause');
          } else {
            void adminMatchAction(sessionToken, 'emergency_pause').then(() =>
              onRefreshState()
            );
          }
          showToast('ok', 'Emergency pause active for all players');
        }}
        onResume={() => {
          if (socket?.connected) {
            socket.emit('admin:pause_resume');
          } else {
            void adminMatchAction(sessionToken, 'pause_resume').then(() =>
              onRefreshState()
            );
          }
          showToast('ok', 'Event resumed');
        }}
        onEndRound={() => {
          if (socket?.connected) {
            socket.emit('admin:end_round');
          } else {
            void adminMatchAction(sessionToken, 'end_round').then(() =>
              onRefreshState()
            );
          }
          showToast('ok', 'Ended round early');
        }}
        onEndEvent={() => {
          if (socket?.connected) {
            socket.emit('admin:end_event');
          } else {
            void adminMatchAction(sessionToken, 'end_event').then(() =>
              onRefreshState()
            );
          }
          showToast('ok', 'Event ended — Final Leaderboard shown');
        }}
        onSignOut={onSignOut}
        hostMicActive={hostMicActive}
        hostMicListeners={hostMicListeners}
        onToggleHostMic={() => void handleToggleHostMic()}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 max-w-md px-4 py-3 rounded-[8px] border shadow-2xl font-mono text-xs flex items-center gap-2 animate-phase-enter ${
            toast.tone === 'err'
              ? 'bg-[#1F1215] border-[#EF4444] text-[#EF4444]'
              : 'bg-[#121D19] border-[#10B981] text-[#10B981]'
          }`}
        >
          {toast.tone === 'err' ? (
            <XCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Mobile Top Nav Bar (< md) */}
      <nav
        aria-label="Admin tabs"
        className="md:hidden flex items-center gap-1.5 overflow-x-auto px-3 py-2 border-b border-[#262834] bg-[#111114]"
      >
        {navItems.map(({ id, label, icon: Icon, badge }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`shrink-0 min-h-[40px] px-3 rounded-[6px] border font-mono text-xs inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === id
                ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                : 'bg-[#16171C] border-[#262834] text-[#94A3B8]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
            {badge !== undefined && (
              <span className="px-1.5 py-0.2 rounded bg-[#F59E0B] text-[#050507] text-[10px] font-bold">
                {badge}
              </span>
            )}
          </button>
        ))}
      </nav>

      {/* Main Layout: Vertical Sidebar (Left) + Main Stage (Center) + Collapsible Player Drawer (Right) */}
      <div className="flex-1 flex flex-col md:flex-row min-h-0">
        {/* Desktop Left Sidebar */}
        <aside className="hidden md:flex w-52 shrink-0 flex-col border-r border-[#262834] bg-[#111114] p-3 space-y-1">
          {navItems.map(({ id, label, icon: Icon, badge }) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`w-full min-h-[42px] px-3 rounded-[6px] border font-mono text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                activeTab === id
                  ? 'bg-[#7C3AED]/15 border-[#7C3AED]/60 text-[#F1F5F9]'
                  : 'border-transparent text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#16171C]'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Icon className="w-4 h-4 text-[#7C3AED]" />
                {label}
              </span>
              {badge !== undefined && (
                <span className="px-1.5 py-0.5 rounded bg-[#F59E0B] text-[#050507] text-[10px] font-bold">
                  {badge}
                </span>
              )}
            </button>
          ))}
        </aside>

        <div className="flex-1 min-w-0 flex flex-col lg:flex-row min-h-0">
          {/* Main Workspace */}
          <main className="flex-1 min-w-0 p-4 sm:p-6 overflow-y-auto">
          {!adminState ? (
            <div className="p-8 text-center font-mono text-xs text-[#94A3B8]">
              Loading live event snapshot...
            </div>
          ) : (
            <div className="max-w-[1360px] mx-auto space-y-5">
              {/* Quick Meeting / Turn / Code Snapshot Controls Bar on Players tab */}
              {activeTab === 'players' && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-[8px] border border-[#262834] bg-[#111114]">
                  <span className="font-mono text-xs text-[#94A3B8]">
                    Live Match Phase Controls
                  </span>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      onClick={() => {
                        socket?.emit('admin:trigger_vote');
                        showToast('ok', 'Triggered Emergency Meeting');
                      }}
                    >
                      <Megaphone className="w-3.5 h-3.5 text-[#C084FC]" />
                      Trigger Meeting
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        socket?.emit('admin:select_speaker', {});
                        showToast('ok', 'Advanced Meeting turn');
                      }}
                    >
                      <SkipForward className="w-3.5 h-3.5 text-[#C084FC]" />
                      Next Speaker / Reveal
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        socket?.emit('admin:restore_snapshot');
                        showToast('ok', 'Restored Round starter code');
                      }}
                    >
                      <History className="w-3.5 h-3.5 text-[#EF4444]" />
                      Reset Starter Code
                    </Button>
                  </div>
                </div>
              )}

              {activeTab === 'players' && (
                <PlayersTab
                  operatives={operatives}
                  selectedPlayerId={selectedPlayerId}
                  onSelectPlayer={(op) => setSelectedPlayerId(op.playerId)}
                />
              )}

              {activeTab === 'broadcast' && (
                <BroadcastTab
                  operatives={operatives}
                  history={adminState.broadcasts || []}
                  onSend={async (payload) => {
                    try {
                      await adminSendBroadcast(sessionToken, payload);
                      showToast('ok', `Broadcast dispatched (${payload.duration}s)`);
                    } catch (err) {
                      handleApiError(err);
                    }
                  }}
                />
              )}

              {activeTab === 'monitoring' && (
                <MonitoringTab
                  sessionToken={sessionToken}
                  operatives={operatives}
                  auditLog={adminState?.auditLogs || []}
                  socket={socket}
                  onToast={showToast}
                />
              )}

              {activeTab === 'ids' && (
                <IdManagerTab
                  operatives={operatives}
                  eventValidFrom={adminState?.eventValidFrom || null}
                  onSetEventSchedule={async (validFrom) => {
                    try {
                      await adminSetEventSchedule(sessionToken, validFrom);
                      showToast(
                        'ok',
                        validFrom
                          ? `Participant IDs locked until ${new Date(validFrom).toLocaleString()}`
                          : 'Participant IDs unlocked immediately'
                      );
                      await onRefreshState();
                    } catch (err) {
                      handleApiError(err);
                    }
                  }}
                  onCreate={async (payload) => {
                    try {
                      const res = await adminCreateCredentials(
                        sessionToken,
                        payload
                      );
                      showToast(
                        'ok',
                        `Generated ${res.created.length} Access ID(s)`
                      );
                      return res.created;
                    } catch (err) {
                      handleApiError(err);
                      return [];
                    }
                  }}
                  onBlockToggle={async (op) => {
                    try {
                      const blocking = op.credentialStatus !== 'blocked';
                      await adminBlockCredential(
                        sessionToken,
                        op.playerId,
                        blocking,
                        op.version
                      );
                      showToast(
                        'ok',
                        blocking ? `Player blocked: ${op.name}` : `Unblocked ${op.name}`
                      );
                    } catch (err) {
                      handleApiError(err);
                    }
                  }}
                  onReset={async (op) => {
                    try {
                      await adminResetCredential(
                        sessionToken,
                        op.playerId,
                        op.version
                      );
                      showToast('ok', `Session reset for ${op.name}`);
                    } catch (err) {
                      handleApiError(err);
                    }
                  }}
                  onDelete={async (op) => {
                    try {
                      await adminDeleteCredential(
                        sessionToken,
                        op.playerId,
                        op.version
                      );
                      showToast('ok', `Credential deleted for ${op.name}`);
                    } catch (err) {
                      handleApiError(err);
                    }
                  }}
                />
              )}

              {activeTab === 'scores' && (
                <ScoresTab
                  operatives={operatives}
                  onAdjustScore={async (player, newPoints, reason) => {
                    try {
                      await adminAdjustScore(
                        sessionToken,
                        player.playerId,
                        newPoints,
                        reason,
                        player.version
                      );
                      showToast(
                        'ok',
                        `Adjusted ${player.name} to ${newPoints} pts`
                      );
                    } catch (err) {
                      handleApiError(err);
                    }
                  }}
                />
              )}

              {activeTab === 'log' && (
                <ActivityLogTab logs={adminState.auditLogs || []} />
              )}

              {activeTab === 'safety' && (
                <SafetyReportTools
                  health={adminState.serverHealth}
                  isTestMode={adminState.isTestMode}
                  helpRequests={adminState.helpRequests || []}
                  onRestoreSnapshot={async () => {
                    try {
                      await adminRestoreLatestSnapshot(sessionToken);
                      showToast('ok', 'Restored last auto-saved snapshot');
                    } catch (err) {
                      handleApiError(err);
                    }
                  }}
                  onStartTestMode={async () => {
                    try {
                      await adminStartTestMode(sessionToken);
                      showToast('ok', 'Test Mode started with 4 simulated bots');
                    } catch (err) {
                      handleApiError(err);
                    }
                  }}
                  onWipeTestMode={async () => {
                    try {
                      await adminWipeTestMode(sessionToken);
                      showToast('ok', 'Wiped isolated Test Mode data');
                    } catch (err) {
                      handleApiError(err);
                    }
                  }}
                  onResolveHelp={async (requestId, replyMessage) => {
                    try {
                      await adminResolveHelpRequest(
                        sessionToken,
                        requestId,
                        replyMessage
                      );
                      showToast('ok', 'Help request marked resolved');
                    } catch (err) {
                      handleApiError(err);
                    }
                  }}
                  onDownloadReportData={async () => {
                    return fetchPostEventReport(sessionToken);
                  }}
                />
              )}

              {activeTab === 'admins' && accountType === 'super_admin' && (
                <AdminManagementTab
                  sessionToken={sessionToken}
                  onToast={showToast}
                />
              )}
            </div>
          )}
        </main>

        {/* Right Collapsible Player Telemetry Drawer */}
        {activeTab === 'players' && (
          <PlayerDetailDrawer
            player={selectedPlayer}
            onClose={() => setSelectedPlayerId(null)}
            onWarn={async (player, reason) => {
              try {
                await adminWarnPlayer(
                  sessionToken,
                  player.playerId,
                  reason,
                  player.version
                );
                showToast('ok', `Warning issued to ${player.name}`);
              } catch (err) {
                handleApiError(err);
              }
            }}
            onKick={async (player) => {
              try {
                await adminKickPlayer(
                  sessionToken,
                  player.playerId,
                  player.version
                );
                showToast('ok', `Kicked ${player.name}`);
              } catch (err) {
                handleApiError(err);
              }
            }}
            onBlockToggle={async (player) => {
              try {
                const blocking = player.credentialStatus !== 'blocked';
                await adminBlockCredential(
                  sessionToken,
                  player.playerId,
                  blocking,
                  player.version
                );
                showToast(
                  'ok',
                  blocking
                    ? `Player blocked: ${player.name}`
                    : `Unblocked ${player.name}`
                );
              } catch (err) {
                handleApiError(err);
              }
            }}
            onResetSession={async (player) => {
              try {
                await adminResetCredential(
                  sessionToken,
                  player.playerId,
                  player.version
                );
                showToast('ok', `Session lock cleared for ${player.name}`);
              } catch (err) {
                handleApiError(err);
              }
            }}
          />
        )}
        </div>
      </div>
    </div>
  );
};
