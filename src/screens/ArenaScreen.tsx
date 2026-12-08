import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { Socket } from 'socket.io-client';
import {
  Activity,
  AlertTriangle,
  Bug,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardX,
  Code2,
  Eye,
  EyeOff,
  FileText,
  Lock,
  Play,
  Search,
  ShieldAlert,
  Terminal,
  Users,
  XCircle,
} from 'lucide-react';
import { WS_URL } from '../lib/api';
import { runTestsInWebWorker } from '../workers/testRunner';
import { PublicRoomState, ServerPhase, UnitTestCase } from '../types';
import { ErgonsEmblem } from '../components/ErgonsEmblem';
import { CircularTimer } from '../components/CircularTimer';
import {
  AnonymousAvatar,
  Badge,
  Button,
  MuteToggleButton,
  Panel,
} from '../components/ui';

interface ArenaScreenProps {
  playerId: string;
  sessionToken: string;
  roomState: PublicRoomState;
  socket: Socket | null;
  muted: boolean;
  onToggleMute: () => void;
  typingCodes: string[];
}

interface RemoteCursor {
  clientId: number;
  line: number;
  color: string;
}

const CURSOR_PALETTE = ['#38BDF8', '#F472B6', '#34D399', '#FBBF24', '#A78BFA'];

const CRYPTIC_BUG_LINES = [
  'Something is wrong in the system...',
  'Checking file integrity...',
  'Hold tight. Someone is still inside.',
  'Anomalous write buffer detected...',
  'Isolating repository checksums...',
];

const PHASE_LABELS: Record<
  ServerPhase,
  { label: string; totalSeconds: number }
> = {
  LOBBY: { label: 'Lobby', totalSeconds: 180 },
  ROLE_REVEAL: { label: 'Role Briefing', totalSeconds: 4 },
  DEVELOPER_PHASE: { label: 'Developer Phase', totalSeconds: 180 },
  TIMES_UP: { label: "Time's Up", totalSeconds: 2 },
  BUG_PHASE: { label: 'Sabotage Window', totalSeconds: 120 },
  DEBUGGER_SCAN: { label: 'Debugger Scan', totalSeconds: 20 },
  CODE_RUN_RESULTS: { label: 'Code Verification', totalSeconds: 6 },
  MEETING: { label: 'Emergency Meeting', totalSeconds: 30 },
  MEETING_SUSPENSE: { label: 'Reveal Suspense', totalSeconds: 3 },
  MEETING_TURN_REVEAL: { label: 'Identity Reveal', totalSeconds: 4 },
  ROUND_RESULTS: { label: 'Round Summary', totalSeconds: 8 },
  LEADERBOARD: { label: 'Final Podium', totalSeconds: 30 },
};

function tokenizeJsLine(line: string): React.ReactNode {
  const trimmed = line.trim();
  if (
    trimmed.startsWith('//') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('/**')
  ) {
    return <span className="text-[#64748B] italic">{line}</span>;
  }

  const tokenRegex =
    /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:export|function|async|await|const|let|var|return|if|else|throw|new|typeof|try|catch|for|while|true|false|null|undefined)\b|\b(?:Math|Map|Date|Error|TypeError|Array|Promise|JSON|floor|max|min|ceil|now|get|set)\b|\b\d+(?:\.\d+)?\b|\/\/.*$)/g;

  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    let cls = 'text-[#E2E8F0]';
    if (token.startsWith('//')) {
      cls = 'text-[#64748B] italic';
    } else if (token.startsWith('"') || token.startsWith("'")) {
      cls = 'text-[#34D399]';
    } else if (
      /^(export|function|async|await|const|let|var|return|if|else|throw|new|typeof|try|catch|for|while)$/.test(
        token
      )
    ) {
      cls = 'text-[#C084FC]';
    } else if (/^(true|false|null|undefined)$/.test(token)) {
      cls = 'text-[#F59E0B]';
    } else if (
      /^(Math|Map|Date|Error|TypeError|Array|Promise|JSON|floor|max|min|ceil|now|get|set)$/.test(
        token
      )
    ) {
      cls = 'text-[#38BDF8]';
    } else if (/^\d/.test(token)) {
      cls = 'text-[#FBBF24]';
    }

    parts.push(
      <span key={`${match.index}-${token}`} className={cls}>
        {token}
      </span>
    );
    lastIndex = match.index + token.length;
  }

  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }

  return parts.length > 0 ? parts : ' ';
}

