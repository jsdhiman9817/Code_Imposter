import React, { useMemo, useState } from 'react';
import { Award, Bug, Code2, Crown, Search, Trophy } from 'lucide-react';
import { ErgonsEmblem } from '../components/ErgonsEmblem';
import { RoleType, RosterOperative, RoundBadge } from '../types';
import {
  AnonymousAvatar,
  Badge,
  MuteToggleButton,
  Panel,
} from '../components/ui';

interface LeaderboardScreenProps {
  roster: RosterOperative[];
  myPlayerId?: string;
  roundBadges?: RoundBadge[];
  muted: boolean;
  onToggleMute: () => void;
}

function RoleTag({ role }: { role: RoleType | null }) {
  const r = role || 'DEVELOPER';
  const tone =
    r === 'BUG' ? 'crimson' : r === 'DEBUGGER' ? 'amber' : 'emerald';
  const Icon = r === 'BUG' ? Bug : r === 'DEBUGGER' ? Search : Code2;

  return (
    <Badge tone={tone}>
      <Icon className="w-3 h-3" />
      {r}
    </Badge>
  );
}

export const LeaderboardScreen: React.FC<LeaderboardScreenProps> = ({
  roster,
  myPlayerId,
  roundBadges = [],
  muted,
  onToggleMute,
}) => {
  const [roleFilter, setRoleFilter] = useState<'ALL' | RoleType>('ALL');

  const ranked = useMemo(() => {
    return [...roster].sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      return b.accurateVotesCast - a.accurateVotesCast;
    });
  }, [roster]);

  const topThree = ranked.slice(0, 3);

  const filteredRoster = useMemo(() => {
    if (roleFilter === 'ALL') return ranked;
    return ranked.filter((o) => o.role === roleFilter);
  }, [ranked, roleFilter]);

  return (
    <div className="min-h-[100dvh] w-full flex flex-col text-[#F1F5F9] pb-10">
      {/* HEADER */}
      <header className="border-b border-[#262834] bg-[#111114]/95 px-4 sm:px-6 py-4">
        <div className="max-w-[1280px] mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <ErgonsEmblem size="md" />
            <div className="min-w-0">
              <div className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#C084FC] font-semibold">
                MATCH COMPLETE • ALL ROLES REVEALED
              </div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight truncate">
                Final Podium &amp; Leaderboard
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <Badge tone="purple">
              <Trophy className="w-3.5 h-3.5" />
              Season Standings
            </Badge>
            <MuteToggleButton muted={muted} onToggle={onToggleMute} />
          </div>
        </div>
      </header>

      {/* MAIN PODIUM (LEFT) + FULL RANKING LIST (RIGHT) */}
      <main className="max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 animate-phase-enter">
        {/* LEFT COLUMN: TOP 3 PODIUM + FINAL ROUND BADGES */}
        <section className="lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-mono uppercase tracking-[0.14em] text-[#94A3B8]">
              Top 3 Podium
            </h2>
            <span className="text-[11px] font-mono text-[#64748B]">
              Tie-breaker: accurate marks
            </span>
          </div>

          {topThree.length === 0 ? (
            <Panel className="p-6 text-center text-xs font-mono text-[#64748B]">
              No ranked operatives yet.
            </Panel>
          ) : (
            <div className="space-y-3">
              {/* #1 CHAMPION HERO CARD */}
              {topThree[0] && (
                <Panel className="p-5 border-[#7C3AED] bg-gradient-to-b from-[#1D182D] to-[#16171C] shadow-[0_0_28px_rgba(124,58,237,0.2)]">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <AnonymousAvatar
                        seed={topThree[0].avatarSeed}
                        label={topThree[0].name}
                        size="lg"
                        online={topThree[0].online}
                        active
                      />
                      <div className="min-w-0">
                        <div className="inline-flex items-center gap-1.5 text-xs font-mono text-[#C084FC] font-bold">
                          <Crown className="w-4 h-4 text-[#F59E0B]" />
                          1ST PLACE
                        </div>
                        <h3 className="text-xl font-bold text-[#F1F5F9] truncate mt-0.5">
                          {topThree[0].name}
                        </h3>
                        <p className="text-xs text-[#94A3B8] truncate">
                          {topThree[0].college || `Batch ${topThree[0].batchRoom}`}
                        </p>
                      </div>
                    </div>
                    <RoleTag role={topThree[0].role} />
                  </div>

                  <div className="mt-4 pt-3 border-t border-[#262834] flex items-center justify-between text-xs font-mono">
                    <span className="text-[#94A3B8]">
                      Accuracy: {topThree[0].voteAccuracy}%
                    </span>
                    <span className="text-2xl font-bold text-[#10B981]">
                      {topThree[0].points} pts
                    </span>
                  </div>
                </Panel>
              )}

              {/* #2 AND #3 CARDS */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
                {topThree.slice(1).map((op, idx) => (
                  <Panel key={op.playerId} className="p-4 border-[#262834]">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="font-mono text-lg font-bold text-[#94A3B8] w-7">
                          #{idx + 2}
                        </span>
                        <AnonymousAvatar
                          seed={op.avatarSeed}
                          label={op.name}
                          size="md"
                          online={op.online}
                        />
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold text-[#F1F5F9] truncate">
                            {op.name}
                          </h3>
                          <p className="text-xs text-[#94A3B8] truncate">
                            {op.college || `Batch ${op.batchRoom}`}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        <p className="font-mono text-lg font-bold text-[#F1F5F9]">
                          {op.points} pts
                        </p>
                        <RoleTag role={op.role} />
                      </div>
                    </div>
                  </Panel>
                ))}
              </div>
            </div>
          )}

          {/* BADGES SUMMARY */}
          {roundBadges.length > 0 && (
            <Panel className="p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-mono text-[#C084FC] uppercase">
                <Award className="w-4 h-4 text-[#7C3AED]" />
                Final Match Awards
              </div>
              {roundBadges.map((b, i) => (
                <div
                  key={`${b.title}-${i}`}
                  className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-[#232530] last:border-b-0"
                >
                  <span className="text-[#94A3B8]">{b.title}</span>
                  <span className="font-semibold text-[#F1F5F9]">
                    {b.playerName}
                  </span>
                </div>
              ))}
            </Panel>
          )}
        </section>

        {/* RIGHT COLUMN: FULL RANKING LIST */}
        <section className="lg:col-span-7 flex flex-col min-h-0">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h2 className="text-xs font-mono uppercase tracking-[0.14em] text-[#94A3B8]">
              Full Standings ({filteredRoster.length})
            </h2>

            <div className="flex flex-wrap gap-1.5">
              {(['ALL', 'DEVELOPER', 'BUG', 'DEBUGGER'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setRoleFilter(f)}
                  className={`min-h-[44px] px-3 rounded-[6px] font-mono text-[11px] uppercase border cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED] ${
                    roleFilter === f
                      ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                      : 'bg-[#16171C] border-[#262834] text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          <Panel className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[540px]">
              <thead>
                <tr className="border-b border-[#262834] bg-[#111114] font-mono text-[11px] uppercase tracking-wider text-[#94A3B8]">
                  <th className="py-3 px-4">Rank</th>
                  <th className="py-3 px-4">Operative</th>
                  <th className="py-3 px-4">True Role</th>
                  <th className="py-3 px-4">Marks</th>
                  <th className="py-3 px-4 text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232530] text-sm">
                {filteredRoster.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-8 text-center font-mono text-xs text-[#64748B]"
                    >
                      No operatives match this role filter.
                    </td>
                  </tr>
                ) : (
                  filteredRoster.map((op) => {
                    const overallRank =
                      ranked.findIndex((r) => r.playerId === op.playerId) + 1;
                    const isMe = Boolean(myPlayerId && op.playerId === myPlayerId);
                    return (
                      <tr
                        key={op.playerId}
                        className={isMe ? 'bg-[#7C3AED]/10' : ''}
                      >
                        <td className="py-3 px-4 font-mono font-bold text-[#94A3B8]">
                          #{overallRank}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <AnonymousAvatar
                              seed={op.avatarSeed}
                              label={op.name}
                              size="sm"
                              online={op.online}
                            />
                            <div>
                              <p className="font-semibold text-[#F1F5F9]">
                                {op.name}{' '}
                                {isMe && (
                                  <span className="text-[10px] font-mono text-[#C084FC] ml-1">
                                    (YOU)
                                  </span>
                                )}
                              </p>
                              <p className="text-xs text-[#64748B]">
                                {op.college || `Batch ${op.batchRoom}`}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <RoleTag role={op.role} />
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-[#94A3B8]">
                          {op.accurateVotesCast} correct ({op.voteAccuracy}%)
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-[#10B981]">
                          {op.points}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </Panel>
        </section>
      </main>
    </div>
  );
};
