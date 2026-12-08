import React, { useEffect, useState } from 'react';
import { Lightbulb, Users } from 'lucide-react';
import { ErgonsEmblem } from '../components/ErgonsEmblem';
import { CircularTimer } from '../components/CircularTimer';
import {
  AnonymousAvatar,
  Badge,
  MuteToggleButton,
  Panel,
} from '../components/ui';
import { PublicRoomState } from '../types';

interface LobbyScreenProps {
  playerId: string;
  userName: string;
  roomState: PublicRoomState;
  muted: boolean;
  onToggleMute: () => void;
}

const HOW_TO_PLAY_TIPS = [
  'Work together on the shared JavaScript challenge. Cursors stay anonymous.',
  'Bugs get a turn to change the code. Check the test results to see what broke.',
  'Listen to each speaker during the meeting, then vote on their role. No one is eliminated.',
  'Correct votes earn points. The player with the highest score wins.',
];

export const LobbyScreen: React.FC<LobbyScreenProps> = ({
  playerId,
  userName,
  roomState,
  muted,
  onToggleMute,
}) => {
  const [tipIdx, setTipIdx] = useState(0);
  const onlinePlayers = roomState.roster.filter((p) => p.online);
  const joinedPlayers =
    onlinePlayers.length > 0 ? onlinePlayers : roomState.roster;

  useEffect(() => {
    const t = setInterval(() => {
      setTipIdx((prev) => (prev + 1) % HOW_TO_PLAY_TIPS.length);
    }, 4500);
    return () => clearInterval(t);
  }, []);

  // Compute ring coordinates for up to 16 seats around the central counter
  const ringSlots = joinedPlayers.slice(0, 16);

  return (
    <div className="min-h-screen w-full bg-room-canvas animate-ambient-grid text-[#F1F5F9] flex flex-col animate-phase-enter">
      {/* Top Bar */}
      <header className="border-b border-[#262834] bg-[#111114]/95 px-4 sm:px-6 h-14 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <ErgonsEmblem size="sm" />
          <span className="font-display font-bold text-sm tracking-tight">
            CODE IMPOSTER
          </span>
          <Badge tone="neutral">{roomState.roomName}</Badge>
        </div>

        <div className="flex items-center gap-3">
          <Badge tone="purple">
            <Users className="w-3.5 h-3.5" />
            <span>{joinedPlayers.length} here</span>
          </Badge>
          <MuteToggleButton muted={muted} onToggle={onToggleMute} />
        </div>
      </header>

      {/* Main Centered Lobby Ring */}
      <main className="flex-1 max-w-[1100px] w-full mx-auto px-4 py-10 flex flex-col items-center justify-center gap-6">
        <div className="text-center space-y-2">
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-[#A78BFA] font-semibold">
            {roomState.lobbyCountdownActive
              ? 'Starting soon'
              : 'The room is open'}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-[-0.03em]">
            {roomState.lobbyCountdownActive
              ? 'Your roles are being assigned.'
              : 'You’re in. Your role stays secret until the game starts.'}
          </h1>
          <p className="mx-auto max-w-lg text-sm leading-6 text-[#A1A1B2]">
            {roomState.lobbyCountdownActive
              ? 'Get ready to fix the challenge and figure out who’s working against you.'
              : 'Invite your teammates to join. The game begins when the host starts the round.'}
          </p>
        </div>

        {/* Ring of Anonymous Avatars Around Live Counter / Countdown */}
        <Panel className="w-full max-w-[680px] p-6 sm:p-8 relative overflow-hidden border-[#343340] bg-[#14141B]/90">
          <div className="relative mx-auto w-[280px] h-[280px] sm:w-[340px] sm:h-[340px] flex items-center justify-center">
            {/* Subtle orbital ring */}
            <div className="absolute inset-4 rounded-full border border-[#262834]" />

            {/* Avatar Circle Seats */}
            {ringSlots.map((player, idx) => {
              const angle =
                (idx / Math.max(1, ringSlots.length)) * 2 * Math.PI -
                Math.PI / 2;
              const radiusPct = 42;
              const left = 50 + radiusPct * Math.cos(angle);
              const top = 50 + radiusPct * Math.sin(angle);
              const isSelf = player.playerId === playerId;

              return (
                <div
                  key={player.playerId}
                  className="absolute -translate-x-1/2 -translate-y-1/2 transition-all duration-300"
                  style={{ left: `${left}%`, top: `${top}%` }}
                  title={isSelf ? 'You' : 'Anonymous Operative'}
                >
                  <AnonymousAvatar
                    seed={player.avatarSeed}
                    label={isSelf ? 'ME' : `P${idx + 1}`}
                    online={player.online}
                    active={isSelf}
                    size="sm"
                  />
                </div>
              );
            })}

            {/* Center Counter or Start Countdown */}
            <div className="relative z-10 flex flex-col items-center text-center">
              {roomState.lobbyCountdownActive ? (
                <>
                  <CircularTimer
                    secondsLeft={roomState.timerRemaining}
                    totalSeconds={5}
                    size="lg"
                  />
                  <span className="font-mono text-[11px] uppercase tracking-widest text-[#A1A1B2] mt-2">
                  Starting in {roomState.timerRemaining}s
                  </span>
                </>
              ) : (
                <>
                  <div className="font-display text-4xl sm:text-5xl font-bold text-[#F1F5F9] tabular-nums">
                    {joinedPlayers.length}
                  </div>
                  <div className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#A1A1B2] mt-1">
                    players in this room
                  </div>
                  <span className="mt-2 inline-flex items-center gap-1.5 text-xs text-[#6EE7B7]">
                    <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
                    You’re in as {userName}
                  </span>
                </>
              )}
            </div>
          </div>

          {joinedPlayers.length === 0 && (
            <p className="text-center font-mono text-xs text-[#94A3B8] mt-2">
              Loading players…
            </p>
          )}
        </Panel>

        {/* Rotating How-to-Play Tip */}
        <Panel className="w-full max-w-[680px] p-4 flex items-start sm:items-center gap-3 border-[#343340] bg-[#14141B]/90">
          <span className="w-9 h-9 rounded-lg bg-[#7C3AED]/15 border border-[#7C3AED]/40 flex items-center justify-center text-[#A78BFA] shrink-0">
            <Lightbulb className="w-4 h-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#858597]">
              Quick rules · {tipIdx + 1} of {HOW_TO_PLAY_TIPS.length}
            </div>
            <p className="text-xs sm:text-sm text-[#F1F5F9] mt-0.5 leading-snug">
              {HOW_TO_PLAY_TIPS[tipIdx]}
            </p>
          </div>
        </Panel>
      </main>
    </div>
  );
};
