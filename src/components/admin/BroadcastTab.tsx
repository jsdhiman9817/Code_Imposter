import React, { useState } from 'react';
import { Radio, Send } from 'lucide-react';
import { AdminOperative, BroadcastHistoryRow } from '../../types';
import { Button, Panel } from '../ui';

interface BroadcastTabProps {
  operatives: AdminOperative[];
  history: BroadcastHistoryRow[];
  onSend: (payload: {
    message: string;
    targetType: 'all' | 'room' | 'member';
    targetId?: string | null;
    duration: number;
  }) => Promise<void>;
}

export const BroadcastTab: React.FC<BroadcastTabProps> = ({
  operatives,
  history,
  onSend,
}) => {
  const [targetType, setTargetType] = useState<'all' | 'room' | 'member'>('all');
  const [targetId, setTargetId] = useState('');
  const [duration, setDuration] = useState(8);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim() || sending) return;
    setSending(true);
    try {
      const resolvedMember = targetId || operatives[0]?.playerId || null;
      await onSend({
        message: message.trim(),
        targetType,
        targetId:
          targetType === 'member'
            ? resolvedMember
            : targetType === 'room'
              ? 'ROOM-01'
              : null,
        duration,
      });
      setMessage('');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <Panel className="overflow-hidden">
        <div className="px-4 py-3 border-b border-[#262834] bg-[#111114] flex items-center gap-2">
          <Radio className="w-4 h-4 text-[#7C3AED]" />
          <h2 className="text-xs font-mono font-semibold uppercase tracking-wider">
            Dispatch Live Broadcast Banner
          </h2>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-mono text-[10px] uppercase text-[#94A3B8] mb-1">
                Target Audience
              </label>
              <select
                value={targetType}
                onChange={(e) =>
                  setTargetType(e.target.value as 'all' | 'room' | 'member')
                }
                className="w-full min-h-[44px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs font-mono text-[#F1F5F9]"
              >
                <option value="all">Everyone</option>
                <option value="room">One Room (ROOM-01)</option>
                <option value="member">One Player</option>
              </select>
            </div>

            {targetType === 'member' && (
              <div>
                <label className="block font-mono text-[10px] uppercase text-[#94A3B8] mb-1">
                  Select Player
                </label>
                <select
                  value={targetId || operatives[0]?.playerId || ''}
                  onChange={(e) => setTargetId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs font-mono text-[#F1F5F9]"
                >
                  {operatives.map((op) => (
                    <option key={op.playerId} value={op.playerId}>
                      {op.name} (Batch {op.batchRoom})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block font-mono text-[10px] uppercase text-[#94A3B8] mb-1">
                Banner Duration ({duration}s)
              </label>
              <select
                value={duration}
                onChange={(e) => setDuration(Number(e.target.value))}
                className="w-full min-h-[44px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs font-mono text-[#F1F5F9]"
              >
                {[5, 6, 7, 8, 9, 10].map((sec) => (
                  <option key={sec} value={sec}>
                    {sec} seconds
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              maxLength={300}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Enter broadcast banner text for players..."
              className="flex-1 min-h-[44px] px-3.5 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:border-[#7C3AED] focus:outline-none"
            />
            <Button
              type="submit"
              variant="primary"
              disabled={sending || !message.trim()}
            >
              <Send className="w-4 h-4" />
              {sending ? 'Sending...' : 'Send Broadcast'}
            </Button>
          </div>
        </form>
      </Panel>

      {/* Broadcast History */}
      <Panel className="overflow-hidden">
        <div className="px-4 py-3 border-b border-[#262834] bg-[#111114]">
          <h3 className="text-xs font-mono font-semibold uppercase tracking-wider">
            Sent Broadcast History ({history.length})
          </h3>
        </div>
        <div className="overflow-x-auto max-h-[380px]">
          <table className="w-full min-w-[560px] text-left border-collapse">
            <thead className="sticky top-0 bg-[#111114]">
              <tr className="border-b border-[#262834] font-mono text-[10px] uppercase text-[#94A3B8]">
                <th className="py-2.5 px-4">Time</th>
                <th className="py-2.5 px-4">Sent By</th>
                <th className="py-2.5 px-4">Target</th>
                <th className="py-2.5 px-4">Dur</th>
                <th className="py-2.5 px-4">Message</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232530] text-xs font-mono">
              {history.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-6 text-center text-[#64748B]"
                  >
                    No broadcasts dispatched yet.
                  </td>
                </tr>
              ) : (
                history.map((b) => (
                  <tr key={b.id} className="hover:bg-[#111114]/60">
                    <td className="py-2.5 px-4 text-[#94A3B8] whitespace-nowrap">
                      {new Date(b.sent_at).toLocaleTimeString()}
                    </td>
                    <td className="py-2.5 px-4 text-[#C084FC]">{b.sent_by}</td>
                    <td className="py-2.5 px-4 text-[#94A3B8]">{b.target}</td>
                    <td className="py-2.5 px-4 text-[#94A3B8]">{b.duration}s</td>
                    <td className="py-2.5 px-4 font-sans text-[#F1F5F9]">
                      {b.message}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
};
