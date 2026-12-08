import React, { useMemo, useState } from 'react';
import { ArrowUpDown, Check, Download, Trophy } from 'lucide-react';
import { AdminOperative } from '../../types';
import { Badge, Button, Panel } from '../ui';

interface ScoresTabProps {
  operatives: AdminOperative[];
  onAdjustScore: (
    player: AdminOperative,
    newPoints: number,
    reason: string
  ) => Promise<void>;
}

export const ScoresTab: React.FC<ScoresTabProps> = ({
  operatives,
  onAdjustScore,
}) => {
  const [sortBy, setSortBy] = useState<'points' | 'name'>('points');
  const [sortAsc, setSortAsc] = useState(false);
  const [editingPlayer, setEditingPlayer] = useState<AdminOperative | null>(
    null
  );
  const [pointsInput, setPointsInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [saving, setSaving] = useState(false);

  const sorted = useMemo(() => {
    return [...operatives].sort((a, b) => {
      if (sortBy === 'name') {
        return sortAsc
          ? a.name.localeCompare(b.name)
          : b.name.localeCompare(a.name);
      }
      return sortAsc ? a.points - b.points : b.points - a.points;
    });
  }, [operatives, sortBy, sortAsc]);

  const toggleSort = (col: 'points' | 'name') => {
    if (sortBy === col) setSortAsc((v) => !v);
    else {
      setSortBy(col);
      setSortAsc(col === 'name');
    }
  };

  const openAdjust = (op: AdminOperative) => {
    setEditingPlayer(op);
    setPointsInput(String(op.points));
    setReasonInput('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlayer || !reasonInput.trim() || saving) return;
    setSaving(true);
    try {
      await onAdjustScore(
        editingPlayer,
        Math.max(0, Math.round(Number(pointsInput) || 0)),
        reasonInput.trim()
      );
      setEditingPlayer(null);
      setReasonInput('');
    } finally {
      setSaving(false);
    }
  };

  const exportWinnersCsv = () => {
    const ranked = [...operatives].sort((a, b) => b.points - a.points);
    const header =
      'rank,winner_tier,player_id,name,college,batch_room,role,r1_points,r2_points,r3_points,total_points,warnings,status\n';
    const rows = ranked
      .map((op, i) => {
        const tier =
          i === 0 && op.points > 0
            ? '1st Winner'
            : i === 1 && op.points > 0
              ? '2nd Runner-Up'
              : i === 2 && op.points > 0
                ? '3rd Place'
                : 'Participant';
        return `${i + 1},"${tier}","${op.playerId}","${op.name}","${op.college}","${
          op.batchRoom
        }",${op.role || 'DEVELOPER'},${op.roundPoints?.[1] ?? 0},${
          op.roundPoints?.[2] ?? 0
        },${op.roundPoints?.[3] ?? 0},${op.points},${op.warnings},${
          op.credentialStatus
        }`;
      })
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'code-imposter-final-results-winners.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <Panel className="overflow-hidden">
        <div className="px-4 py-3 border-b border-[#262834] bg-[#111114] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Trophy className="w-4 h-4 text-[#7C3AED]" />
            <h2 className="text-xs font-mono font-semibold uppercase tracking-wider">
              Standings &amp; Per-Round Breakdown
            </h2>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden sm:inline font-mono text-[10px] text-[#94A3B8]">
              Manual adjustments require an audit reason
            </span>
            <Button variant="primary" onClick={exportWinnersCsv}>
              <Download className="w-3.5 h-3.5" />
              Export Full Results &amp; Winners (CSV)
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[520px]">
          <table className="w-full min-w-[740px] text-left border-collapse">
            <thead className="sticky top-0 bg-[#111114] z-10">
              <tr className="border-b border-[#262834] font-mono text-[10px] uppercase text-[#94A3B8]">
                <th className="py-2.5 px-4">Rank</th>
                <th className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="inline-flex items-center gap-1 cursor-pointer hover:text-[#F1F5F9]"
                  >
                    Player <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4">Role</th>
                <th className="py-2.5 px-4">R1</th>
                <th className="py-2.5 px-4">R2</th>
                <th className="py-2.5 px-4">R3</th>
                <th className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort('points')}
                    className="inline-flex items-center gap-1 cursor-pointer hover:text-[#F1F5F9]"
                  >
                    Total <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4 text-right">Adjust</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232530] text-xs font-mono">
              {sorted.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-[#64748B]">
                    No player scores recorded yet.
                  </td>
                </tr>
              ) : (
                sorted.map((op, idx) => (
                  <tr key={op.playerId} className="hover:bg-[#111114]/60">
                    <td className="py-2.5 px-4 font-bold text-[#94A3B8]">
                      #{idx + 1}
                    </td>
                    <td className="py-2.5 px-4">
                      <p className="font-sans font-semibold text-[#F1F5F9]">
                        {op.name}
                      </p>
                      <p className="text-[11px] text-[#94A3B8]">
                        {op.college || `Batch ${op.batchRoom}`}
                      </p>
                    </td>
                    <td className="py-2.5 px-4">
                      <Badge
                        tone={
                          op.role === 'BUG'
                            ? 'crimson'
                            : op.role === 'DEBUGGER'
                              ? 'amber'
                              : 'emerald'
                        }
                      >
                        {op.role}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-4 text-[#94A3B8]">
                      {op.roundPoints?.[1] ?? 0}
                    </td>
                    <td className="py-2.5 px-4 text-[#94A3B8]">
                      {op.roundPoints?.[2] ?? 0}
                    </td>
                    <td className="py-2.5 px-4 text-[#94A3B8]">
                      {op.roundPoints?.[3] ?? 0}
                    </td>
                    <td className="py-2.5 px-4 text-[#10B981] font-bold text-sm">
                      {op.points}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <Button
                        variant="secondary"
                        onClick={() => openAdjust(op)}
                        className="min-h-[34px] px-3 text-[10px]"
                      >
                        Adjust Score
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Score Adjustment Modal with Mandatory Reason */}
      {editingPlayer && (
        <div className="fixed inset-0 z-50 bg-[#0A0A0C]/80 backdrop-blur-sm flex items-center justify-center p-4">
          <Panel className="max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-bold text-[#F1F5F9]">
              Adjust Score — {editingPlayer.name}
            </h3>
            <form onSubmit={handleSave} className="space-y-3">
              <div>
                <label className="block font-mono text-[10px] uppercase text-[#94A3B8] mb-1">
                  New Total Score (non-negative)
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={pointsInput}
                  onChange={(e) => setPointsInput(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] font-mono text-sm text-[#F1F5F9]"
                />
              </div>

              <div>
                <label className="block font-mono text-[10px] uppercase text-[#94A3B8] mb-1">
                  Required Audit Reason
                </label>
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={reasonInput}
                  onChange={(e) => setReasonInput(e.target.value)}
                  placeholder="e.g. Disconnection compensation / test glitch"
                  className="w-full min-h-[42px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs text-[#F1F5F9]"
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setEditingPlayer(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={saving || !reasonInput.trim()}
                >
                  <Check className="w-4 h-4" />
                  {saving ? 'Saving...' : 'Save Adjustment'}
                </Button>
              </div>
            </form>
          </Panel>
        </div>
      )}
    </div>
  );
};
