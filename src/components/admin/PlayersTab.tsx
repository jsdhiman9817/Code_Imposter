import React, { useMemo, useState } from 'react';
import { AlertTriangle, Eye, MonitorUp, Search, Users } from 'lucide-react';
import { AdminOperative } from '../../types';
import { AnonymousAvatar, Badge, Panel } from '../ui';

interface PlayersTabProps {
  operatives: AdminOperative[];
  selectedPlayerId: string | null;
  onSelectPlayer: (player: AdminOperative) => void;
}

export const PlayersTab: React.FC<PlayersTabProps> = ({
  operatives,
  selectedPlayerId,
  onSelectPlayer,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'online' | 'warned' | 'blocked'>(
    'all'
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return operatives.filter((op) => {
      if (filter === 'online' && !op.online) return false;
      if (filter === 'warned' && op.warnings === 0) return false;
      if (filter === 'blocked' && op.credentialStatus !== 'blocked') {
        return false;
      }
      if (!q) return true;
      return (
        op.name.toLowerCase().includes(q) ||
        op.college.toLowerCase().includes(q) ||
        op.role.toLowerCase().includes(q) ||
        op.batchRoom.includes(q)
      );
    });
  }, [operatives, search, filter]);

  const onlineCount = operatives.filter((op) => op.online).length;
  const attentionCount = operatives.filter(
    (op) => op.warnings > 0 || op.credentialStatus === 'blocked'
  ).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.12em] text-[#A78BFA]">
            Live event
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-[#F7F6FB]">
            Players
          </h1>
          <p className="mt-1 text-sm text-[#A1A1B2]">
            Select someone to view their activity and account controls.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { label: 'Total players', value: operatives.length },
            { label: 'Online now', value: onlineCount },
            {
              label: 'Sharing screens',
              value: operatives.filter((op) => op.screenSharing).length,
            },
            { label: 'Needs attention', value: attentionCount },
          ].map(({ label, value }) => (
            <div
              key={label}
              className="min-w-[110px] rounded-lg border border-[#292936] bg-[#15151C] px-3 py-2.5"
            >
              <p className="text-[11px] text-[#858597]">{label}</p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#F1F5F9]">
                {value}
              </p>
            </div>
          ))}
        </div>
      </div>

      <Panel className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#858597]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Find a player..."
            aria-label="Find a player by name, college, role, or batch"
            className="min-h-[42px] w-full rounded-lg border border-[#343340] bg-[#0F0F15] pl-9 pr-3 text-sm text-[#F1F5F9] placeholder:text-[#777787] focus:border-[#A78BFA] focus:outline-none focus:ring-2 focus:ring-[#7C3AED]/30"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(['all', 'online', 'warned', 'blocked'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              aria-pressed={filter === f}
              className={`min-h-[40px] rounded-lg border px-3 text-sm font-medium capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A78BFA] ${
                filter === f
                  ? 'border-[#8B5CF6] bg-[#7C3AED]/15 text-[#E9DDFF]'
                  : 'border-[#292936] bg-[#15151C] text-[#A1A1B2] hover:border-[#49475A] hover:text-[#F1F5F9]'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </Panel>

      {filtered.length === 0 ? (
        <Panel className="p-10 text-center">
          <Users className="mx-auto mb-3 h-7 w-7 text-[#858597]" />
          <p className="font-medium text-[#F1F5F9]">No players found</p>
          <p className="mt-1 text-sm text-[#858597]">
            Try a different search or filter.
          </p>
        </Panel>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {filtered.map((op) => {
            const isSelected = op.playerId === selectedPlayerId;
            const roleTone =
              op.role === 'BUG'
                ? 'crimson'
                : op.role === 'DEBUGGER'
                  ? 'amber'
                  : 'emerald';

            return (
              <button
                key={op.playerId}
                type="button"
                onClick={() => onSelectPlayer(op)}
                className={`flex min-h-[190px] cursor-pointer flex-col justify-between gap-3 rounded-xl border p-4 text-left transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A78BFA] ${
                  isSelected
                    ? 'border-[#8B5CF6] bg-[#1B1828] shadow-[0_0_0_1px_rgba(139,92,246,0.18)]'
                    : op.warnings >= 2 || op.credentialStatus === 'blocked'
                      ? 'border-[#EF4444]/35 bg-[#17151A] hover:border-[#EF4444]/60'
                      : 'border-[#292936] bg-[#15151C] hover:-translate-y-0.5 hover:border-[#555267] hover:bg-[#191921]'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <AnonymousAvatar
                        label={op.name}
                        online={op.online}
                        active={isSelected}
                        size="md"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#F1F5F9]">
                          {op.name}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-[#858597]">
                          {op.college || `Batch ${op.batchRoom}`}
                        </p>
                      </div>
                    </div>
                    <Badge tone={roleTone} className="shrink-0 text-[10px]">
                      {op.role.toLowerCase()}
                    </Badge>
                  </div>

                  <div className="flex items-center gap-2 text-xs">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        op.online ? 'bg-[#34D399]' : 'bg-[#666675]'
                      }`}
                    />
                    <span className={op.online ? 'text-[#6EE7B7]' : 'text-[#858597]'}>
                      {op.online ? 'Online' : 'Offline'}
                    </span>
                    <span className="text-[#555564]">·</span>
                    <span className="text-[#A1A1B2]">Batch {op.batchRoom}</span>
                  </div>

                  {op.screenSharing && (
                    <div className="rounded-lg border border-[#10B981]/25 bg-[#10B981]/[0.06] px-2.5 py-2">
                      <div className="flex items-center gap-2 text-xs font-medium text-[#A7F3D0]">
                        <MonitorUp className="h-3.5 w-3.5 shrink-0" />
                        <span>Screen sharing active</span>
                      </div>
                      {op.screenSharingWarning && (
                        <p className="mt-1 pl-[22px] text-[10px] leading-4 text-[#FCD34D]">
                          {op.screenSharingWarning}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between border-t border-[#292936] pt-3">
                  <span className="font-mono text-sm font-semibold tabular-nums text-[#6EE7B7]">
                    {op.points} <span className="text-xs font-normal text-[#858597]">points</span>
                  </span>
                  <div className="flex items-center gap-2 text-xs">
                    {op.viewedByAdmin && (
                      <span className="inline-flex items-center gap-1 text-[#C4B5FD]">
                        <Eye className="h-3.5 w-3.5" />
                        {op.viewedByAdmin}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 ${
                        op.warnings >= 2
                          ? 'border-[#EF4444]/30 bg-[#EF4444]/10 text-[#FCA5A5]'
                          : op.warnings === 1
                            ? 'border-[#F59E0B]/30 bg-[#F59E0B]/10 text-[#FCD34D]'
                            : 'border-[#292936] text-[#858597]'
                      }`}
                    >
                      {op.warnings > 0 && <AlertTriangle className="h-3.5 w-3.5" />}
                      {op.warnings} warnings
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
