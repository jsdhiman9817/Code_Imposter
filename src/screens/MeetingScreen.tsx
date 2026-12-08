import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import {
  CheckCircle2,
  FileCode2,
  HelpCircle,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  Send,
  ShieldAlert,
  UserCheck,
  X,
} from 'lucide-react';
import { PublicRoomState } from '../types';
import { SpotlightAudioManager } from '../lib/webrtcAudio';
import { soundEngine } from '../lib/sound';
import { ErgonsEmblem } from '../components/ErgonsEmblem';
import { CircularTimer } from '../components/CircularTimer';
import {
  AnonymousAvatar,
  Badge,
  Button,
  MuteToggleButton,
} from '../components/ui';

interface MeetingScreenProps {
  playerId: string;
  roomState: PublicRoomState;
  socket: Socket | null;
  muted: boolean;
  onToggleMute: () => void;
}

interface FloatingReaction {
  id: string;
  emoji: string;
  offsetX: number;
}

const REACTION_EMOJIS = ['🤨', '🤝', '🤥', '👏', '🔍'] as const;

export const MeetingScreen: React.FC<MeetingScreenProps> = ({
  playerId,
  roomState,
  socket,
  muted,
  onToggleMute,
}) => {
  const {
    round,
    phase,
    timerRemaining,
    paused,
    myPoints,
    myRole,
    myEvidence,
    meeting,
    roster,
  } = roomState;

  const {
    queue,
    activeSpeakerId,
    speakerIndex,
    statements,
    speakerTyping,
    marksLockedCount,
    totalVoters,
    myCurrentMark,
    currentQuestion,
    questionUsedThisTurn,
    turnRevealInfo,
  } = meeting;

  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(true);
  const [draftStatement, setDraftStatement] = useState('');
  const [questionOpen, setQuestionOpen] = useState(false);
  const [questionDraft, setQuestionDraft] = useState('');
  const [questionError, setQuestionError] = useState<string | null>(null);
  const [micActive, setMicActive] = useState(false);
  const [micDenied, setMicDenied] = useState(false);
  const [floatingReactions, setFloatingReactions] = useState<
    FloatingReaction[]
  >([]);
  const [liveSuspicion, setLiveSuspicion] = useState<Record<string, number>>(
    {}
  );

  const audioMgrRef = useRef<SpotlightAudioManager | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const playedRevealKeyRef = useRef<string | null>(null);

  const activeSpeaker = useMemo(
    () => roster.find((r) => r.playerId === activeSpeakerId) || null,
    [roster, activeSpeakerId]
  );
  const isSpeaker = Boolean(activeSpeakerId && activeSpeakerId === playerId);

  useEffect(() => {
    const nextMap: Record<string, number> = {};
    roster.forEach((op) => {
      nextMap[op.playerId] = op.suspicion;
    });
    setLiveSuspicion(nextMap);
  }, [roster]);

  // Pleasant Google Meet style entry chime on new meeting
  useEffect(() => {
    soundEngine.playMeetingAlert();
  }, [round, phase === 'MEETING' && speakerIndex === 0]);

  useEffect(() => {
    if (phase === 'MEETING_SUSPENSE') {
      soundEngine.playHeartbeat();
    }
    if (phase === 'MEETING_TURN_REVEAL' && turnRevealInfo) {
      const revealKey = `${round}-${turnRevealInfo.playerId}`;
      if (playedRevealKeyRef.current !== revealKey) {
        playedRevealKeyRef.current = revealKey;
        soundEngine.playTurnReveal(turnRevealInfo.role === 'BUG');
      }
    }
  }, [phase, turnRevealInfo, round]);

  useEffect(() => {
    if (!socket) return;
    const onReaction = (payload: {
      id: string;
      emoji: string;
      targetId?: string;
      suspicion?: number;
    }) => {
      soundEngine.playReactionPop();
      const offsetX = Math.floor(Math.random() * 140) - 70;
      setFloatingReactions((prev) => [
        ...prev.slice(-14),
        { id: payload.id, emoji: payload.emoji, offsetX },
      ]);
      if (payload.targetId && typeof payload.suspicion === 'number') {
        setLiveSuspicion((prev) => ({
          ...prev,
          [payload.targetId!]: payload.suspicion!,
        }));
      }
      window.setTimeout(() => {
        setFloatingReactions((prev) => prev.filter((r) => r.id !== payload.id));
      }, 1700);
    };
    socket.on('meeting:reaction', onReaction);
    return () => {
      socket.off('meeting:reaction', onReaction);
    };
  }, [socket]);

  useEffect(() => {
    if (!socket) return;
    const mgr = new SpotlightAudioManager(socket);
    audioMgrRef.current = mgr;
    return () => {
      mgr.destroy();
      audioMgrRef.current = null;
    };
  }, [socket]);

  useEffect(() => {
    const mgr = audioMgrRef.current;
    if (!mgr) return;

    if (phase !== 'MEETING' || !activeSpeakerId) {
      mgr.stop();
      setMicActive(false);
      return;
    }

    if (isSpeaker) {
      mgr.startSpeaker().then((ok) => {
        setMicActive(ok);
        setMicDenied(!ok);
      });
    } else if (!muted) {
      setMicActive(false);
      mgr.startListener();
    } else {
      mgr.stop();
    }

    return () => {
      mgr.stop();
    };
  }, [phase, activeSpeakerId, isSpeaker, muted]);

  const handleToggleMic = async () => {
    const mgr = audioMgrRef.current;
    if (!mgr || !isSpeaker) return;
    if (micActive) {
      mgr.stop();
      setMicActive(false);
    } else {
      const ok = await mgr.startSpeaker();
      setMicActive(ok);
      setMicDenied(!ok);
    }
  };

  const handleDraftChange = (val: string) => {
    setDraftStatement(val);
    if (!isSpeaker || !socket) return;
    socket.emit('player:spotlight_typing', { isTyping: val.trim().length > 0 });
    if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = window.setTimeout(() => {
      socket.emit('player:spotlight_typing', { isTyping: false });
    }, 1200);
  };

  const handleSendStatement = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSpeaker || !socket || !draftStatement.trim()) return;
    socket.emit('player:spotlight_statement', { text: draftStatement.trim() });
    socket.emit('player:spotlight_typing', { isTyping: false });
    setDraftStatement('');
  };

  const handleCastMark = (choice: 'DEVELOPER' | 'BUG') => {
    if (phase !== 'MEETING' || isSpeaker || !socket) return;
    socket.emit('player:cast_vote', { choice });
  };

  const handleSendQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!socket || !questionDraft.trim()) return;
    socket.emit(
      'meeting:ask_question',
      { text: questionDraft.trim() },
      (res?: { ok?: boolean; error?: string }) => {
        if (res?.ok) {
          setQuestionDraft('');
          setQuestionOpen(false);
          setQuestionError(null);
        } else {
          setQuestionError(res?.error || 'Could not post question');
        }
      }
    );
  };

  const turnStatements = useMemo(
    () =>
      statements.filter(
        (s) => !activeSpeakerId || s.playerId === activeSpeakerId
      ),
    [statements, activeSpeakerId]
  );

  const timerTotal =
    phase === 'MEETING_SUSPENSE'
      ? 3
      : phase === 'MEETING_TURN_REVEAL'
        ? 4
        : 30;

  return (
    <div className="min-h-[100dvh] lg:h-[100dvh] w-full flex flex-col bg-[#0A0A0C] text-[#F1F5F9] lg:overflow-hidden">
      {/* GOOGLE MEET STYLE TOP BAR */}
      <header className="shrink-0 min-h-[60px] px-4 sm:px-6 py-2 border-b border-[#262834] bg-[#111114]/95 flex items-center justify-between gap-3 z-20">
        <div className="flex items-center gap-3 min-w-0">
          <ErgonsEmblem size="sm" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-xs sm:text-sm font-semibold text-[#F1F5F9] truncate">
                Round {round} Meeting Room
              </h1>
              <Badge tone="purple">
                Turn {Math.min(speakerIndex + 1, Math.max(queue.length, 1))}/
                {Math.max(queue.length, 1)}
              </Badge>
            </div>
            <p className="text-[11px] font-mono text-[#94A3B8] truncate">
              {marksLockedCount} of {totalVoters} marks placed
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <CircularTimer
            secondsLeft={timerRemaining}
            totalSeconds={timerTotal}
            paused={paused}
            size="md"
          />
          {paused && <Badge tone="amber">PAUSED</Badge>}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setEvidenceOpen((v) => !v)}
            className={`min-h-[40px] px-3 rounded-full border font-mono text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer ${
              evidenceOpen
                ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                : 'bg-[#16171C] border-[#262834] text-[#F1F5F9] hover:border-[#7C3AED]/70'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Evidence</span> ({myEvidence.length})
          </button>

          <button
            type="button"
            onClick={() => setChatOpen((v) => !v)}
            className={`min-h-[40px] px-3 rounded-full border font-mono text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer ${
              chatOpen
                ? 'bg-[#7C3AED]/20 border-[#7C3AED] text-[#C084FC]'
                : 'bg-[#16171C] border-[#262834] text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
            aria-label="Toggle in-call messages"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Chat</span>
          </button>

          <div className="hidden sm:flex px-3 py-1.5 rounded-full border border-[#262834] bg-[#16171C] font-mono text-xs">
            <span className="text-[#64748B] mr-1">SCORE</span>
            <span className="font-bold text-[#10B981]">{myPoints}</span>
          </div>
          <MuteToggleButton muted={muted} onToggle={onToggleMute} />
        </div>
      </header>

      {/* COLLAPSIBLE PRIVATE EVIDENCE DRAWER */}
      {evidenceOpen && (
        <div className="shrink-0 px-4 sm:px-6 py-3 border-b border-[#262834] bg-[#14151B] animate-soft-pop">
          <div className="max-w-5xl mx-auto flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono uppercase text-[#C084FC] font-semibold">
                  My Private Evidence Card
                </span>
                <Badge
                  tone={
                    myRole === 'BUG'
                      ? 'crimson'
                      : myRole === 'DEBUGGER'
                        ? 'amber'
                        : 'emerald'
                  }
                >
                  {myRole}
                </Badge>
              </div>
              {myEvidence.length === 0 ? (
                <p className="text-xs font-mono text-[#64748B]">
                  No code edits recorded by you this round.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {myEvidence.map((item, idx) => (
                    <span
                      key={idx}
                      className="text-xs font-mono text-[#E2E8F0] px-3 py-1 rounded-full bg-[#16171C] border border-[#262834]"
                    >
                      {item}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setEvidenceOpen(false)}
              className="p-1.5 rounded-full text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#262834]/50 cursor-pointer"
              aria-label="Close evidence"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* MAIN GOOGLE MEET CALL STAGE + RIGHT CHAT DRAWER */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
        {/* VIDEO TILES STAGE */}
        <main className="flex-1 min-w-0 min-h-0 flex flex-col justify-between p-3 sm:p-5 gap-4 overflow-y-auto">
          {/* SPOTLIGHT HERO TILE */}
          <div className="relative rounded-2xl border-2 border-[#7C3AED]/70 bg-[#14151B] p-6 sm:p-8 flex flex-col items-center justify-center text-center min-h-[240px] sm:min-h-[280px] shadow-[0_18px_48px_rgba(0,0,0,0.45)] overflow-hidden transition-all duration-300">
            {/* Floating Emoji Reactions */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-8 flex justify-center overflow-visible z-20"
            >
              {floatingReactions.map((r) => (
                <span
                  key={r.id}
                  style={{ transform: `translateX(${r.offsetX}px)` }}
                  className="text-3xl animate-float-reaction select-none"
                >
                  {r.emoji}
                </span>
              ))}
            </div>

            {phase === 'MEETING_SUSPENSE' ? (
              <div className="space-y-3 animate-soft-pop">
                <div className="w-14 h-14 mx-auto rounded-full bg-[#7C3AED]/20 border border-[#7C3AED] flex items-center justify-center">
                  <Lock className="w-6 h-6 text-[#C084FC] animate-pulse" />
                </div>
                <p className="text-xs font-mono uppercase tracking-[0.22em] text-[#C084FC]">
                  Marks Locked
                </p>
                <h2 className="text-xl sm:text-3xl font-bold text-[#F1F5F9]">
                  Revealing {activeSpeaker?.name || 'Speaker'} in{' '}
                  {timerRemaining}s...
                </h2>
              </div>
            ) : phase === 'MEETING_TURN_REVEAL' && turnRevealInfo ? (
              <div
                className={`w-full max-w-lg p-6 rounded-2xl border space-y-2.5 animate-soft-pop ${
                  turnRevealInfo.role === 'BUG'
                    ? 'bg-[#EF4444]/10 border-[#EF4444]/60 animate-subtle-shake'
                    : 'bg-[#10B981]/10 border-[#10B981]/60'
                }`}
              >
                <p className="text-xs font-mono uppercase tracking-[0.2em] text-[#94A3B8]">
                  Identity Revealed
                </p>
                <h2
                  className={`text-2xl sm:text-4xl font-bold tracking-tight ${
                    turnRevealInfo.role === 'BUG'
                      ? 'text-[#EF4444]'
                      : 'text-[#10B981]'
                  }`}
                >
                  {turnRevealInfo.name} was{' '}
                  {turnRevealInfo.role === 'BUG'
                    ? 'a BUG!'
                    : turnRevealInfo.role === 'DEBUGGER'
                      ? 'the DEBUGGER!'
                      : 'an innocent DEVELOPER!'}
                </h2>
                <p className="text-xs sm:text-sm text-[#E2E8F0] font-mono">
                  {turnRevealInfo.correctVoters} of {totalVoters} marked
                  accurately
                  {turnRevealInfo.role === 'BUG'
                    ? ` • Fooled ${turnRevealInfo.fooledVoters} player(s)`
                    : ''}
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center space-y-3 animate-soft-pop">
                {activeSpeaker && (
                  <div
                    className={`rounded-full p-1 transition-all ${
                      micActive || speakerTyping ? 'animate-mic-pulse' : ''
                    }`}
                  >
                    <AnonymousAvatar
                      seed={activeSpeaker.avatarSeed}
                      label={activeSpeaker.name}
                      size="lg"
                      online={activeSpeaker.online}
                      active
                      isTyping={speakerTyping}
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Badge tone="purple">NOW SPEAKING</Badge>
                  {isSpeaker && <Badge tone="emerald">YOUR TURN</Badge>}
                  {isSpeaker && (
                    <Badge tone={micActive ? 'emerald' : 'crimson'}>
                      {micActive ? 'MIC ON' : micDenied ? 'MIC BLOCKED' : 'MIC OFF'}
                    </Badge>
                  )}
                </div>

                <h2 className="text-2xl sm:text-3xl font-bold text-[#F1F5F9]">
                  {activeSpeaker?.name || 'Waiting for speaker...'}
                </h2>

                {currentQuestion && (
                  <div className="mt-2 max-w-xl px-4 py-2.5 rounded-2xl border border-[#7C3AED]/50 bg-[#7C3AED]/15 text-xs sm:text-sm text-left flex items-start gap-2">
                    <HelpCircle className="w-4 h-4 text-[#C084FC] shrink-0 mt-0.5" />
                    <div>
                      <span className="font-mono text-[#C084FC] font-semibold">
                        {currentQuestion.askerAlias}:{' '}
                      </span>
                      <span className="text-[#F1F5F9]">
                        {currentQuestion.text}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* GOOGLE MEET PARTICIPANT TILES GRID */}
          <section
            aria-label="Meeting participant tiles"
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3"
          >
            {roster.map((op) => {
              const isTurn = op.playerId === activeSpeakerId;
              const isSelf = op.playerId === playerId;
              const suspicionPct = liveSuspicion[op.playerId] ?? op.suspicion ?? 0;
              const barColor =
                suspicionPct >= 65
                  ? 'bg-[#EF4444]'
                  : suspicionPct >= 35
                    ? 'bg-[#F59E0B]'
                    : 'bg-[#10B981]';

              return (
                <div
                  key={op.playerId}
                  className={`relative rounded-2xl border p-3 flex flex-col items-center justify-between gap-2 transition-all duration-300 min-h-[118px] ${
                    isTurn
                      ? 'border-[#7C3AED] bg-[#191728] shadow-[0_0_24px_rgba(124,58,237,0.22)] scale-[1.02]'
                      : op.role
                        ? 'border-[#262834] bg-[#16171C]'
                        : 'border-[#262834] bg-[#14151B]/80 opacity-75'
                  }`}
                >
                  <div className="w-full flex items-center justify-between text-[10px] font-mono">
                    {op.role ? (
                      <Badge
                        tone={
                          op.role === 'BUG'
                            ? 'crimson'
                            : op.role === 'DEBUGGER'
                              ? 'amber'
                              : 'emerald'
                        }
                        className="text-[9px] py-0.5 px-2"
                      >
                        {op.role}
                      </Badge>
                    ) : isTurn ? (
                      <span className="px-2 py-0.5 rounded-full bg-[#7C3AED]/20 text-[#C084FC]">
                        Speaking
                      </span>
                    ) : (
                      <span className="text-[#64748B]">In call</span>
                    )}
                    <span className="text-[#94A3B8]">{suspicionPct}%</span>
                  </div>

                  <AnonymousAvatar
                    seed={op.avatarSeed}
                    label={op.name}
                    size="sm"
                    online={op.online}
                    active={isTurn}
                    dimmed={!isTurn && !op.role}
                    isTyping={isTurn && speakerTyping}
                  />

                  <div className="w-full space-y-1">
                    <p className="text-xs font-medium text-[#F1F5F9] truncate text-center">
                      {op.name} {isSelf ? '(You)' : ''}
                    </p>
                    <div className="h-1.5 w-full rounded-full bg-[#0A0A0C] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                        style={{ width: `${Math.min(100, suspicionPct)}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </section>
        </main>

        {/* GOOGLE MEET RIGHT "IN-CALL MESSAGES" DRAWER */}
        {chatOpen && (
          <aside className="w-full lg:w-[340px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#262834] bg-[#111114] flex flex-col min-h-[240px] lg:min-h-0 animate-phase-enter">
            <div className="shrink-0 px-4 py-3 border-b border-[#262834] flex items-center justify-between">
              <span className="text-xs font-semibold text-[#F1F5F9] inline-flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#7C3AED]" />
                In-Call Messages
              </span>
              {speakerTyping && (
                <span className="text-[11px] font-mono text-[#C084FC]">
                  typing...
                </span>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
              {turnStatements.length === 0 ? (
                <p className="text-xs font-mono text-[#64748B] text-center py-8">
                  Messages from {activeSpeaker?.name || 'the speaker'} appear
                  here.
                </p>
              ) : (
                turnStatements.map((st) => {
                  const speakerName =
                    roster.find((r) => r.playerId === st.playerId)?.name ||
                    'Player';
                  return (
                    <div
                      key={st.id}
                      className="p-3 rounded-2xl rounded-tl-sm bg-[#16171C] border border-[#262834] space-y-1 animate-soft-pop"
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono">
                        <span className="text-[#C084FC] font-semibold">
                          {speakerName}
                        </span>
                        <span className="text-[#64748B]">
                          {Number.isNaN(Date.parse(st.timestamp))
                            ? st.timestamp
                            : new Date(st.timestamp).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                        </span>
                      </div>
                      <p className="text-xs sm:text-sm text-[#F1F5F9] leading-relaxed">
                        {st.text}
                      </p>
                    </div>
                  );
                })
              )}
            </div>

            {isSpeaker && phase === 'MEETING' && (
              <form
                onSubmit={handleSendStatement}
                className="shrink-0 p-3 border-t border-[#262834] bg-[#0D0E12] flex items-center gap-2"
              >
                <input
                  type="text"
                  maxLength={220}
                  value={draftStatement}
                  onChange={(e) => handleDraftChange(e.target.value)}
                  placeholder="Send a message to everyone..."
                  className="flex-1 min-h-[42px] px-3.5 rounded-full bg-[#16171C] border border-[#262834] text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
                />
                <button
                  type="submit"
                  disabled={!draftStatement.trim()}
                  className="min-h-[42px] min-w-[42px] rounded-full bg-[#7C3AED] hover:bg-[#8B5CF6] text-white inline-flex items-center justify-center disabled:opacity-40 cursor-pointer transition-all"
                  aria-label="Send message"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            )}
          </aside>
        )}
      </div>

      {/* INLINE 1-QUESTION COMPOSER POPUP */}
      {questionOpen && !questionUsedThisTurn && !isSpeaker && phase === 'MEETING' && (
        <div className="shrink-0 px-4 py-2.5 border-t border-[#262834] bg-[#14151B] animate-soft-pop">
          <form
            onSubmit={handleSendQuestion}
            className="max-w-2xl mx-auto flex flex-col sm:flex-row gap-2"
          >
            <input
              type="text"
              maxLength={140}
              value={questionDraft}
              onChange={(e) => setQuestionDraft(e.target.value)}
              placeholder="Ask one sharp question (+10s answer time)..."
              className="flex-1 min-h-[42px] px-4 rounded-full bg-[#0A0A0C] border border-[#262834] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
            />
            <div className="flex gap-2">
              <Button type="submit" variant="primary" className="rounded-full">
                Send (+10s)
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="rounded-full"
                onClick={() => setQuestionOpen(false)}
              >
                <X className="w-4 h-4" />
              </Button>
            </div>
            {questionError && (
              <p className="text-xs text-[#EF4444]">{questionError}</p>
            )}
          </form>
        </div>
      )}

      {/* GOOGLE MEET FLOATING BOTTOM CONTROL DOCK */}
      {phase === 'MEETING' && (
        <footer className="shrink-0 py-3 px-4 border-t border-[#262834] bg-[#0D0E12]/95 flex flex-wrap items-center justify-center gap-2.5 z-20">
          {isSpeaker ? (
            <div className="flex items-center gap-3 px-4 py-1.5 rounded-full bg-[#16171C] border border-[#262834] shadow-xl">
              <button
                type="button"
                onClick={() => void handleToggleMic()}
                className={`w-12 h-12 rounded-full inline-flex items-center justify-center transition-all cursor-pointer ${
                  micActive
                    ? 'bg-[#10B981] text-[#050507] hover:bg-[#34D399]'
                    : 'bg-[#EF4444] text-white hover:bg-[#DC2626]'
                }`}
                aria-label={micActive ? 'Mute microphone' : 'Unmute microphone'}
              >
                {micActive ? (
                  <Mic className="w-5 h-5" />
                ) : (
                  <MicOff className="w-5 h-5" />
                )}
              </button>
              <span className="text-xs font-mono text-[#F1F5F9] pr-2">
                {micActive
                  ? 'Microphone Live'
                  : micDenied
                    ? 'Mic Blocked — Use Chat'
                    : 'Microphone Off'}
              </span>
            </div>
          ) : (
            <>
              {/* Emoji Reaction Pill */}
              <div className="flex items-center gap-1 px-2 py-1 rounded-full bg-[#16171C] border border-[#262834]">
                {REACTION_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => socket?.emit('meeting:react', { emoji })}
                    className="w-10 h-10 rounded-full hover:bg-[#7C3AED]/20 text-lg inline-flex items-center justify-center transition-transform hover:scale-110 active:scale-90 cursor-pointer"
                    aria-label={`React with ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>

              {/* 1 Question Pill */}
              <button
                type="button"
                disabled={questionUsedThisTurn}
                onClick={() => setQuestionOpen((v) => !v)}
                className="min-h-[44px] px-4 rounded-full bg-[#16171C] border border-[#262834] hover:border-[#7C3AED] text-xs font-mono text-[#F1F5F9] inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer transition-all"
              >
                <HelpCircle className="w-4 h-4 text-[#C084FC]" />
                {questionUsedThisTurn ? 'Question Used' : 'Ask (+10s)'}
              </button>

              {/* Developer / Bug Mark Verdict Pills */}
              <button
                type="button"
                onClick={() => handleCastMark('DEVELOPER')}
                className={`min-h-[44px] px-5 rounded-full border text-xs font-semibold inline-flex items-center gap-2 transition-all cursor-pointer ${
                  myCurrentMark === 'DEVELOPER'
                    ? 'bg-[#10B981] text-[#050507] border-[#10B981] shadow-[0_0_20px_rgba(16,185,129,0.25)]'
                    : 'bg-[#16171C] text-[#10B981] border-[#10B981]/50 hover:bg-[#10B981]/15'
                }`}
              >
                <UserCheck className="w-4 h-4" />
                DEVELOPER
                {myCurrentMark === 'DEVELOPER' && (
                  <CheckCircle2 className="w-4 h-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => handleCastMark('BUG')}
                className={`min-h-[44px] px-5 rounded-full border text-xs font-semibold inline-flex items-center gap-2 transition-all cursor-pointer ${
                  myCurrentMark === 'BUG'
                    ? 'bg-[#EF4444] text-white border-[#EF4444] shadow-[0_0_20px_rgba(239,68,68,0.28)]'
                    : 'bg-[#16171C] text-[#EF4444] border-[#EF4444]/50 hover:bg-[#EF4444]/15'
                }`}
              >
                <ShieldAlert className="w-4 h-4" />
                BUG
                {myCurrentMark === 'BUG' && (
                  <CheckCircle2 className="w-4 h-4" />
                )}
              </button>
            </>
          )}
        </footer>
      )}
    </div>
  );
};
