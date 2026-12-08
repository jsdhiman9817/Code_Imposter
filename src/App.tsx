import { useCallback, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { AlertTriangle, ShieldAlert } from 'lucide-react';
import {
  API_URL,
  ApiError,
  apiLogin,
  fetchAdminState,
  fetchRoomState,
  heartbeatParticipantScreenConsent,
  LoginResponse,
  setParticipantScreenConsent,
} from './lib/api';
import { soundEngine } from './lib/sound';
import { ScreenMonitorSender } from './lib/webrtcScreen';
import { HostVoiceListener } from './lib/webrtcHostAudio';
import {
  AccountType,
  ActivityEvent,
  AdminStateSnapshot,
  BroadcastAlert,
  HelpReplyNotice,
  PublicRoomState,
  ScreenId,
  ServerPhase,
} from './types';
import { BroadcastBanner } from './components/BroadcastBanner';
import { HelpModalButton } from './components/HelpModalButton';
import {
  EmergencyPauseOverlay,
  TestModeBanner,
} from './components/TestModeBanner';
import { LoginScreen } from './screens/LoginScreen';
import { LobbyScreen } from './screens/LobbyScreen';
import { ScreenConsentScreen } from './screens/ScreenConsentScreen';
import { RoleRevealOverlay } from './screens/RoleRevealOverlay';
import { ArenaScreen } from './screens/ArenaScreen';
import { MeetingScreen } from './screens/MeetingScreen';
import { RoundResultsScreen } from './screens/RoundResultsScreen';
import { LeaderboardScreen } from './screens/LeaderboardScreen';
import { AdminScreen } from './screens/AdminScreen';
import { NotFoundScreen } from './screens/NotFoundScreen';

function phaseToScreen(phase: ServerPhase): ScreenId {
  if (phase === 'LOBBY') return 'lobby';
  if (phase === 'ROLE_REVEAL') return 'role-reveal';
  if (
    phase === 'MEETING' ||
    phase === 'MEETING_SUSPENSE' ||
    phase === 'MEETING_TURN_REVEAL'
  ) {
    return 'meeting';
  }
  if (phase === 'ROUND_RESULTS') return 'round-results';
  if (phase === 'LEADERBOARD') return 'leaderboard';
  return 'arena';
}

export function App() {
  const initialWantsAdmin =
    typeof window !== 'undefined' &&
    window.location.pathname.startsWith('/admin');

  const [screen, setScreen] = useState<ScreenId>('login');
  const [playerId, setPlayerId] = useState<string>('');
  const [userName, setUserName] = useState<string>('');
  const [sessionToken, setSessionToken] = useState<string | null>(
    () => localStorage.getItem('cm_session_token')
  );
  const [accountType, setAccountType] = useState<AccountType | null>(null);

  const [roomState, setRoomState] = useState<PublicRoomState | null>(null);
  const [adminState, setAdminState] = useState<AdminStateSnapshot | null>(null);
  const [typingCodes, setTypingCodes] = useState<string[]>([]);
  const [muted, setMuted] = useState<boolean>(
    () => localStorage.getItem('cm_muted') === '1'
  );
  const [activeBroadcast, setActiveBroadcast] = useState<BroadcastAlert | null>(
    null
  );
  const [helpReply, setHelpReply] = useState<HelpReplyNotice | null>(null);
  const [warningModal, setWarningModal] = useState<{
    reason: string;
    warnings: number;
  } | null>(null);
  const [disqualifiedReason, setDisqualifiedReason] = useState<string | null>(
    null
  );
  const [kickedMessage, setKickedMessage] = useState<string | null>(null);
  const [isReconnecting, setIsReconnecting] = useState<boolean>(() =>
    Boolean(localStorage.getItem('cm_session_token'))
  );
  const [screenCaptureActive, setScreenCaptureActive] = useState(false);
  const [screenConsentStarting, setScreenConsentStarting] = useState(false);
  const [screenConsentError, setScreenConsentError] = useState('');
  const [activelyMonitoredBy, setActivelyMonitoredBy] = useState<string | null>(null);
  const [hostMicLive, setHostMicLive] = useState<{ active: boolean; hostName: string }>({
    active: false,
    hostName: 'Super Admin',
  });

  const socketRef = useRef<Socket | null>(null);
  const [socketState, setSocketState] = useState<Socket | null>(null);
  const screenCaptureStreamRef = useRef<MediaStream | null>(null);
  const screenMonitorSenderRef = useRef<ScreenMonitorSender | null>(null);
  const hostVoiceListenerRef = useRef<HostVoiceListener | null>(null);
  const screenCaptureReadyRef = useRef(false);
  const screenConsentRegisteredRef = useRef(false);
  const consentHeartbeatInFlightRef = useRef(false);
  const roleRevealDoneRef = useRef<boolean>(false);
  const lastMatchEpochRef = useRef<number>(1);
  const lastPhaseRef = useRef<ServerPhase | null>(null);
  const latestRoomStateRef = useRef<PublicRoomState | null>(null);
  const forcedNotFoundRef = useRef<boolean>(false);

  useEffect(() => {
    soundEngine.setMuted(muted);
    localStorage.setItem('cm_muted', muted ? '1' : '0');
    hostVoiceListenerRef.current?.setMuted(muted);
  }, [muted]);

  useEffect(() => {
    if (accountType !== 'participant' || !screenCaptureActive) return;
    const tryAutoFullscreen = () => {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        document.documentElement
          .requestFullscreen({ navigationUI: 'hide' })
          .catch(() => {});
      }
    };
    window.addEventListener('click', tryAutoFullscreen, { capture: true });
    window.addEventListener('touchend', tryAutoFullscreen, { capture: true, passive: true });
    window.addEventListener('keydown', tryAutoFullscreen, { capture: true });
    return () => {
      window.removeEventListener('click', tryAutoFullscreen, { capture: true });
      window.removeEventListener('touchend', tryAutoFullscreen, { capture: true });
      window.removeEventListener('keydown', tryAutoFullscreen, { capture: true });
    };
  }, [accountType, screenCaptureActive]);

  // Anti-cheat: detect tab switch / window blur and notify server immediately
  useEffect(() => {
    if (
      accountType !== 'participant' ||
      !screenCaptureActive ||
      screen === 'login' ||
      screen === 'screen-consent'
    ) {
      return;
    }
    let lastViolationAt = 0;
    const reportSwitch = (reason: string) => {
      const now = Date.now();
      if (now - lastViolationAt < 2500) return;
      lastViolationAt = now;
      const phase = latestRoomStateRef.current?.phase;
      if (phase === 'DEVELOPER_PHASE' || phase === 'BUG_PHASE') {
        socketRef.current?.emit('player:anti_cheat_violation', { reason });
      } else {
        setWarningModal({
          reason,
          warnings: latestRoomStateRef.current?.myWarnings ?? 1,
        });
      }
    };
    const onVisibility = () => {
      if (document.hidden) reportSwitch('tab_switch');
    };
    const onBlur = () => {
      reportSwitch('window_focus_lost');
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
    };
  }, [accountType, screenCaptureActive, screen]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => !prev);
  }, []);

  const stopScreenCapture = useCallback(
    async (returnToConsent: boolean, notifyServer: boolean) => {
      const stream = screenCaptureStreamRef.current;
      screenCaptureStreamRef.current = null;
      screenCaptureReadyRef.current = false;
      setScreenCaptureActive(false);
      setScreenConsentStarting(false);
      setActivelyMonitoredBy(null);
      screenMonitorSenderRef.current?.stopSession();

      if (stream) {
        socketRef.current?.emit('monitoring:share-status', { active: false });
        stream.getTracks().forEach((track) => {
          track.onended = null;
          track.stop();
        });
      }

      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen().catch(() => undefined);
      }

      let revokeFailed = false;
      if (
        notifyServer &&
        sessionToken &&
        stream &&
        screenConsentRegisteredRef.current
      ) {
        try {
          await setParticipantScreenConsent(sessionToken, false);
        } catch {
          revokeFailed = true;
        }
      }
      screenConsentRegisteredRef.current = false;

      if (returnToConsent) {
        setScreen('screen-consent');
        window.history.replaceState(null, '', '/screen-consent');
        setScreenConsentError(
          revokeFailed
            ? 'Sharing stopped on this device. The server could not be notified, so access will expire shortly.'
            : 'Screen sharing stopped. Share your entire screen again to continue.'
        );
      }
    },
    [sessionToken]
  );

  const handleStartScreenCapture = useCallback(async () => {
    if (!sessionToken || accountType !== 'participant') return;
    setScreenConsentStarting(true);
    setScreenConsentError('');

    let stream: MediaStream | null = null;
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new Error('Screen sharing requires a supported browser and a secure connection.');
      }

      // Enter fullscreen synchronously on the click gesture before the screen picker opens
      if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
        document.documentElement
          .requestFullscreen({ navigationUI: 'hide' })
          .catch(() => {});
      }

      const captureOptions: DisplayMediaStreamOptions & Record<string, unknown> = {
        video: {
          displaySurface: 'monitor',
          frameRate: { ideal: 15, max: 20 },
        },
        audio: false,
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'exclude',
        monitorTypeSurfaces: 'include',
        preferCurrentTab: false,
      };
      stream = await navigator.mediaDevices.getDisplayMedia(captureOptions);
      screenCaptureStreamRef.current = stream;

      if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
        await document.documentElement
          .requestFullscreen({ navigationUI: 'hide' })
          .catch(() => {});
      }

      const track = stream?.getVideoTracks()[0];
      if (!track) throw new Error('The browser did not provide a screen video track.');
      const displaySurface = track.getSettings().displaySurface;
      if (displaySurface && displaySurface !== 'monitor') {
        throw new Error('Choose “Entire Screen” in the browser picker, not a tab or window.');
      }

      track.onended = () => {
        void stopScreenCapture(true, true);
      };

      let consentRegistered = false;
      try {
        await setParticipantScreenConsent(sessionToken, true);
        consentRegistered = true;
      } catch (err) {
        if (
          !(err instanceof ApiError) ||
          err.message !== 'MONITORING_REQUIRES_SUPABASE_CONFIGURATION'
        ) {
          throw err;
        }
      }
      screenConsentRegisteredRef.current = consentRegistered;
      if (track.readyState !== 'live') {
        throw new Error('Screen sharing ended before setup finished. Please try again.');
      }

      screenCaptureReadyRef.current = true;
      setScreenCaptureActive(true);
      socketRef.current?.emit('monitoring:share-status', { active: true });
      setScreenConsentError('');

      const latest = latestRoomStateRef.current;
      const nextScreen =
        !latest || latest.phase === 'LOBBY'
          ? 'lobby'
          : latest.phase === 'ROLE_REVEAL' || !roleRevealDoneRef.current
            ? 'role-reveal'
            : phaseToScreen(latest.phase);
      setScreen(nextScreen);
      window.history.replaceState(
        null,
        '',
        nextScreen === 'lobby' || nextScreen === 'role-reveal'
          ? '/'
          : `/${nextScreen}`
      );
    } catch (err) {
      await stopScreenCapture(false, true);
      const message =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Screen sharing was canceled or denied. Try again and choose “Entire Screen”.'
          : err instanceof Error
            ? err.message
            : 'Unable to start screen sharing.';
      setScreenConsentError(message);
    } finally {
      setScreenConsentStarting(false);
    }
  }, [accountType, sessionToken, stopScreenCapture]);

  useEffect(() => {
    if (
      !screenCaptureActive ||
      !sessionToken ||
      !screenConsentRegisteredRef.current
    ) {
      return;
    }
    const heartbeat = window.setInterval(() => {
      if (consentHeartbeatInFlightRef.current) return;
      consentHeartbeatInFlightRef.current = true;
      void heartbeatParticipantScreenConsent(sessionToken)
        .catch(() => {
          void stopScreenCapture(true, true);
        })
        .finally(() => {
          consentHeartbeatInFlightRef.current = false;
        });
    }, 10_000);
    return () => window.clearInterval(heartbeat);
  }, [screenCaptureActive, sessionToken, stopScreenCapture]);

  // Reconnect using existing signed sessionToken
  useEffect(() => {
    const savedToken = localStorage.getItem('cm_session_token');
    if (!savedToken) {
      if (initialWantsAdmin) {
        forcedNotFoundRef.current = true;
        setScreen('not-found');
      } else if (window.location.pathname !== '/') {
        window.history.replaceState(null, '', '/');
      }
      setIsReconnecting(false);
      return;
    }

    apiLogin(undefined, savedToken)
      .then((resp) => {
        setPlayerId(resp.user.playerId);
        setUserName(resp.user.name);
        setSessionToken(resp.sessionToken);
        setAccountType(resp.accountType);
        roleRevealDoneRef.current = true;
        if (resp.accountType === 'admin' || resp.accountType === 'super_admin') {
          setScreen('admin');
          window.history.replaceState(null, '', '/admin');
        } else if (initialWantsAdmin) {
          // Participant manually visiting /admin sees plain Not Found
          forcedNotFoundRef.current = true;
          setScreen('not-found');
        } else {
          setScreen('screen-consent');
          window.history.replaceState(null, '', '/screen-consent');
        }
      })
      .catch((err) => {
        if (
          err instanceof ApiError &&
          [401, 403, 404, 409].includes(err.status)
        ) {
          localStorage.removeItem('cm_session_token');
          setSessionToken(null);
          if (initialWantsAdmin) {
            forcedNotFoundRef.current = true;
            setScreen('not-found');
          } else {
            setScreen('login');
            window.history.replaceState(null, '', '/');
          }
        }
      })
      .finally(() => {
        setIsReconnecting(false);
      });
  }, []);

  // Prevent unauthorized /admin navigation & handle popstate cleanly
  useEffect(() => {
    const handlePopState = () => {
      if (accountType === 'admin' || accountType === 'super_admin') {
        window.history.replaceState(null, '', '/admin');
        setScreen('admin');
        return;
      }
      if (accountType === 'participant' && !screenCaptureReadyRef.current) {
        window.history.replaceState(null, '', '/screen-consent');
        setScreen('screen-consent');
        return;
      }
      if (window.location.pathname.startsWith('/admin')) {
        forcedNotFoundRef.current = true;
        setScreen('not-found');
        return;
      }
      forcedNotFoundRef.current = false;
      if (screen === 'login' || screen === 'role-reveal') {
        window.history.replaceState(null, '', '/');
      } else {
        const targetPath = roomState
          ? `/${phaseToScreen(roomState.phase)}`
          : `/${screen}`;
        window.history.replaceState(null, '', targetPath);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [accountType, screen, roomState]);

  const handleRefreshAdminState = useCallback(async () => {
    if (!sessionToken) return;
    try {
      const snap = await fetchAdminState(sessionToken);
      setAdminState(snap);
    } catch {
      // Ignore refresh failure (handled by sign-out if expired)
    }
  }, [sessionToken]);

  // Immediately load admin snapshot over fast REST (so UI never hangs if WebSocket is slow/unavailable)
  useEffect(() => {
    if (
      !sessionToken ||
      (accountType !== 'admin' && accountType !== 'super_admin')
    ) {
      return;
    }
    void handleRefreshAdminState();
    const fallbackPoll = window.setInterval(() => {
      if (!socketRef.current?.connected) {
        void handleRefreshAdminState();
      }
    }, 2500);
    return () => window.clearInterval(fallbackPoll);
  }, [sessionToken, accountType, handleRefreshAdminState]);

  // Immediately load participant room state over fast REST (so UI never hangs on CONNECTING TO GAME ROOM...)
  useEffect(() => {
    if (!sessionToken || accountType !== 'participant') return;
    let cancelled = false;
    const syncRoomState = async () => {
      try {
        const nextState = await fetchRoomState(sessionToken);
        if (cancelled) return;
        setRoomState(nextState);
        latestRoomStateRef.current = nextState;
      } catch {
        // Non-fatal; socket will update when connected
      }
    };
    void syncRoomState();
    const fallbackPoll = window.setInterval(() => {
      if (!socketRef.current?.connected) {
        void syncRoomState();
      }
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(fallbackPoll);
    };
  }, [sessionToken, accountType]);

  // Connect Socket.IO once authenticated
  useEffect(() => {
    if (!sessionToken || !accountType) return;

    const sock = io(API_URL, {
      auth: { sessionToken },
      transports: ['websocket', 'polling'],
    });
    socketRef.current = sock;
    setSocketState(sock);

    if (accountType === 'participant') {
      screenMonitorSenderRef.current?.destroy();
      screenMonitorSenderRef.current = new ScreenMonitorSender({
        socket: sock,
        sessionToken,
        getStream: () => screenCaptureStreamRef.current,
        onMonitoringStateChange: (active, adminName) => {
          setActivelyMonitoredBy(active ? adminName || 'Admin' : null);
        },
      });
      hostVoiceListenerRef.current?.destroy();
      hostVoiceListenerRef.current = new HostVoiceListener({
        socket: sock,
        sessionToken,
        muted,
        onHostMicState: (active, hostName) => {
          setHostMicLive({ active, hostName: hostName || 'Super Admin' });
        },
      });
    }

    sock.on('connect', () => {
      if (screenCaptureReadyRef.current) {
        sock.emit('monitoring:share-status', { active: true });
      }
    });

    sock.on('connect_error', (err) => {
      if (
        err?.message?.includes('ADMIN_SESSION_EXPIRED') ||
        err?.message?.includes('INVALID_OR_EXPIRED_TOKEN')
      ) {
        localStorage.removeItem('cm_session_token');
        setSessionToken(null);
        setAccountType(null);
        void stopScreenCapture(false, true);
        setScreen('login');
        window.history.replaceState(null, '', '/');
      }
    });

    sock.on('room:state', (nextState: PublicRoomState) => {
      setRoomState(nextState);
      latestRoomStateRef.current = nextState;

      if (
        accountType === 'participant' &&
        nextState.status === 'finished' &&
        screenCaptureReadyRef.current
      ) {
        void stopScreenCapture(false, true);
      }

      if (
        lastPhaseRef.current &&
        lastPhaseRef.current !== nextState.phase &&
        accountType === 'participant'
      ) {
        soundEngine.playPhaseTransition();
      }
      lastPhaseRef.current = nextState.phase;

      if (accountType === 'participant' && !forcedNotFoundRef.current) {
        if (
          !screenCaptureReadyRef.current &&
          nextState.status !== 'finished'
        ) {
          setScreen('screen-consent');
          window.history.replaceState(null, '', '/screen-consent');
          return;
        }
        if (nextState.matchEpoch !== lastMatchEpochRef.current) {
          lastMatchEpochRef.current = nextState.matchEpoch;
          roleRevealDoneRef.current = false;
          if (nextState.phase === 'LOBBY') {
            setScreen('lobby');
            window.history.replaceState(null, '', '/lobby');
          } else {
            setScreen('role-reveal');
            window.history.replaceState(null, '', '/');
          }
          return;
        }

        if (nextState.phase === 'LOBBY') {
          roleRevealDoneRef.current = false;
          setScreen('lobby');
          window.history.replaceState(null, '', '/lobby');
          return;
        }

        if (
          nextState.phase === 'ROLE_REVEAL' ||
          (!roleRevealDoneRef.current && nextState.phase !== 'LEADERBOARD')
        ) {
          setScreen('role-reveal');
          window.history.replaceState(null, '', '/');
          return;
        }

        const targetScreen = phaseToScreen(nextState.phase);
        setScreen(targetScreen);
        window.history.replaceState(null, '', `/${targetScreen}`);
      }
    });

    sock.on(
      'room:tick',
      (tick: {
        timerRemaining: number;
        paused: boolean;
        emergencyPaused?: boolean;
        phase: ServerPhase;
        round: number;
        canCallMeeting?: boolean;
        typingCodes?: string[];
      }) => {
        if (
          lastPhaseRef.current &&
          lastPhaseRef.current !== tick.phase &&
          accountType === 'participant'
        ) {
          soundEngine.playPhaseTransition();
        }
        lastPhaseRef.current = tick.phase;

        if (Array.isArray(tick.typingCodes)) {
          setTypingCodes(tick.typingCodes);
        }

        setRoomState((prev) =>
          prev
            ? {
                ...prev,
                timerRemaining: tick.timerRemaining,
                paused: tick.paused,
                emergencyPaused:
                  typeof tick.emergencyPaused === 'boolean'
                    ? tick.emergencyPaused
                    : prev.emergencyPaused,
                phase: tick.phase,
                round: tick.round,
                canCallMeeting:
                  typeof tick.canCallMeeting === 'boolean'
                    ? tick.canCallMeeting
                    : prev.canCallMeeting,
              }
            : prev
        );
        setAdminState((prev) =>
          prev
            ? {
                ...prev,
                timerRemaining: tick.timerRemaining,
                paused: tick.paused,
                emergencyPaused:
                  typeof tick.emergencyPaused === 'boolean'
                    ? tick.emergencyPaused
                    : prev.emergencyPaused,
                phase: tick.phase,
                round: tick.round,
              }
            : prev
        );
      }
    );

    sock.on('activity:new', (ev: ActivityEvent) => {
      setRoomState((prev) => {
        if (!prev) return prev;
        if (prev.activityFeed.some((a) => a.id === ev.id)) return prev;
        return {
          ...prev,
          activityFeed: [ev, ...prev.activityFeed].slice(0, 40),
        };
      });
    });

    sock.on('admin:state', (snap: AdminStateSnapshot) => {
      setAdminState(snap);
    });

    sock.on('broadcast:alert', (alert: BroadcastAlert) => {
      setActiveBroadcast(alert);
    });

    sock.on('help:reply', (reply: HelpReplyNotice) => {
      setHelpReply(reply);
    });

    sock.on(
      'spotlight:typing',
      ({
        playerId: typerId,
        isTyping,
      }: {
        playerId: string;
        isTyping: boolean;
      }) => {
        setRoomState((prev) => {
          if (!prev || prev.meeting.activeSpeakerId !== typerId) {
            return prev;
          }
          return {
            ...prev,
            meeting: { ...prev.meeting, speakerTyping: isTyping },
          };
        });
      }
    );

    sock.on(
      'player:warning_modal',
      (payload: { reason: string; warnings: number }) => {
        setWarningModal(payload);
      }
    );

    sock.on('player:disqualified', (payload: { reason: string }) => {
      setDisqualifiedReason(payload.reason);
      localStorage.removeItem('cm_session_token');
      void stopScreenCapture(false, true);
    });

    sock.on('player:kicked', (payload: { message: string }) => {
      setKickedMessage(payload.message);
      localStorage.removeItem('cm_session_token');
      void stopScreenCapture(false, true);
    });

    return () => {
      screenMonitorSenderRef.current?.destroy();
      screenMonitorSenderRef.current = null;
      hostVoiceListenerRef.current?.destroy();
      hostVoiceListenerRef.current = null;
      sock.disconnect();
      socketRef.current = null;
      setSocketState(null);
    };
  }, [sessionToken, accountType, stopScreenCapture]);

  const handleAuthenticated = useCallback((resp: LoginResponse) => {
    localStorage.setItem('cm_session_token', resp.sessionToken);
    forcedNotFoundRef.current = false;
    setPlayerId(resp.user.playerId);
    setUserName(resp.user.name);
    setSessionToken(resp.sessionToken);
    setAccountType(resp.accountType);
    setDisqualifiedReason(null);
    setKickedMessage(null);

    if (resp.accountType === 'super_admin' || resp.accountType === 'admin') {
      roleRevealDoneRef.current = true;
      setScreen('admin');
      window.history.replaceState(null, '', '/admin');
    } else {
      roleRevealDoneRef.current = false;
      setScreen('screen-consent');
      window.history.replaceState(null, '', '/screen-consent');
    }
  }, []);

  const handleRoleRevealComplete = useCallback(() => {
    if (
      typeof document !== 'undefined' &&
      !document.fullscreenElement &&
      document.documentElement.requestFullscreen
    ) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
    roleRevealDoneRef.current = true;
    const latest = latestRoomStateRef.current;
    const target =
      latest && latest.phase !== 'ROLE_REVEAL'
        ? phaseToScreen(latest.phase)
        : 'arena';
    setScreen(target);
    window.history.replaceState(null, '', `/${target}`);
  }, []);

  const handleSignOut = useCallback(() => {
    if (sessionToken) {
      fetch(`${API_URL}/api/monitoring/sessions/mine`, {
        method: 'DELETE',
        keepalive: true,
        headers: { Authorization: `Bearer ${sessionToken}` },
      }).catch(() => {});
    }
    socketRef.current?.disconnect();
    void stopScreenCapture(false, true);
    localStorage.removeItem('cm_session_token');
    setSessionToken(null);
    setAccountType(null);
    setPlayerId('');
    setUserName('');
    setRoomState(null);
    latestRoomStateRef.current = null;
    lastPhaseRef.current = null;
    setAdminState(null);
    setDisqualifiedReason(null);
    setKickedMessage(null);
    forcedNotFoundRef.current = false;
    roleRevealDoneRef.current = false;
    setScreen('login');
    window.history.replaceState(null, '', '/');
  }, [stopScreenCapture]);

  if (screen === 'not-found') {
    return (
      <NotFoundScreen
        onBack={() => {
          forcedNotFoundRef.current = false;
          if (accountType === 'participant' && roomState) {
            const target = phaseToScreen(roomState.phase);
            setScreen(target);
            window.history.replaceState(null, '', `/${target}`);
          } else {
            setScreen('login');
            window.history.replaceState(null, '', '/');
          }
        }}
      />
    );
  }

  if (isReconnecting) {
    return (
      <div className="min-h-screen bg-[#0A0A0C] bg-room-canvas text-[#F1F5F9] flex items-center justify-center p-4">
        <div className="px-5 py-3 rounded-[8px] border border-[#262834] bg-[#16171C] font-mono text-xs text-[#94A3B8] flex items-center gap-3">
          <span className="h-2 w-2 rounded-full bg-[#7C3AED] animate-pulse" />
          <span>RESTORING SESSION...</span>
        </div>
      </div>
    );
  }

  if (disqualifiedReason || kickedMessage) {
    return (
      <div className="min-h-screen bg-[#0A0A0C] bg-room-canvas text-[#F1F5F9] flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-[8px] border border-[#EF4444] bg-[#16171C] p-6 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-[8px] bg-[#EF4444]/15 border border-[#EF4444]/50 flex items-center justify-center text-[#EF4444]">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="font-display text-xl font-bold text-[#EF4444]">
            {disqualifiedReason ? 'SESSION DISQUALIFIED' : 'SESSION TERMINATED'}
          </h1>
          <p className="font-mono text-xs text-[#94A3B8]">
            {disqualifiedReason
              ? `2/2 Anti-Cheat Violations (${disqualifiedReason}). Your credential has been locked.`
              : kickedMessage}
          </p>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full min-h-[44px] rounded-[6px] bg-[#111114] border border-[#262834] hover:border-[#7C3AED] font-mono text-xs text-[#F1F5F9] cursor-pointer"
          >
            RETURN TO LOGIN
          </button>
        </div>
      </div>
    );
  }

  const isTestActive = Boolean(
    accountType === 'admin' || accountType === 'super_admin'
      ? adminState?.isTestMode
      : roomState?.isTestMode
  );

  return (
    <div className="min-h-screen bg-[#0A0A0C] bg-room-canvas text-[#F1F5F9] overflow-x-hidden">
      <TestModeBanner active={isTestActive} />

      <BroadcastBanner
        alert={activeBroadcast}
        onDismiss={() => setActiveBroadcast(null)}
      />

      {accountType === 'participant' && (
        <EmergencyPauseOverlay visible={Boolean(roomState?.emergencyPaused)} />
      )}

      {warningModal && (
        <div className="fixed inset-0 z-50 bg-[#0A0A0C]/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-[8px] border border-[#F59E0B] bg-[#16171C] p-6 text-center space-y-4">
            <div className="w-12 h-12 mx-auto rounded-[8px] bg-[#F59E0B]/15 border border-[#F59E0B]/50 flex items-center justify-center text-[#F59E0B]">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="font-display text-lg font-bold text-[#F59E0B]">
              ANTI-CHEAT WARNING ({warningModal.warnings}/2)
            </h2>
            <p className="font-mono text-xs text-[#94A3B8]">
              Tab switch / focus loss detected ({warningModal.reason}). A second
              violation will automatically disqualify your session.
            </p>
            <button
              type="button"
              onClick={() => setWarningModal(null)}
              className="w-full min-h-[44px] rounded-[6px] bg-[#7C3AED] hover:bg-[#9333EA] font-mono text-xs font-semibold text-[#F1F5F9] cursor-pointer"
            >
              ACKNOWLEDGE &amp; RETURN
            </button>
          </div>
        </div>
      )}

      {accountType === 'participant' && hostMicLive.active && screen !== 'login' && (
        <div
          role="status"
          className="pointer-events-none fixed top-3 left-1/2 -translate-x-1/2 z-[75] flex items-center gap-2 rounded-full border border-[#EF4444]/50 bg-[#14151B]/95 px-4 py-1.5 text-xs font-semibold text-[#FCA5A5] shadow-[0_8px_24px_rgba(239,68,68,0.25)] backdrop-blur-md"
        >
          <span className="h-2 w-2 rounded-full bg-[#EF4444] animate-ping" />
          <span>
            Live Voice from {hostMicLive.hostName}
            {muted ? ' (Muted)' : ''}
          </span>
        </div>
      )}

      {accountType === 'participant' && screenCaptureActive && screen !== 'login' && screen !== 'screen-consent' && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed bottom-3 left-3 z-40 flex items-center gap-2 rounded-full border border-[#292936] bg-[#101017]/90 px-3 py-1.5 text-[11px] font-medium text-[#E2E8F0] shadow-[0_8px_24px_rgba(0,0,0,0.35)] backdrop-blur-md"
        >
          <span
            className={`h-2 w-2 rounded-full ${
              activelyMonitoredBy
                ? 'bg-[#7C3AED] animate-pulse'
                : 'bg-[#10B981]'
            }`}
          />
          <span>
            {activelyMonitoredBy
              ? `Live Monitored (${activelyMonitoredBy})`
              : 'Screen Shared'}
          </span>
        </div>
      )}

      {screen === 'login' && (
        <LoginScreen onAuthenticated={handleAuthenticated} />
      )}

      {screen === 'screen-consent' &&
        accountType === 'participant' &&
        sessionToken && (
          <ScreenConsentScreen
            userName={userName}
            error={screenConsentError}
            starting={screenConsentStarting}
            onStart={() => void handleStartScreenCapture()}
            onSignOut={handleSignOut}
          />
        )}

      {(screen === 'lobby' ||
        screen === 'role-reveal' ||
        screen === 'arena' ||
        screen === 'meeting' ||
        screen === 'round-results' ||
        screen === 'leaderboard') &&
        !roomState && (
          <div className="min-h-screen flex items-center justify-center p-4">
            <div className="px-5 py-3 rounded-[8px] border border-[#262834] bg-[#16171C] font-mono text-xs text-[#94A3B8] flex items-center gap-3">
              <span className="h-2 w-2 rounded-full bg-[#7C3AED] animate-pulse" />
              <span>CONNECTING TO GAME ROOM...</span>
            </div>
          </div>
        )}

      {screen === 'lobby' && roomState && (
        <LobbyScreen
          playerId={playerId}
          userName={userName}
          roomState={roomState}
          muted={muted}
          onToggleMute={handleToggleMute}
        />
      )}

      {screen === 'role-reveal' && roomState && (
        <RoleRevealOverlay
          role={roomState.myRole}
          userName={userName}
          muted={muted}
          onToggleMute={handleToggleMute}
          onComplete={handleRoleRevealComplete}
        />
      )}

      {screen === 'arena' && roomState && sessionToken && (
        <ArenaScreen
          playerId={playerId}
          sessionToken={sessionToken}
          roomState={roomState}
          socket={socketRef.current}
          muted={muted}
          onToggleMute={handleToggleMute}
          typingCodes={typingCodes}
        />
      )}

      {screen === 'meeting' && roomState && (
        <MeetingScreen
          playerId={playerId}
          roomState={roomState}
          socket={socketRef.current}
          muted={muted}
          onToggleMute={handleToggleMute}
        />
      )}

      {screen === 'round-results' && roomState && (
        <RoundResultsScreen
          playerId={playerId}
          roomState={roomState}
          muted={muted}
          onToggleMute={handleToggleMute}
        />
      )}

      {screen === 'leaderboard' && roomState && (
        <LeaderboardScreen
          roster={roomState.roster}
          myPlayerId={playerId}
          roundBadges={roomState.roundBadges}
          muted={muted}
          onToggleMute={handleToggleMute}
        />
      )}

      {accountType === 'participant' && roomState && (
        <HelpModalButton
          socket={socketRef.current}
          replyNotice={helpReply}
          onDismissReply={() => setHelpReply(null)}
        />
      )}

      {screen === 'admin' &&
        sessionToken &&
        (accountType === 'admin' || accountType === 'super_admin') && (
          <AdminScreen
            adminName={userName}
            accountType={accountType}
            sessionToken={sessionToken}
            adminState={adminState}
            socket={socketState}
            onRefreshState={handleRefreshAdminState}
            onSignOut={handleSignOut}
          />
        )}
    </div>
  );
}

export default App;
