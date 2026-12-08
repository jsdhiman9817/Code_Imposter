import React, { useMemo } from 'react';
import { Award, CheckCircle2, ShieldAlert, Trophy } from 'lucide-react';
import { PublicRoomState } from '../types';
import { ErgonsEmblem } from '../components/ErgonsEmblem';
import { CircularTimer } from '../components/CircularTimer';
import {
  AnonymousAvatar,
  Badge,
  MuteToggleButton,
  Panel,
} from '../components/ui';

interface RoundResultsScreenProps {
  playerId: string;
  roomState: PublicRoomState;
  muted: boolean;
  onToggleMute: () => void;
}

export const RoundResultsScreen: React.FC<RoundResultsScreenProps> = ({
  playerId,
  roomState,
  muted,
  onToggleMute,
}) => {
  const {
    round,
    maxRounds,
    timerRemaining,
    paused,
    roundBadges,
    testSummary,
    roster,
  } = roomState;

  const ranked = useMemo(() => {
    return [...roster].sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      return b.accurateVotesCast - a.accurateVotesCast;
    });
  }, [roster]);

  return (
    <div className="min-h-[100dvh] w-full flex flex-col text-[#F1F5F9]">
      {/* TOP BAR */}
      <header className="shrink-0 min-h-[64px] px-4 sm:px-6 py-2 border-b border-[#262834] bg-[#111114]/95 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <ErgonsEmblem size="sm" />
          <div className="min-w-0">
            <p className="text-xs font-mono uppercase tracking-[0.14em] text-[#C084FC]">
              Round {round} of {maxRounds} Complete
            </p>
            <h1 className="text-base sm:text-lg font-bold tracking-tight truncate">
              Round Summary &amp; Standings
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <CircularTimer
            secondsLeft={timerRemaining}
            totalSeconds={8}
            paused={paused}
            size="md"
          />
          <MuteToggleButton muted={muted} onToggle={onToggleMute} />
        </div>
      </header>

      <main className="flex-1 max-w-[1160px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6 animate-phase-enter">
        {/* TEST VERDICT + AWARDS */}
        <section className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <Panel className="p-4 flex flex-col justify-between border-[#262834]">
            <div className="flex items-center gap-2 text-xs font-mono text-[#94A3B8]">
              {testSummary.bonusAwardedTo === 'DEVELOPERS' ? (
                <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-[#EF4444]" />
              )}
              CODE VERDICT
            </div>
            <div className="mt-2">
              <p className="text-lg font-bold text-[#F1F5F9]">
                {testSummary.passedCount} / {testSummary.totalCount} Tests Passed
              </p>
              <p className="text-xs font-mono text-[#94A3B8] mt-1">
                {testSummary.bonusAwardedTo === 'DEVELOPERS'
                  ? 'Developers earned test bonus'
                  : testSummary.bonusAwardedTo === 'BUGS'
                    ? 'Sabotage held — Bugs earned bonus'
                    : 'Round verification logged'}
              </p>
            </div>
          </Panel>

          {roundBadges.length === 0 ? (
            <Panel className="md:col-span-3 p-4 flex items-center justify-center text-xs font-mono text-[#64748B]">
              Round highlights are calculated as votes and tests complete.
            </Panel>
          ) : (
            roundBadges.map((b, i) => (
              <Panel
                key={`${b.title}-${i}`}
                className="p-4 flex flex-col justify-between border-[#7C3AED]/35 bg-[#16171C]"
              >
                <div className="flex items-center gap-2 text-xs font-mono text-[#C084FC] uppercase">
                  <Award className="w-4 h-4 text-[#7C3AED]" />
                  {b.title}
                </div>
                <div className="mt-2">
                  <p className="text-base font-bold text-[#F1F5F9] truncate">
                    {b.playerName}
                  </p>
                  <p className="text-xs text-[#94A3B8] mt-0.5">{b.detail}</p>
                </div>
              </Panel>
            ))
          )}
        </section>

        {/* UPDATED LEADERBOARD */}
        <Panel className="overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#262834] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Trophy className="w-4 h-4 text-[#7C3AED]" />
              <h2 className="text-sm font-semibold text-[#F1F5F9]">
                Updated Standings
              </h2>
            </div>
            <span className="text-xs font-mono text-[#94A3B8]">
              {round >= maxRounds
                ? `Final Podium in ${timerRemaining}s...`
                : `Next Round in ${timerRemaining}s...`}
            </span>
          </div>

          <div className="divide-y divide-[#232530]">
            {ranked.map((op, idx) => {
              const isMe = op.playerId === playerId;
              return (
                <div
                  key={op.playerId}
                  className={`px-4 sm:px-5 py-3 flex items-center justify-between gap-3 ${
                    isMe ? 'bg-[#7C3AED]/10' : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-6 text-center font-mono text-sm font-bold ${
                        idx === 0 ? 'text-[#C084FC]' : 'text-[#94A3B8]'
                      }`}
                    >
                      #{idx + 1}
                    </span>
                    <AnonymousAvatar
                      seed={op.avatarSeed}
                      label={op.name}
                      size="sm"
                      online={op.online}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-[#F1F5F9] truncate">
                          {op.name}
                        </p>
                        {isMe && <Badge tone="purple">YOU</Badge>}
                      </div>
                      <p className="text-xs text-[#64748B] truncate">
                        {op.college || `Batch ${op.batchRoom}`}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="font-mono text-base font-bold text-[#10B981]">
                      {op.points} pts
                    </p>
                    <p className="font-mono text-[11px] text-[#94A3B8]">
                      {op.accurateVotesCast} accurate{' '}
                      {op.accurateVotesCast === 1 ? 'mark' : 'marks'}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>
      </main>
    </div>
  );
};
