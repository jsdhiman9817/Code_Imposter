import React, { useMemo, useState } from 'react';
import { Activity, Search } from 'lucide-react';
import { AuditLogEntry } from '../../types';
import { Panel } from '../ui';

interface ActivityLogTabProps {
  logs: AuditLogEntry[];
}

export const ActivityLogTab: React.FC<ActivityLogTabProps> = ({ logs }) => {
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('ALL');

  const uniqueActions = useMemo(() => {
    const set = new Set(logs.map((l) => l.action));
    return ['ALL', ...Array.from(set).sort()];
  }, [logs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (actionFilter !== 'ALL' && l.action !== actionFilter) return false;
      if (!q) return true;
      return (
        l.admin.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.target.toLowerCase().includes(q) ||
        l.detail.toLowerCase().includes(q)
      );
    });
  }, [logs, search, actionFilter]);

  return (
    <Panel className="overflow-hidden">
      <div className="px-4 py-3 border-b border-[#262834] bg-[#111114] flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-[#7C3AED]" />
          <h2 className="text-xs font-mono font-semibold uppercase tracking-wider">
            Immutable Admin &amp; Security Log (Read-Only)
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search admin, action, details..."
              className="min-h-[38px] pl-8 pr-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs font-mono text-[#F1F5F9] w-56"
            />
          </div>
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="min-h-[38px] px-2.5 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs font-mono text-[#F1F5F9]"
          >
            {uniqueActions.map((act) => (
              <option key={act} value={act}>
                {act}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="overflow-x-auto max-h-[540px]">
        <table className="w-full min-w-[700px] text-left border-collapse">
          <thead className="sticky top-0 bg-[#111114] z-10">
            <tr className="border-b border-[#262834] font-mono text-[10px] uppercase text-[#94A3B8]">
              <th className="py-2.5 px-4">Time</th>
              <th className="py-2.5 px-4">Admin</th>
              <th className="py-2.5 px-4">Action</th>
              <th className="py-2.5 px-4">Target</th>
              <th className="py-2.5 px-4">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#232530] text-xs font-mono">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-[#64748B]">
                  No log entries match this filter.
                </td>
              </tr>
            ) : (
              filtered.map((entry) => (
                <tr key={entry.id} className="hover:bg-[#111114]/60">
                  <td className="py-2.5 px-4 text-[#94A3B8] whitespace-nowrap">
                    {entry.timestamp}
                  </td>
                  <td className="py-2.5 px-4 text-[#F1F5F9]">{entry.admin}</td>
                  <td className="py-2.5 px-4">
                    <span className="px-2 py-0.5 rounded bg-[#111114] border border-[#262834] text-[10px] text-[#C084FC]">
                      {entry.action}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-[#94A3B8]">{entry.target}</td>
                  <td className="py-2.5 px-4 font-sans text-[#E2E8F0]">
                    {entry.detail}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
};