function applyTextDelta(yDoc: Y.Doc, yText: Y.Text, nextValue: string) {
  const prevValue = yText.toString();
  if (prevValue === nextValue) return;

  let start = 0;
  while (
    start < prevValue.length &&
    start < nextValue.length &&
    prevValue[start] === nextValue[start]
  ) {
    start++;
  }

  let prevEnd = prevValue.length;
  let nextEnd = nextValue.length;
  while (
    prevEnd > start &&
    nextEnd > start &&
    prevValue[prevEnd - 1] === nextValue[nextEnd - 1]
  ) {
    prevEnd--;
    nextEnd--;
  }

  yDoc.transact(() => {
    if (prevEnd > start) {
      yText.delete(start, prevEnd - start);
    }
    if (nextEnd > start) {
      yText.insert(start, nextValue.slice(start, nextEnd));
    }
  }, 'local-editor');
}

export const ArenaScreen: React.FC<ArenaScreenProps> = ({
  playerId,
  sessionToken,
  roomState,
  socket,
  muted,
  onToggleMute,
  typingCodes,
}) => {
  const {
    round,
    phase,
    timerRemaining,
    paused,
    myRole,
    myPoints,
    myBugCode,
    myBugChangesLeft,
    activityFeed,
    challenge,
    testSummary,
    debuggerScanUsedThisRound,
    roster,
  } = roomState;

  const [hideRole, setHideRole] = useState(false);
  const [yjsCode, setYjsCode] = useState(() => roomState.currentCode || '');
  const [bugLocalCode, setBugLocalCode] = useState('');
  const [localBugChangesLeft, setLocalBugChangesLeft] = useState(2);
  const [activeTab, setActiveTab] = useState<'code' | 'spec'>('code');
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [mobileActivityOpen, setMobileActivityOpen] = useState(false);
  const [isRunningTests, setIsRunningTests] = useState(false);
  const [localTestResults, setLocalTestResults] = useState<UnitTestCase[]>([]);
  const [clipboardWarning, setClipboardWarning] = useState(false);
  const [bugError, setBugError] = useState<string | null>(null);
  const [remoteCursors, setRemoteCursors] = useState<RemoteCursor[]>([]);
  const [docEpoch, setDocEpoch] = useState(0);
  const [crypticIndex, setCrypticIndex] = useState(0);

  // Debugger scan state
  const [selectedSuspectId, setSelectedSuspectId] = useState<string>(
    roster.find((r) => r.playerId !== playerId)?.playerId || ''
  );
  const [scanResult, setScanResult] = useState<{
    name: string;
    college: string;
    alignment: 'DEVELOPER' | 'BUG';
  } | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const yDocRef = useRef<Y.Doc | null>(null);
  const yTextRef = useRef<Y.Text | null>(null);
  const providerRef = useRef<WebsocketProvider | null>(null);
  const lastLineEmitAtRef = useRef<number>(0);

  // Connect Yjs for Developer Phase CRDT sync & Anonymous cursors
  useEffect(() => {
    const yDoc = new Y.Doc();
    const yText = yDoc.getText('monaco');
    const provider = new WebsocketProvider(
      `${WS_URL}/yjs`,
      roomState.roomName,
      yDoc,
      {
        params: { sessionToken },
        disableBc: true,
      }
    );

    const myColor =
      CURSOR_PALETTE[
        playerId
          .split('')
          .reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % CURSOR_PALETTE.length
      ];

    provider.awareness.setLocalStateField('user', {
      name: 'Anonymous',
      color: myColor,
      line: 1,
    });

    const handleTextUpdate = (
      _event: Y.YTextEvent,
      transaction: Y.Transaction
    ) => {
      const nextStr = yText.toString();
      const el = textareaRef.current;
      const selStart = el?.selectionStart ?? 0;
      const selEnd = el?.selectionEnd ?? 0;
      setYjsCode(nextStr);

      if (
        transaction.origin !== 'local-editor' &&
        el &&
        phase === 'DEVELOPER_PHASE'
      ) {
        requestAnimationFrame(() => {
          if (textareaRef.current) {
            textareaRef.current.selectionStart = Math.min(
              selStart,
              nextStr.length
            );
            textareaRef.current.selectionEnd = Math.min(selEnd, nextStr.length);
          }
        });
      }
    };

    const handleAwareness = () => {
      const cursors: RemoteCursor[] = [];
      provider.awareness.getStates().forEach((state, clientId) => {
        if (clientId === provider.awareness.clientID) return;
        const user = state?.user;
        if (user) {
          cursors.push({
            clientId,
            line: Number(user.line) || 1,
            color: user.color || '#38BDF8',
          });
        }
      });
      setRemoteCursors(cursors);
    };

    yText.observe(handleTextUpdate);
    provider.awareness.on('change', handleAwareness);

    yDocRef.current = yDoc;
    yTextRef.current = yText;
    providerRef.current = provider;

    return () => {
      yText.unobserve(handleTextUpdate);
      provider.awareness.off('change', handleAwareness);
      provider.destroy();
      yDoc.destroy();
    };
  }, [roomState.roomName, playerId, sessionToken, docEpoch]);

  // Listen for server Yjs resync / snapshot restore
  useEffect(() => {
    if (!socket) return;
    const onForceResync = () => {
      setDocEpoch((e) => e + 1);
    };
    const onSnapshotRestored = () => {
      setLocalTestResults([]);
    };
    socket.on('yjs:force_resync', onForceResync);
    socket.on('yjs:snapshot_restored', onSnapshotRestored);
    return () => {
      socket.off('yjs:force_resync', onForceResync);
      socket.off('yjs:snapshot_restored', onSnapshotRestored);
    };
  }, [socket]);

  // Keep isolated Bug buffer synced when entering BUG_PHASE
  useEffect(() => {
    if (phase === 'BUG_PHASE' && myRole === 'BUG') {
      if (myBugCode !== null) {
        setBugLocalCode((prev) => prev || myBugCode);
      } else {
        setBugLocalCode(yTextRef.current?.toString() || yjsCode);
      }
      setLocalBugChangesLeft(myBugChangesLeft);
    } else {
      setBugLocalCode('');
      setBugError(null);
    }
  }, [phase, myRole, myBugCode, myBugChangesLeft]);

  // Rotate cryptic lines during non-Bug waiting screen in BUG_PHASE
  useEffect(() => {
    if (phase !== 'BUG_PHASE' || myRole === 'BUG') return;
    const id = window.setInterval(() => {
      setCrypticIndex((prev) => (prev + 1) % CRYPTIC_BUG_LINES.length);
    }, 3200);
    return () => window.clearInterval(id);
  }, [phase, myRole]);

  // Reset per-round test cache & auto-run tests on CODE_RUN_RESULTS
  useEffect(() => {
    if (phase === 'DEVELOPER_PHASE') {
      setLocalTestResults([]);
      setScanResult(null);
      setActiveTab('code');
    }
    if (phase === 'DEBUGGER_SCAN') {
      setScanResult(null);
      const firstOther = roster.find((r) => r.playerId !== playerId);
      if (firstOther && !selectedSuspectId) {
        setSelectedSuspectId(firstOther.playerId);
      }
    }
    if (phase === 'CODE_RUN_RESULTS') {
      const t = window.setTimeout(() => {
        void executeTestsAndReport();
      }, 220);
      return () => window.clearTimeout(t);
    }
  }, [phase, round]);

  // Anti-cheat tab switch & fullscreen exit detection
  const wasFullscreenRef = useRef<boolean>(false);
  useEffect(() => {
    if (document.fullscreenElement) {
      wasFullscreenRef.current = true;
    }
    const onVisChange = () => {
      if (
        document.hidden &&
        (phase === 'DEVELOPER_PHASE' || phase === 'BUG_PHASE')
      ) {
        socket?.emit('player:anti_cheat_violation', {
          reason: 'tab_switch_visibility_loss',
        });
      }
    };
    const onFullscreenChange = () => {
      if (document.fullscreenElement) {
        wasFullscreenRef.current = true;
        return;
      }
      if (
        wasFullscreenRef.current &&
        (phase === 'DEVELOPER_PHASE' || phase === 'BUG_PHASE')
      ) {
        wasFullscreenRef.current = false;
        socket?.emit('player:anti_cheat_violation', {
          reason: 'fullscreen_exit',
        });
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisChange);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, [phase, socket]);

  const executeTestsAndReport = async () => {
    const codeToRun = yTextRef.current?.toString() || yjsCode;
    setTerminalOpen(true);
    setIsRunningTests(true);
    const results = await runTestsInWebWorker(codeToRun, challenge.tests, 3000);
    setLocalTestResults(results);
    setIsRunningTests(false);
    socket?.emit('player:test_results', { results });
  };

  const isBugEditing = phase === 'BUG_PHASE' && myRole === 'BUG';
  const displayedCode = isBugEditing
    ? bugLocalCode
    : yjsCode || roomState.currentCode || '';

  const isEditorLocked =
    timerRemaining <= 0 ||
    paused ||
    phase === 'TIMES_UP' ||
    (phase === 'BUG_PHASE' && myRole !== 'BUG') ||
    phase === 'DEBUGGER_SCAN' ||
    phase === 'CODE_RUN_RESULTS';

  const codeLines = useMemo(
    () => displayedCode.split('\n'),
    [displayedCode]
  );

  const handleCodeChange = (nextVal: string) => {
    if (isEditorLocked) return;

    if (isBugEditing) {
      const prevBugVal = bugLocalCode;
      setBugLocalCode(nextVal);
      socket?.emit(
        'bug:update_code',
        { code: nextVal },
        (res?: {
          ok?: boolean;
          changesLeft?: number;
          error?: string;
          code?: string;
        }) => {
          if (!res) return;
          if (res.ok) {
            setBugError(null);
            if (typeof res.changesLeft === 'number') {
              setLocalBugChangesLeft(res.changesLeft);
            }
          } else {
            setBugError(
              res.error || 'Change limit exceeded (max 2 small line edits).'
            );
            setBugLocalCode(typeof res.code === 'string' ? res.code : prevBugVal);
            window.setTimeout(() => setBugError(null), 2400);
          }
        }
      );
      return;
    }

    setYjsCode(nextVal);
    if (yDocRef.current && yTextRef.current) {
      applyTextDelta(yDocRef.current, yTextRef.current, nextVal);
    }

    const el = textareaRef.current;
    const line = el
      ? nextVal.slice(0, el.selectionStart).split('\n').length
      : 1;
    const now = Date.now();
    if (now - lastLineEmitAtRef.current > 950) {
      lastLineEmitAtRef.current = now;
      socket?.emit('editor:line_edit', { line });
    }
  };

  const updateCursorAwareness = (el: HTMLTextAreaElement) => {
    if (isBugEditing) return;
    const line = el.value.slice(0, el.selectionStart).split('\n').length;
    const prevUser = providerRef.current?.awareness.getLocalState()?.user || {};
    providerRef.current?.awareness.setLocalStateField('user', {
      ...prevUser,
      name: 'Anonymous',
      line,
    });
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isEditorLocked) return;
    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const updated =
        displayedCode.slice(0, start) + '  ' + displayedCode.slice(end);
      handleCodeChange(updated);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 2;
          textareaRef.current.selectionEnd = start + 2;
          updateCursorAwareness(textareaRef.current);
        }
      });
    }
  };

  const handleBlockedClipboard = (
    e: React.ClipboardEvent | React.MouseEvent
  ) => {
    e.preventDefault();
    setClipboardWarning(true);
    window.setTimeout(() => setClipboardWarning(false), 2200);
  };

  const handleScanSuspect = () => {
    if (!socket || !selectedSuspectId || debuggerScanUsedThisRound) return;
    socket.emit(
      'player:debugger_scan',
      { targetPlayerId: selectedSuspectId },
      (res: {
        error?: string;
        name?: string;
        college?: string;
        alignment?: 'DEVELOPER' | 'BUG';
      }) => {
        if (res && !res.error && res.name && res.alignment) {
          setScanResult({
            name: res.name,
            college: res.college || '',
            alignment: res.alignment,
          });
        }
      }
    );
  };

  const displayedResults: UnitTestCase[] =
    localTestResults.length > 0 ? localTestResults : testSummary.results;

  const passedCount =
    localTestResults.length > 0
      ? localTestResults.filter((r) => r.passed).length
      : testSummary.passedCount;
  const totalCount =
    localTestResults.length > 0
      ? localTestResults.length
      : testSummary.totalCount;

  const progressPct =
    totalCount > 0 ? Math.round((passedCount / totalCount) * 100) : 0;

  const phaseMeta = PHASE_LABELS[phase] || {
    label: phase,
    totalSeconds: 180,
  };

  const roleBadgeTone =
    myRole === 'BUG'
      ? 'crimson'
      : myRole === 'DEBUGGER'
        ? 'amber'
        : 'emerald';

  return (
    <div className="h-[100dvh] w-full flex flex-col overflow-hidden text-[#F1F5F9]">
      {/* TOP BAR */}
      <header className="shrink-0 min-h-[60px] px-3 sm:px-5 py-1.5 border-b border-[#262834] bg-[#111114]/95 backdrop-blur-sm flex items-center justify-between gap-2 z-20">
        {/* Left: Logo + Round / Phase */}
        <div className="flex items-center gap-2.5 min-w-0">
          <ErgonsEmblem size="sm" />
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-semibold tracking-tight text-[#F1F5F9] truncate">
              Round {round}:{' '}
              <span className="text-[#C084FC]">{phaseMeta.label}</span>
            </p>
            <p className="text-[10px] font-mono text-[#64748B] truncate">
              {challenge.filename}
            </p>
          </div>
        </div>

        {/* Center: Prominent Circular Timer */}
        <div className="flex items-center gap-2 shrink-0">
          <CircularTimer
            secondsLeft={timerRemaining}
            totalSeconds={phaseMeta.totalSeconds}
            paused={paused}
            size="md"
          />
          {paused && (
            <Badge tone="amber" className="hidden sm:inline-flex">
              PAUSED
            </Badge>
          )}
        </div>

        {/* Right: Own Score + Mute + Mobile Activity Drawer toggle */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="px-2.5 py-1.5 rounded-[8px] border border-[#262834] bg-[#16171C] font-mono text-xs text-[#F1F5F9]">
            <span className="text-[#64748B] mr-1">SCORE</span>
            <span className="font-bold text-[#10B981]">{myPoints}</span>
          </div>
          <MuteToggleButton muted={muted} onToggle={onToggleMute} />
          <button
            type="button"
            onClick={() => setMobileActivityOpen((v) => !v)}
            className="lg:hidden min-h-[44px] min-w-[44px] px-2.5 rounded-[8px] border border-[#262834] bg-[#16171C] text-[#94A3B8] hover:text-[#F1F5F9] inline-flex items-center justify-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED]"
            aria-label="Toggle live activity panel"
          >
            <Activity className="w-4 h-4 text-[#7C3AED]" />
            <span className="text-[11px] font-mono">
              {activityFeed.length}
            </span>
          </button>
        </div>
      </header>

      {/* MAIN WORKSPACE */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden relative">
        {/* CENTER COLUMN: CODE EDITOR / OVERLAY + TEST STRIP / TERMINAL */}
        <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-[#0A0A0C]">
          {/* Slim Editor Sub-header */}
          <div className="shrink-0 min-h-[44px] px-3 sm:px-4 border-b border-[#262834] bg-[#14151A] flex items-center justify-between gap-2 overflow-x-auto">
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('code')}
                className={`min-h-[36px] px-3 rounded-[6px] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  activeTab === 'code'
                    ? 'bg-[#7C3AED]/20 text-[#F1F5F9] border border-[#7C3AED]/40'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9] border border-transparent'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                {challenge.filename}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('spec')}
                className={`min-h-[36px] px-3 rounded-[6px] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  activeTab === 'spec'
                    ? 'bg-[#7C3AED]/20 text-[#F1F5F9] border border-[#7C3AED]/40'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9] border border-transparent'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                Spec
              </button>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {clipboardWarning && (
                <span className="text-[11px] font-mono text-[#EF4444] inline-flex items-center gap-1">
                  <ClipboardX className="w-3.5 h-3.5" />
                  Copy/paste disabled
                </span>
              )}

              {isBugEditing && (
                <div className="flex items-center gap-2">
                  {bugError && (
                    <span className="text-[11px] font-mono text-[#EF4444]">
                      {bugError}
                    </span>
                  )}
                  <Badge tone={localBugChangesLeft > 0 ? 'crimson' : 'amber'}>
                    <Bug className="w-3 h-3" />
                    Changes left: {localBugChangesLeft} / 2
                  </Badge>
                </div>
              )}

              {phase === 'DEVELOPER_PHASE' && (
                <Button
                  variant="primary"
                  onClick={() => void executeTestsAndReport()}
                  disabled={isRunningTests}
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {isRunningTests ? 'Running...' : 'RUN CODE'}
                </Button>
              )}
            </div>
          </div>

          {/* CENTER STAGE: EDITOR / WAITING / DEBUGGER / TIMES UP */}
          <div className="flex-1 min-h-0 relative overflow-hidden">
            {/* TIMES UP OVERLAY */}
            {phase === 'TIMES_UP' && (
              <div className="absolute inset-0 z-20 bg-[#0A0A0C]/95 flex flex-col items-center justify-center p-6 text-center animate-phase-enter">
                <p className="text-3xl sm:text-5xl font-bold tracking-tight text-[#EF4444]">
                  Time&apos;s up.
                </p>
                <p className="mt-2 text-sm text-[#94A3B8]">
                  Hands off keyboards. Locking developer buffer...
                </p>
              </div>
            )}

            {/* BUG PHASE NON-BUG TENSE WAITING ROOM */}
            {phase === 'BUG_PHASE' && myRole !== 'BUG' && (
              <div className="absolute inset-0 z-20 bg-[#0A0A0C] flex flex-col items-center justify-center p-6 text-center animate-phase-enter">
                <div className="max-w-md w-full rounded-[10px] border border-[#262834] bg-[#16171C] p-6 sm:p-8 shadow-2xl">
                  <div className="w-12 h-12 mx-auto rounded-full border border-[#EF4444]/40 bg-[#EF4444]/10 flex items-center justify-center mb-4">
                    <Lock className="w-5 h-5 text-[#EF4444] animate-pulse" />
                  </div>
                  <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#EF4444] mb-2">
                    SYSTEM LOCKDOWN ACTIVE
                  </p>
                  <h2 className="text-lg sm:text-xl font-semibold text-[#F1F5F9] min-h-[2.25rem]">
                    {CRYPTIC_BUG_LINES[crypticIndex]}
                  </h2>
                  <p className="mt-3 text-xs text-[#94A3B8]">
                    Your editor is hidden while hidden actors inspect the file.
                  </p>
                </div>
              </div>
            )}

            {/* DEBUGGER SCAN VIEW */}
            {phase === 'DEBUGGER_SCAN' && (
              <div className="absolute inset-0 z-20 bg-[#0A0A0C]/95 flex items-center justify-center p-4 sm:p-6 overflow-y-auto animate-phase-enter">
                {myRole === 'DEBUGGER' ? (
                  <Panel className="max-w-lg w-full p-6 border-[#F59E0B]/40">
                    <div className="flex items-center gap-2 text-[#F59E0B] mb-2">
                      <Search className="w-4 h-4" />
                      <span className="text-xs font-mono uppercase tracking-wider font-semibold">
                        Private Debugger Scan
                      </span>
                    </div>
                    <h2 className="text-lg font-semibold text-[#F1F5F9] mb-1">
                      Inspect one teammate&apos;s true role
                    </h2>
                    <p className="text-xs text-[#94A3B8] mb-4">
                      Only you see the result. One scan per round.
                    </p>

                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <select
                        value={selectedSuspectId}
                        onChange={(e) => setSelectedSuspectId(e.target.value)}
                        disabled={debuggerScanUsedThisRound}
                        className="flex-1 min-h-[44px] px-3 rounded-[8px] bg-[#0A0A0C] border border-[#262834] text-sm text-[#F1F5F9] focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
                      >
                        {roster
                          .filter((r) => r.playerId !== playerId)
                          .map((op) => (
                            <option key={op.playerId} value={op.playerId}>
                              {op.name}
                              {op.college ? ` (${op.college})` : ''}
                            </option>
                          ))}
                      </select>
                      <Button
                        onClick={handleScanSuspect}
                        disabled={
                          debuggerScanUsedThisRound || !selectedSuspectId
                        }
                      >
                        <Search className="w-4 h-4" />
                        Run Scan
                      </Button>
                    </div>

                    {scanResult && (
                      <div
                        className={`mt-4 p-4 rounded-[8px] border ${
                          scanResult.alignment === 'BUG'
                            ? 'bg-[#EF4444]/10 border-[#EF4444]/40'
                            : 'bg-[#10B981]/10 border-[#10B981]/40'
                        }`}
                      >
                        <p className="text-xs text-[#94A3B8]">
                          Telemetry Result for {scanResult.name}
                        </p>
                        <p
                          className={`text-lg font-bold font-mono mt-1 ${
                            scanResult.alignment === 'BUG'
                              ? 'text-[#EF4444]'
                              : 'text-[#10B981]'
                          }`}
                        >
                          ALIGNMENT: {scanResult.alignment}
                        </p>
                      </div>
                    )}
                  </Panel>
                ) : (
                  <Panel className="max-w-md w-full p-6 text-center">
                    <ShieldAlert className="w-8 h-8 text-[#F59E0B] mx-auto mb-3 animate-pulse" />
                    <h2 className="text-base font-semibold text-[#F1F5F9]">
                      Diagnostic Probe Active
                    </h2>
                    <p className="text-xs text-[#94A3B8] mt-1">
                      Waiting for security scan & automated code run...
                    </p>
                  </Panel>
                )}
              </div>
            )}

            {/* SPEC VIEW OR CODE EDITOR */}
            {activeTab === 'spec' ? (
              <div className="h-full overflow-y-auto p-4 sm:p-6">
                <Panel className="max-w-2xl p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base font-semibold text-[#F1F5F9]">
                      {challenge.title}
                    </h2>
                    <Badge tone="purple">Round {round}</Badge>
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-sm text-[#94A3B8] leading-relaxed">
                    {challenge.specSummary}
                  </pre>
                  {isBugEditing && (
                    <div className="pt-2 border-t border-[#262834] text-xs text-[#EF4444] font-mono">
                      BUG BRIEF: Sabotage at most 2 lines privately (or make 0
                      changes to blend in). Nobody sees your buffer until
                      Verification.
                    </div>
                  )}
                </Panel>
              </div>
            ) : (
              <div className="h-full overflow-auto bg-[#0C0D10] relative flex">
                {/* Soft Muted Line Numbers */}
                <div
                  aria-hidden="true"
                  className="select-none py-3 px-2.5 text-right font-mono text-[12px] sm:text-[13px] leading-[1.6] text-[#475569] border-r border-[#1F212B] bg-[#0A0A0C] shrink-0"
                >
                  {codeLines.map((_, idx) => (
                    <div key={idx} className="min-w-[2ch]">
                      {idx + 1}
                    </div>
                  ))}
                </div>

                {/* Highlighted Code + Transparent Textarea Overlay */}
                <div className="relative flex-1 min-w-[480px] py-3 px-3 sm:px-4 font-mono text-[12px] sm:text-[13px] leading-[1.6]">
                  {/* Anonymous Remote Cursors */}
                  {phase === 'DEVELOPER_PHASE' &&
                    remoteCursors.map((rc) => (
                      <div
                        key={rc.clientId}
                        aria-hidden="true"
                        style={{
                          top: `${12 + (rc.line - 1) * 20.8}px`,
                        }}
                        className="pointer-events-none absolute right-3 flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#16171C]/90 border border-[#262834]"
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: rc.color }}
                        />
                        <span style={{ color: rc.color }}>Anonymous</span>
                      </div>
                    ))}

                  {/* Syntax Highlighted Layer */}
                  <pre
                    aria-hidden="true"
                    className="pointer-events-none m-0 whitespace-pre font-mono text-[12px] sm:text-[13px] leading-[1.6]"
                  >
                    {codeLines.map((ln, idx) => (
                      <div key={idx}>{tokenizeJsLine(ln)}</div>
                    ))}
                  </pre>

                  {/* Actual Editable Textarea */}
                  <textarea
                    ref={textareaRef}
                    value={displayedCode}
                    onChange={(e) => {
                      handleCodeChange(e.target.value);
                      updateCursorAwareness(e.currentTarget);
                    }}
                    onKeyUp={(e) => updateCursorAwareness(e.currentTarget)}
                    onClick={(e) => updateCursorAwareness(e.currentTarget)}
                    onKeyDown={handleEditorKeyDown}
                    onCopy={handleBlockedClipboard}
                    onCut={handleBlockedClipboard}
                    onPaste={handleBlockedClipboard}
                    onContextMenu={handleBlockedClipboard}
                    readOnly={isEditorLocked}
                    spellCheck={false}
                    autoCapitalize="off"
                    autoComplete="off"
                    autoCorrect="off"
                    aria-label="Collaborative code editor"
                    className="absolute inset-0 w-full h-full py-3 px-3 sm:px-4 bg-transparent text-transparent caret-[#F1F5F9] resize-none outline-none font-mono text-[12px] sm:text-[13px] leading-[1.6] selection:bg-[#7C3AED]/30 whitespace-pre overflow-hidden"
                  />
                </div>
              </div>
            )}
          </div>

          {/* SLIM TEST STATUS STRIP + COLLAPSIBLE TERMINAL */}
          <div className="shrink-0 border-t border-[#262834] bg-[#111114]">
            <button
              type="button"
              onClick={() => setTerminalOpen((o) => !o)}
              className="w-full min-h-[44px] px-3 sm:px-4 flex items-center justify-between gap-3 text-left hover:bg-[#16171C] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#7C3AED]"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Terminal className="w-4 h-4 text-[#7C3AED] shrink-0" />
                <span className="text-xs font-mono text-[#F1F5F9] truncate">
                  Tests passed:{' '}
                  <strong
                    className={
                      totalCount > 0 && passedCount === totalCount
                        ? 'text-[#10B981]'
                        : passedCount > 0
                          ? 'text-[#F59E0B]'
                          : 'text-[#94A3B8]'
                    }
                  >
                    {passedCount} of {totalCount}
                  </strong>
                </span>
                {isRunningTests && (
                  <span className="text-[11px] font-mono text-[#C084FC]">
                    running...
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-[#94A3B8] shrink-0">
                <span className="hidden sm:inline font-mono">
                  {terminalOpen ? 'Hide output' : 'Terminal'}
                </span>
                {terminalOpen ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronUp className="w-4 h-4" />
                )}
              </div>
            </button>

            {terminalOpen && (
              <div className="max-h-40 overflow-y-auto px-3 sm:px-4 pb-3 pt-1 border-t border-[#1E202A] space-y-1.5 font-mono text-xs bg-[#0A0A0C]">
                {displayedResults.length === 0 ? (
                  <p className="text-[#64748B] py-2">
                    No test output yet. Click RUN CODE to test your edits.
                  </p>
                ) : (
                  displayedResults.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-start justify-between gap-3 py-1 border-b border-[#16171C] last:border-b-0"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        {t.passed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981] shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-[#EF4444] shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <p className="text-[#F1F5F9] truncate">{t.name}</p>
                          {t.detail && !t.passed && (
                            <p className="text-[11px] text-[#EF4444] break-all">
                              {t.detail}
                            </p>
                          )}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 ${
                          t.passed ? 'text-[#10B981]' : 'text-[#EF4444]'
                        }`}
                      >
                        {t.passed ? 'PASS' : 'FAIL'}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </main>

        {/* RIGHT LIVE ACTIVITY PANEL (Fixed 320-360px Desktop; Collapsible Mobile Drawer) */}
        <aside
          className={`${
            mobileActivityOpen
              ? 'flex max-h-[44vh] border-t'
              : 'hidden lg:flex'
          } lg:max-h-none lg:w-[320px] xl:w-[360px] shrink-0 flex-col border-[#262834] lg:border-t-0 lg:border-l bg-[#111114] min-h-0`}
        >
          {/* Progress Bar Header */}
          <div className="shrink-0 p-3.5 border-b border-[#262834] space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#F1F5F9] inline-flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[#7C3AED]" />
                Live Room Feed
              </span>
              <span className="font-mono text-[#94A3B8]">
                {progressPct}% fixed
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#1C1E26] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  progressPct === 100
                    ? 'bg-[#10B981]'
                    : 'bg-[#7C3AED]'
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {/* Anonymous Activity Events Feed (Internal Scroll) */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
            {activityFeed.length === 0 ? (
              <p className="text-xs text-[#64748B] font-mono py-4 text-center">
                No telemetry events yet. Start editing...
              </p>
            ) : (
              activityFeed.slice(0, 25).map((ev) => (
                <div
                  key={ev.id}
                  className="px-2.5 py-2 rounded-[6px] bg-[#16171C] border border-[#232530] text-xs flex items-start justify-between gap-2 animate-phase-enter"
                >
                  <span className="text-[#E2E8F0] leading-snug">{ev.text}</span>
                  <span className="text-[10px] font-mono text-[#64748B] shrink-0">
                    {Number.isNaN(Date.parse(ev.timestamp))
                      ? ev.timestamp
                      : new Date(ev.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                  </span>
                </div>
              ))
            )}
          </div>

          {/* Anonymous Players Strip */}
          <div className="shrink-0 p-3 border-t border-[#262834] bg-[#0D0E12]">
            <div className="flex items-center justify-between text-[11px] font-mono text-[#94A3B8] mb-2">
              <span className="inline-flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#7C3AED]" />
                PLAYERS ({roster.length})
              </span>
              <span className="text-[#64748B]">ANONYMOUS IN EDITOR</span>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {roster.map((op, idx) => {
                const isTypingNow =
                  phase === 'DEVELOPER_PHASE' &&
                  typingCodes.includes(op.playerId);
                return (
                  <div
                    key={op.playerId}
                    className="flex flex-col items-center gap-1 shrink-0 min-w-[44px]"
                  >
                    <AnonymousAvatar
                      seed={op.avatarSeed}
                      label={`Anon ${idx + 1}`}
                      size="sm"
                      online={op.online}
                      isTyping={isTypingNow}
                    />
                    <span className="text-[10px] font-mono text-[#64748B]">
                      P{idx + 1}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>
      </div>

      {/* BOTTOM ACTION BAR */}
      <footer className="shrink-0 min-h-[64px] px-3 sm:px-5 py-2 border-t border-[#262834] bg-[#111114]/95 flex items-center justify-between gap-3 z-20">
        {/* Left: Private Role Badge with Hide/Show Toggle */}
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setHideRole((v) => !v)}
            className="min-h-[44px] min-w-[44px] rounded-[8px] border border-[#262834] bg-[#16171C] text-[#94A3B8] hover:text-[#F1F5F9] inline-flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED]"
            aria-label={hideRole ? 'Show private role' : 'Hide private role'}
            title={hideRole ? 'Show private role' : 'Hide private role'}
          >
            {hideRole ? (
              <Eye className="w-4 h-4" />
            ) : (
              <EyeOff className="w-4 h-4" />
            )}
          </button>

          {hideRole ? (
            <Badge tone="neutral">ROLE HIDDEN</Badge>
          ) : (
            <Badge tone={roleBadgeTone}>
              <AlertTriangle className="w-3 h-3" />
              YOU ARE: {myRole}
            </Badge>
          )}
        </div>

        {/* Right: Calm status indicator (meetings start only after timer or by Host) */}
        <div className="px-3.5 py-2 rounded-full border border-[#262834] bg-[#16171C] text-[11px] font-mono text-[#94A3B8] shrink-0">
          Meeting opens when timer ends or by Host
        </div>
      </footer>
    </div>
  );
};
