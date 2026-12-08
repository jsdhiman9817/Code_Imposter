import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Eye,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  MonitorOff,
  Radio,
  Search,
  ShieldAlert,
  StopCircle,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  API_URL,
  ApiError,
  acquireMonitoringLock,
  fetchMonitoringStatus,
  heartbeatMonitoringSessionApi,
  releaseMonitoringSessionApi,
} from '../../lib/api';
import { ScreenMonitorViewer } from '../../lib/webrtcScreen';
import {
  AdminOperative,
  AuditLogEntry,
  MonitoringConnectionStatus,
  MonitoringNotification,
  MonitoringSessionRecord,
  MonitoringStatusSnapshot,
} from '../../types';
import { Badge, Button, Panel } from '../ui';

interface MonitoringTabProps {
  sessionToken: string;
  operatives: AdminOperative[];
  auditLog: AuditLogEntry[];
  socket: Socket | null;
  onToast: (tone: 'ok' | 'err', msg: string) => void;
}

type StatusFilter =
  | 'all'
  | 'available'
  | 'monitored'
  | 'not_started'
  | 'stopped';

export const MonitoringTab: React.FC<MonitoringTabProps> = ({
  sessionToken,
  operatives,
  auditLog,
  socket,
  onToast,
}) => {
  const [snapshot, setSnapshot] = useState<MonitoringStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');

  const [mySession, setMySession] = useState<MonitoringSessionRecord | null>(null);
  const [connectionStatus, setConnectionStatus] =
    useState<MonitoringConnectionStatus>('disconnected');
  const [usingTurn, setUsingTurn] = useState(false);
  const [busyParticipantId, setBusyParticipantId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<MonitoringNotification[]>([]);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const videoContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const viewerRef = useRef<ScreenMonitorViewer | null>(null);
  const mySessionRef = useRef<MonitoringSessionRecord | null>(null);
  const connectionStatusRef = useRef<MonitoringConnectionStatus>('disconnected');
  const onToastRef = useRef(onToast);
  const pushNotificationRef = useRef<(tone: MonitoringNotification['tone'], message: string) => void>(() => {});
  const refreshStatusRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    mySessionRef.current = mySession;
  }, [mySession]);

  useEffect(() => {
    connectionStatusRef.current = connectionStatus;
  }, [connectionStatus]);

  useEffect(() => {
    onToastRef.current = onToast;
  }, [onToast]);

  const pushNotification = useCallback(
    (tone: MonitoringNotification['tone'], message: string) => {
      const entry: MonitoringNotification = {
        id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        tone,
        message,
        timestamp: new Date().toTimeString().slice(0, 8),
      };
      setNotifications((prev) => [entry, ...prev].slice(0, 20));
    },
    []
  );

  const refreshStatus = useCallback(async () => {
    try {
      const data = await fetchMonitoringStatus(sessionToken);
      setSnapshot(data);
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, [sessionToken]);

  useEffect(() => {
    pushNotificationRef.current = pushNotification;
  }, [pushNotification]);

  useEffect(() => {
    refreshStatusRef.current = refreshStatus;
  }, [refreshStatus]);

  // Initial load + Socket.IO real-time updates
  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (!socket) return;

    const viewer = new ScreenMonitorViewer({
      socket,
      sessionToken,
      onStream: (stream) => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          if (stream) {
            videoRef.current.play().catch(() => {});
          }
        }
      },
      onStatusChange: (status, detail) => {
        setConnectionStatus(status);
        if (detail) {
          const tone =
            status === 'connected'
              ? 'success'
              : status === 'failed' || status === 'disconnected'
                ? 'warning'
                : 'info';
          pushNotificationRef.current(tone, detail);
        }
      },
      onRelayDetected: (relay) => setUsingTurn(relay),
    });
    viewerRef.current = viewer;

    const onStatusChanged = (
      payload: MonitoringStatusSnapshot & {
        notification?: { tone?: MonitoringNotification['tone']; message?: string } | null;
      }
    ) => {
      setSnapshot(payload);
      if (payload?.notification?.message) {
        pushNotificationRef.current(
          payload.notification.tone || 'info',
          payload.notification.message
        );
      }
    };

    const onSessionEnded = (payload: { sessionId?: string; reason?: string }) => {
      const current = mySessionRef.current;
      if (current && (!payload?.sessionId || payload.sessionId === current.id)) {
        viewer.stopViewing();
        setMySession(null);
        setConnectionStatus('disconnected');
        setUsingTurn(false);
        if (payload?.reason === 'participant_stopped') {
          const msg = 'Participant stopped screen sharing.';
          pushNotificationRef.current('warning', msg);
          onToastRef.current('err', msg);
        } else {
          pushNotificationRef.current('info', 'Monitoring stopped.');
        }
        void refreshStatusRef.current();
      }
    };

    socket.on('monitoring:status_changed', onStatusChanged);
    socket.on('monitoring:session_ended', onSessionEnded);

    return () => {
      socket.off('monitoring:status_changed', onStatusChanged);
      socket.off('monitoring:session_ended', onSessionEnded);
      viewer.destroy();
      viewerRef.current = null;
    };
  }, [socket, sessionToken]);

  // Lease heartbeat every 10s while monitoring is active
  useEffect(() => {
    if (!mySession?.id || !mySession.lease_token) return;
    const interval = window.setInterval(() => {
      const current = mySessionRef.current;
      if (!current?.id || !current.lease_token) return;
      void heartbeatMonitoringSessionApi(
        sessionToken,
        current.id,
        current.lease_token,
        connectionStatusRef.current
      ).catch(() => {
        viewerRef.current?.stopViewing();
        setMySession(null);
        setConnectionStatus('disconnected');
        pushNotification('warning', 'Monitoring lease expired.');
        void refreshStatus();
      });
    }, 10_000);
    return () => window.clearInterval(interval);
  }, [mySession?.id, mySession?.lease_token, sessionToken, pushNotification, refreshStatus]);

  // Cleanup on browser close / tab unload (keepalive fetch)
  useEffect(() => {
    const handleUnload = () => {
      const current = mySessionRef.current;
      if (!current?.id) return;
      fetch(`${API_URL}/api/monitoring/sessions/${current.id}`, {
        method: 'DELETE',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify(
          current.lease_token ? { leaseToken: current.lease_token } : {}
        ),
      }).catch(() => {});
    };
    window.addEventListener('beforeunload', handleUnload);
    return () => window.removeEventListener('beforeunload', handleUnload);
  }, [sessionToken]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleToggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      const container = videoContainerRef.current;
      const video = videoRef.current as (HTMLVideoElement & {
        webkitEnterFullscreen?: () => void;
      }) | null;
      if (container?.requestFullscreen) {
        await container.requestFullscreen();
      } else if (video?.webkitEnterFullscreen) {
        video.webkitEnterFullscreen();
      }
    } catch {
      // Browser blocked fullscreen
    }
  };

  const handleStartOrSwitch = async (op: AdminOperative) => {
    if (busyParticipantId) return;
    setBusyParticipantId(op.playerId);
    const isSwitch = Boolean(mySession && mySession.participant_id !== op.playerId);

    try {
      const res = await acquireMonitoringLock(
        sessionToken,
        op.playerId,
        isSwitch
      );
      if (res.ok && res.session) {
        setMySession(res.session);
        setUsingTurn(false);
        viewerRef.current?.startViewing(res.session.id, op.playerId);
        onToast('ok', `Monitoring ${op.name}`);
        await refreshStatus();
      }
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Unable to acquire monitoring lock.';
      pushNotification('error', msg);
      onToast('err', msg);
      await refreshStatus();
    } finally {
      setBusyParticipantId(null);
    }
  };

  const handleStopMonitoring = async () => {
    const current = mySession;
    if (!current) return;
    viewerRef.current?.stopViewing();
    setMySession(null);
    setConnectionStatus('disconnected');
    setUsingTurn(false);
    try {
      await releaseMonitoringSessionApi(
        sessionToken,
        current.id,
        current.lease_token
      );
      pushNotification('info', 'Monitoring stopped.');
      onToast('ok', 'Monitoring stopped.');
    } catch {
      // Lease may have already expired or been released
    } finally {
      await refreshStatus();
    }
  };

  const sessionByParticipant = useMemo(() => {
    const map = new Map<string, MonitoringSessionRecord>();
    for (const s of snapshot?.sessions || []) {
      map.set(s.participant_id, s);
    }
    return map;
  }, [snapshot]);

  const consentByParticipant = useMemo(() => {
    const map = new Map<string, 'not_started' | 'active' | 'stopped'>();
    for (const c of snapshot?.consents || []) {
      map.set(c.participant_id, c.share_state);
    }
    return map;
  }, [snapshot]);

  const enrichedOperatives = useMemo(() => {
    return operatives.map((op) => {
      const activeSession = sessionByParticipant.get(op.playerId) || null;
      const consentState =
        consentByParticipant.get(op.playerId) ||
        (op.screenSharing
          ? 'active'
          : op.screenShareState === 'stopped'
            ? 'stopped'
            : 'not_started');

      let cardStatus:
        | 'Available'
        | 'Being Monitored'
        | 'Screen Sharing Not Started'
        | 'Screen Sharing Stopped' = 'Screen Sharing Not Started';
      if (activeSession) {
        cardStatus = 'Being Monitored';
      } else if (consentState === 'active' || op.screenSharing) {
        cardStatus = 'Available';
      } else if (consentState === 'stopped') {
        cardStatus = 'Screen Sharing Stopped';
      }

      return {
        op,
        activeSession,
        consentState,
        cardStatus,
      };
    });
  }, [operatives, sessionByParticipant, consentByParticipant]);

  const metrics = useMemo(() => {
    const total = enrichedOperatives.length;
    const online = enrichedOperatives.filter((x) => x.op.online).length;
    const sharing = enrichedOperatives.filter(
      (x) => x.consentState === 'active' || x.op.screenSharing
    ).length;
    const available = enrichedOperatives.filter(
      (x) => x.cardStatus === 'Available'
    ).length;
    const monitored = enrichedOperatives.filter(
      (x) => x.cardStatus === 'Being Monitored'
    ).length;
    const activeSessions = snapshot?.active_count ?? monitored;
    const maxSessions = snapshot?.max_sessions ?? 3;
    return { total, online, sharing, available, monitored, activeSessions, maxSessions };
  }, [enrichedOperatives, snapshot]);

  const filteredOperatives = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedOperatives.filter(({ op, cardStatus }) => {
      if (filter === 'available' && cardStatus !== 'Available') return false;
      if (filter === 'monitored' && cardStatus !== 'Being Monitored') return false;
      if (filter === 'not_started' && cardStatus !== 'Screen Sharing Not Started')
        return false;
      if (filter === 'stopped' && cardStatus !== 'Screen Sharing Stopped')
        return false;
      if (!q) return true;
      return (
        op.name.toLowerCase().includes(q) ||
        op.playerId.toLowerCase().includes(q) ||
        op.batchRoom.toLowerCase().includes(q)
      );
    });
  }, [enrichedOperatives, filter, search]);

  const activeMonitoredOp = useMemo(() => {
    if (!mySession) return null;
    return operatives.find((o) => o.playerId === mySession.participant_id) || null;
  }, [mySession, operatives]);

  const antiCheatEvents = useMemo(() => {
    return auditLog
      .filter((e) =>
        /WARNING|ANTI|SCREEN|TAB|FULLSCREEN|FOCUS|PASTE/i.test(e.action + e.detail)
      )
      .slice(0, 8);
  }, [auditLog]);

  return (
    <div className="space-y-4">
      {/* Metrics Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'Total Participants', value: metrics.total, tone: 'text-[#F1F5F9]' },
          { label: 'Online', value: metrics.online, tone: 'text-[#34D399]' },
          { label: 'Screen Sharing', value: metrics.sharing, tone: 'text-[#C4B5FD]' },
          { label: 'Available', value: metrics.available, tone: 'text-[#6EE7B7]' },
          { label: 'Being Monitored', value: metrics.monitored, tone: 'text-[#FBBF24]' },
          {
            label: 'Active Slots',
            value: `${metrics.activeSessions} / ${metrics.maxSessions}`,
            tone:
              metrics.activeSessions >= metrics.maxSessions
                ? 'text-[#FCA5A5]'
                : 'text-[#A78BFA]',
          },
        ].map((m) => (
          <Panel key={m.label} className="p-3.5">
            <p className="text-[11px] font-medium text-[#858597]">{m.label}</p>
            <p className={`mt-1 font-mono text-xl font-bold tabular-nums ${m.tone}`}>
              {m.value}
            </p>
          </Panel>
        ))}
      </div>

      {/* Live Screen Viewer + Real-Time Notifications */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Panel className="overflow-hidden lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#242530] bg-[#101017] px-4 py-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#7C3AED]/15 text-[#C4B5FD]">
                <Monitor className="h-4 w-4" />
              </span>
              <div>
                <h2 className="font-display text-sm font-semibold text-[#F1F5F9]">
                  {activeMonitoredOp
                    ? `Live Screen: ${activeMonitoredOp.name}`
                    : 'Live Screen Viewer'}
                </h2>
                <p className="font-mono text-[11px] text-[#858597]">
                  {mySession
                    ? `Session ${mySession.id.slice(0, 8)} · ${
                        usingTurn ? 'TURN Relay' : 'Direct P2P'
                      }`
                    : 'Select an available participant below to start WebRTC stream'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {mySession && (
                <Badge
                  tone={
                    connectionStatus === 'connected'
                      ? 'emerald'
                      : connectionStatus === 'connecting'
                        ? 'purple'
                        : connectionStatus === 'failed'
                          ? 'crimson'
                          : 'amber'
                  }
                >
                  {connectionStatus === 'connected' ? (
                    <Wifi className="h-3 w-3" />
                  ) : (
                    <WifiOff className="h-3 w-3" />
                  )}
                  <span className="capitalize">{connectionStatus}</span>
                </Badge>
              )}
              {mySession && (
                <Button
                  variant="secondary"
                  className="px-3 py-1.5 text-xs"
                  onClick={() => void handleToggleFullscreen()}
                >
                  {isFullscreen ? (
                    <Minimize2 className="h-3.5 w-3.5" />
                  ) : (
                    <Maximize2 className="h-3.5 w-3.5" />
                  )}
                  <span>{isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
                </Button>
              )}
              {mySession && (
                <Button
                  variant="danger"
                  className="px-3 py-1.5 text-xs"
                  onClick={() => void handleStopMonitoring()}
                >
                  <StopCircle className="h-3.5 w-3.5" />
                  <span>Stop Monitoring</span>
                </Button>
              )}
            </div>
          </div>

          <div
            ref={videoContainerRef}
            className="relative flex aspect-video w-full items-center justify-center bg-[#07070A]"
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              onDoubleClick={() => void handleToggleFullscreen()}
              className={`h-full w-full object-contain ${
                mySession ? 'block' : 'hidden'
              }`}
            />
            {!mySession && (
              <div className="flex flex-col items-center gap-2 px-6 text-center text-[#858597]">
                <MonitorOff className="h-10 w-10 text-[#3F4152]" />
                <p className="text-sm font-medium text-[#C7C6D2]">
                  No active monitoring stream
                </p>
                <p className="max-w-md text-xs text-[#858597]">
                  Zero video is transmitted while participants are unmonitored.
                  Click <strong className="text-[#E2E8F0]">Monitor</strong> on any
                  available participant to acquire an exclusive lock and stream.
                </p>
              </div>
            )}
            {mySession && connectionStatus === 'connecting' && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#07070A]/70 backdrop-blur-xs">
                <div className="flex items-center gap-2 rounded-full border border-[#2E2F3D] bg-[#14151B] px-4 py-2 text-xs text-[#E2E8F0]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#A78BFA]" />
                  <span>Establishing WebRTC peer connection...</span>
                </div>
              </div>
            )}
            {mySession && connectionStatus === 'failed' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#07070A]/85 p-6 text-center backdrop-blur-xs">
                <WifiOff className="h-8 w-8 text-[#FCA5A5]" />
                <p className="text-sm font-medium text-[#FCA5A5]">
                  WebRTC connection failed
                </p>
                <p className="max-w-md text-xs text-[#94A3B8]">
                  Direct peer-to-peer failed across networks/NAT. Retry on the same network or configure TURN credentials in server/.env.
                </p>
                <Button
                  variant="primary"
                  className="px-4 py-1.5 text-xs"
                  onClick={() => {
                    if (mySession) {
                      viewerRef.current?.startViewing(mySession.id, mySession.participant_id);
                    }
                  }}
                >
                  Retry Connection
                </Button>
              </div>
            )}
          </div>
        </Panel>

        {/* Notifications + Anti-Cheat Signals */}
        <div className="flex flex-col gap-4 lg:col-span-4">
          <Panel className="flex flex-1 flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#242530] bg-[#101017] px-4 py-3">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-[#A78BFA]" />
                <h3 className="font-display text-sm font-semibold text-[#F1F5F9]">
                  Monitoring Notifications
                </h3>
              </div>
              <Badge tone="neutral">{notifications.length}</Badge>
            </div>
            <div className="max-h-56 flex-1 space-y-2 overflow-y-auto p-3">
              {notifications.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#858597]">
                  Confirmed monitoring events will appear here in real time.
                </p>
              ) : (
                notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`rounded-xl border px-3 py-2 text-xs ${
                      n.tone === 'error'
                        ? 'border-[#EF4444]/30 bg-[#EF4444]/10 text-[#FCA5A5]'
                        : n.tone === 'warning'
                          ? 'border-[#F59E0B]/30 bg-[#F59E0B]/10 text-[#FDE68A]'
                          : n.tone === 'success'
                            ? 'border-[#10B981]/30 bg-[#10B981]/10 text-[#A7F3D0]'
                            : 'border-[#2B2C3A] bg-[#101017] text-[#CBD5E1]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{n.message}</span>
                      <span className="shrink-0 font-mono text-[10px] opacity-70">
                        {n.timestamp}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Panel>

          <Panel className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#242530] bg-[#101017] px-4 py-2.5">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-[#FBBF24]" />
                <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-[#F1F5F9]">
                  Anti-Cheat Signals
                </h3>
              </div>
              <span className="text-[10px] text-[#858597]">Advisory only</span>
            </div>
            <div className="max-h-40 space-y-1.5 overflow-y-auto p-3">
              {antiCheatEvents.length === 0 ? (
                <p className="py-3 text-center text-xs text-[#858597]">
                  No suspicious signals logged yet.
                </p>
              ) : (
                antiCheatEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-[#242530] bg-[#0F1016] px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="text-[#E2E8F0]">
                      <strong className="text-[#FBBF24]">{ev.target}</strong>:{' '}
                      {ev.detail}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-[#858597]">
                      {ev.timestamp}
                    </span>
                  </div>
                ))
              )}
            </div>
          </Panel>
        </div>
      </div>

      {/* Search + Filter Bar */}
      <Panel className="p-3.5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#858597]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search participant name, ID, or room..."
              className="w-full rounded-xl border border-[#2C2D3A] bg-[#0F1016] py-2 pl-9 pr-3 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:border-[#7C3AED] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'available', label: 'Available' },
                { id: 'monitored', label: 'Being Monitored' },
                { id: 'not_started', label: 'Not Started' },
                { id: 'stopped', label: 'Stopped' },
              ] as { id: StatusFilter; label: string }[]
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  filter === f.id
                    ? 'bg-[#7C3AED] text-white'
                    : 'border border-[#2C2D3A] bg-[#14151B] text-[#A1A1B2] hover:text-[#F1F5F9]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </Panel>

      {/* Participant Grid */}
      {loading ? (
        <Panel className="flex items-center justify-center p-10 text-xs text-[#858597]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#A78BFA]" />
          Loading monitoring status...
        </Panel>
      ) : filteredOperatives.length === 0 ? (
        <Panel className="p-10 text-center text-xs text-[#858597]">
          No participants match the current search or filter.
        </Panel>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredOperatives.map(({ op, activeSession, cardStatus }) => {
            const isMine =
              Boolean(mySession) && mySession?.participant_id === op.playerId;
            const isMonitoredByOther =
              Boolean(activeSession) && !isMine;
            const canMonitor = cardStatus === 'Available' && !isMine;

            return (
              <Panel
                key={op.playerId}
                className={`flex flex-col justify-between gap-3 p-4 transition-all ${
                  isMine
                    ? 'border-[#7C3AED] bg-[#7C3AED]/[0.08]'
                    : 'hover:border-[#3A3C4E]'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            op.online ? 'bg-[#34D399]' : 'bg-[#475569]'
                          }`}
                        />
                        <h4 className="truncate font-display text-sm font-semibold text-[#F1F5F9]">
                          {op.name}
                        </h4>
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-[#858597]">
                        ID: {op.playerId.slice(0, 8)} · Room {op.batchRoom}
                      </p>
                    </div>
                    {op.warnings > 0 && (
                      <Badge tone="amber">
                        <AlertTriangle className="h-3 w-3" />
                        <span>{op.warnings}</span>
                      </Badge>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      tone={
                        cardStatus === 'Available'
                          ? 'emerald'
                          : cardStatus === 'Being Monitored'
                            ? 'purple'
                            : cardStatus === 'Screen Sharing Stopped'
                              ? 'crimson'
                              : 'neutral'
                      }
                    >
                      {cardStatus === 'Available' && (
                        <CheckCircle2 className="h-3 w-3" />
                      )}
                      {cardStatus === 'Being Monitored' && (
                        <Radio className="h-3 w-3 animate-pulse" />
                      )}
                      <span>{cardStatus}</span>
                    </Badge>

                    {activeSession && (
                      <Badge tone="neutral">
                        <Activity className="h-3 w-3" />
                        <span className="capitalize">
                          {isMine
                            ? connectionStatus
                            : activeSession.connection_status}
                        </span>
                      </Badge>
                    )}
                  </div>

                  {activeSession && (
                    <p className="text-[11px] text-[#C4B5FD]">
                      Assigned Admin:{' '}
                      <strong>{activeSession.admin_name || 'Admin'}</strong>
                    </p>
                  )}
                </div>

                <div className="pt-1">
                  {isMine ? (
                    <Button
                      variant="danger"
                      className="w-full px-3 py-1.5 text-xs"
                      onClick={() => void handleStopMonitoring()}
                    >
                      <StopCircle className="h-3.5 w-3.5" />
                      <span>Stop Monitoring</span>
                    </Button>
                  ) : (
                    <Button
                      variant={canMonitor ? 'primary' : 'secondary'}
                      className="w-full px-3 py-1.5 text-xs"
                      disabled={
                        busyParticipantId === op.playerId ||
                        (!canMonitor && !isMonitoredByOther)
                      }
                      onClick={() => void handleStartOrSwitch(op)}
                    >
                      {busyParticipantId === op.playerId ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {mySession ? 'Switch Here' : 'Monitor Screen'}
                      </span>
                    </Button>
                  )}
                </div>
              </Panel>
            );
          })}
        </div>
      )}
    </div>
  );
};
