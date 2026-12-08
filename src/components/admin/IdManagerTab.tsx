import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Ban,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  KeyRound,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  AdminOperative,
  CreatedCredentialItem,
  CredentialStatus,
} from '../../types';
import { Button, Panel } from '../ui';

interface IdManagerTabProps {
  operatives: AdminOperative[];
  eventValidFrom?: string | null;
  onSetEventSchedule?: (validFrom: string | null) => Promise<void>;
  onCreate: (payload: {
    name?: string;
    college?: string;
    whatsapp?: string;
    email?: string;
    batchRoom?: string;
    count?: number;
    csvText?: string;
    assignedRole?: 'AUTO' | 'DEVELOPER' | 'BUG' | 'DEBUGGER';
  }) => Promise<CreatedCredentialItem[]>;
  onBlockToggle: (op: AdminOperative) => Promise<void>;
  onReset: (op: AdminOperative) => Promise<void>;
  onDelete: (op: AdminOperative) => Promise<void>;
}

type SortKey = 'name' | 'batchRoom' | 'credentialStatus' | 'lastActive';

export const IdManagerTab: React.FC<IdManagerTabProps> = ({
  operatives,
  eventValidFrom,
  onSetEventSchedule,
  onCreate,
  onBlockToggle,
  onReset,
  onDelete,
}) => {
  const [mode, setMode] = useState<'single' | 'bulk' | 'csv'>('single');
  const [batchRoom, setBatchRoom] = useState('01');
  const [assignedRole, setAssignedRole] = useState<
    'AUTO' | 'DEVELOPER' | 'BUG' | 'DEBUGGER'
  >('AUTO');
  const [scheduleInput, setScheduleInput] = useState(() =>
    eventValidFrom
      ? new Date(
          new Date(eventValidFrom).getTime() -
            new Date(eventValidFrom).getTimezoneOffset() * 60000
        )
          .toISOString()
          .slice(0, 16)
      : ''
  );
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [name, setName] = useState('');
  const [college, setCollege] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [email, setEmail] = useState('');
  const [bulkCount, setBulkCount] = useState(5);
  const [csvText, setCsvText] = useState('');
  const [creating, setCreating] = useState(false);

  const [freshBatch, setFreshBatch] = useState<CreatedCredentialItem[]>([]);
  const [sessionPlainById, setSessionPlainById] = useState<
    Record<string, string>
  >({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | CredentialStatus>(
    'all'
  );
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortAsc, setSortAsc] = useState(true);
  const [confirmRow, setConfirmRow] = useState<{
    kind: 'block' | 'delete';
    op: AdminOperative;
  } | null>(null);

  const filteredSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = operatives.filter((op) => {
      if (statusFilter !== 'all' && op.credentialStatus !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        op.name.toLowerCase().includes(q) ||
        op.college.toLowerCase().includes(q) ||
        op.batchRoom.includes(q) ||
        op.credentialStatus.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      const va = String(a[sortKey] || '').toLowerCase();
      const vb = String(b[sortKey] || '').toLowerCase();
      return sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
    });
  }, [operatives, search, statusFilter, sortKey, sortAsc]);

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortAsc((v) => !v);
    else {
      setSortKey(k);
      setSortAsc(true);
    }
  };

  const handleSubmitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      let created: CreatedCredentialItem[] = [];
      if (mode === 'single') {
        created = await onCreate({
          name: name.trim(),
          college: college.trim(),
          whatsapp: whatsapp.trim(),
          email: email.trim(),
          batchRoom,
          assignedRole,
        });
        setName('');
        setCollege('');
        setWhatsapp('');
        setEmail('');
      } else if (mode === 'bulk') {
        created = await onCreate({ count: bulkCount, batchRoom, assignedRole });
      } else {
        created = await onCreate({ csvText, batchRoom, assignedRole });
        setCsvText('');
      }
      if (created.length > 0) {
        setFreshBatch(created);
        setSessionPlainById((prev) => {
          const next = { ...prev };
          created.forEach((c) => {
            next[c.id] = c.plainCode;
          });
          return next;
        });
      }
    } finally {
      setCreating(false);
    }
  };

  const handleCopyPlain = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(code);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const downloadFreshPlainCsv = () => {
    if (freshBatch.length === 0) return;
    const header =
      'access_id,name,college,batch_room,assigned_role,account_type,status\n';
    const rows = freshBatch
      .map(
        (c) =>
          `"${c.plainCode}","${c.name}","${c.college}","${c.batchRoom}",${
            c.assignedRole || assignedRole
          },${c.accountType},${c.status}`
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ergons-new-ids-batch-${batchRoom}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadDirectoryCsv = () => {
    const header =
      'credential_id,access_id_if_created_this_session,name,college,batch_room,assigned_role,status,last_active,points,warnings\n';
    const rows = filteredSorted
      .map(
        (o) =>
          `"${o.playerId}","${sessionPlainById[o.playerId] || ''}","${o.name}","${
            o.college
          }","${o.batchRoom}",${o.assignedRole || o.role || 'AUTO'},${
            o.credentialStatus
          },"${o.lastActive}",${o.points},${o.warnings}`
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ergons-all-server-ids.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const isCurrentlyLocked = Boolean(
    eventValidFrom && Date.now() < new Date(eventValidFrom).getTime()
  );

  return (
    <div className="space-y-6">
      {/* Event ID Activation Schedule */}
      {onSetEventSchedule && (
        <Panel className="p-4 border-[#262834] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#A78BFA]" />
              <div>
                <h3 className="text-xs font-mono font-semibold uppercase tracking-wider text-[#F1F5F9]">
                  Event ID Activation Schedule
                </h3>
                <p className="text-[11px] text-[#94A3B8]">
                  {isCurrentlyLocked
                    ? `Participant logins are LOCKED until ${new Date(
                        eventValidFrom!
                      ).toLocaleString()}`
                    : eventValidFrom
                      ? `IDs became valid at ${new Date(
                          eventValidFrom
                        ).toLocaleString()}`
                      : 'Participant IDs are currently VALID for immediate login.'}
                </p>
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-1 font-mono text-[10px] font-semibold uppercase ${
                isCurrentlyLocked
                  ? 'bg-[#F59E0B]/15 text-[#FCD34D] border border-[#F59E0B]/30'
                  : 'bg-[#10B981]/15 text-[#6EE7B7] border border-[#10B981]/30'
              }`}
            >
              {isCurrentlyLocked ? 'Locked Until Start' : 'Open For Login'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="datetime-local"
              value={scheduleInput}
              onChange={(e) => setScheduleInput(e.target.value)}
              className="min-h-[40px] px-3 rounded-xl bg-[#0A0A0C] border border-[#262834] font-mono text-xs text-[#F1F5F9]"
            />
            <Button
              variant="primary"
              disabled={!scheduleInput || savingSchedule}
              onClick={async () => {
                if (!scheduleInput) return;
                setSavingSchedule(true);
                try {
                  await onSetEventSchedule(new Date(scheduleInput).toISOString());
                } finally {
                  setSavingSchedule(false);
                }
              }}
            >
              Set Start Time
            </Button>
            {eventValidFrom && (
              <Button
                variant="secondary"
                disabled={savingSchedule}
                onClick={async () => {
                  setSavingSchedule(true);
                  try {
                    setScheduleInput('');
                    await onSetEventSchedule(null);
                  } finally {
                    setSavingSchedule(false);
                  }
                }}
              >
                Unlock Now
              </Button>
            )}
          </div>
        </Panel>
      )}
      {/* One-Time Created Plain IDs Banner */}
      {freshBatch.length > 0 && (
        <Panel className="p-4 border-[#10B981] bg-[#0F1B17] space-y-3 animate-phase-enter">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-mono text-xs font-bold uppercase tracking-wider text-[#10B981]">
                SAVE THESE PLAIN ACCESS IDs NOW ({freshBatch.length} GENERATED)
              </p>
              <p className="text-xs text-[#94A3B8]">
                Only cryptographic hashes are saved in the database. Plain IDs
                cannot be viewed again after closing this panel.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="success" onClick={downloadFreshPlainCsv}>
                <Download className="w-3.5 h-3.5" />
                Download Batch CSV
              </Button>
              <button
                type="button"
                onClick={() => setFreshBatch([])}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded border border-[#262834] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                aria-label="Close created IDs"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="max-h-52 overflow-y-auto divide-y divide-[#1E332A] rounded border border-[#1E332A] bg-[#0A0A0C]">
            {freshBatch.map((item) => (
              <div
                key={item.id}
                className="px-3 py-2 flex items-center justify-between gap-3 text-xs font-mono"
              >
                <div className="min-w-0">
                  <span className="text-[#F1F5F9] font-semibold">
                    {item.name}
                  </span>{' '}
                  <span className="text-[#64748B]">({item.college || 'Unassigned'})</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <code className="px-2 py-1 rounded bg-[#16171C] text-[#10B981] font-bold">
                    {item.plainCode}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyPlain(item.plainCode)}
                    className="p-1.5 rounded border border-[#262834] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                    aria-label={`Copy ${item.plainCode}`}
                  >
                    {copiedId === item.plainCode ? (
                      <Check className="w-3.5 h-3.5 text-[#10B981]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {/* Creation Form */}
      <Panel className="overflow-hidden">
        <div className="px-4 py-3 border-b border-[#262834] bg-[#111114] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#7C3AED]" />
            <h2 className="text-xs font-mono font-semibold uppercase tracking-wider">
              Create Participant Access IDs (EGS/P&lt;ROOM&gt;-&lt;RANDOM&gt;)
            </h2>
          </div>

          <div className="flex items-center gap-1.5">
            {(['single', 'bulk', 'csv'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`min-h-[36px] px-3 rounded-[6px] border font-mono text-[11px] uppercase cursor-pointer ${
                  mode === m
                    ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                    : 'bg-[#16171C] border-[#262834] text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {m === 'single' ? 'Single' : m === 'bulk' ? 'Bulk Count' : 'CSV Paste'}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmitCreate} className="p-4 space-y-3">
          <div className="p-2.5 rounded-[6px] bg-[#111114] border border-[#262834] text-xs font-mono text-[#C084FC]">
            Notice shown on registration: &quot;During the event, the admin can see
            game activity.&quot;
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div>
              <label className="block font-mono text-[10px] uppercase text-[#94A3B8] mb-1">
                Room / Batch Code (2 digits)
              </label>
              <input
                type="text"
                maxLength={2}
                value={batchRoom}
                onChange={(e) =>
                  setBatchRoom(e.target.value.replace(/\D/g, '').slice(0, 2))
                }
                placeholder="01"
                className="w-24 min-h-[42px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] font-mono text-sm text-[#F1F5F9]"
              />
            </div>

            <div>
              <label className="block font-mono text-[10px] uppercase text-[#94A3B8] mb-1">
                Pre-Assigned Role
              </label>
              <select
                value={assignedRole}
                onChange={(e) =>
                  setAssignedRole(
                    e.target.value as 'AUTO' | 'DEVELOPER' | 'BUG' | 'DEBUGGER'
                  )
                }
                className="min-h-[42px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] font-mono text-xs text-[#F1F5F9]"
              >
                <option value="AUTO">Auto (Balanced)</option>
                <option value="DEVELOPER">Developer</option>
                <option value="BUG">Bug (Imposter)</option>
                <option value="DEBUGGER">Debugger</option>
              </select>
            </div>

            {mode === 'bulk' && (
              <div>
                <label className="block font-mono text-[10px] uppercase text-[#94A3B8] mb-1">
                  Quantity (1–50)
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={bulkCount}
                  onChange={(e) => setBulkCount(Number(e.target.value))}
                  className="w-28 min-h-[42px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] font-mono text-sm text-[#F1F5F9]"
                />
              </div>
            )}
          </div>

          {mode === 'single' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full Name *"
                className="min-h-[42px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs text-[#F1F5F9]"
              />
              <input
                type="text"
                value={college}
                onChange={(e) => setCollege(e.target.value)}
                placeholder="College"
                className="min-h-[42px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs text-[#F1F5F9]"
              />
              <input
                type="text"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                placeholder="WhatsApp"
                className="min-h-[42px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs text-[#F1F5F9]"
              />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                className="min-h-[42px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs text-[#F1F5F9]"
              />
            </div>
          )}

          {mode === 'csv' && (
            <div>
              <label className="block font-mono text-[10px] uppercase text-[#94A3B8] mb-1">
                Paste CSV rows (name, college, whatsapp, email — one player per line)
              </label>
              <textarea
                rows={4}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder={'Aarav Shah, IIT Bombay, 9876543210, aarav@example.com\nDiya Rao, NIT Trichy'}
                className="w-full p-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] font-mono text-xs text-[#F1F5F9]"
              />
            </div>
          )}

          <div className="flex justify-end">
            <Button
              type="submit"
              variant="primary"
              disabled={
                creating ||
                (mode === 'single' && !name.trim()) ||
                (mode === 'csv' && !csvText.trim())
              }
            >
              {mode === 'csv' ? (
                <FileSpreadsheet className="w-4 h-4" />
              ) : mode === 'bulk' ? (
                <Users className="w-4 h-4" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              {creating ? 'Generating...' : 'Generate Secure IDs'}
            </Button>
          </div>
        </form>
      </Panel>

      {/* Participant Directory Table */}
      <Panel className="overflow-hidden">
        <div className="px-4 py-3 border-b border-[#262834] bg-[#111114] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, college, batch..."
                className="min-h-[38px] pl-8 pr-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs font-mono text-[#F1F5F9] w-56"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'all' | CredentialStatus)
              }
              className="min-h-[38px] px-2.5 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs font-mono text-[#F1F5F9]"
            >
              <option value="all">All Statuses</option>
              <option value="unused">Unused</option>
              <option value="active">Active</option>
              <option value="blocked">Blocked</option>
            </select>
          </div>

          <Button variant="secondary" onClick={downloadDirectoryCsv}>
            <Download className="w-3.5 h-3.5" />
            Export All Server IDs (CSV)
          </Button>
        </div>

        <div className="overflow-x-auto max-h-[420px]">
          <table className="w-full min-w-[700px] text-left border-collapse">
            <thead className="sticky top-0 bg-[#111114] z-10">
              <tr className="border-b border-[#262834] font-mono text-[10px] uppercase text-[#94A3B8]">
                <th className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="inline-flex items-center gap-1 cursor-pointer hover:text-[#F1F5F9]"
                  >
                    Name <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4">Assigned ID</th>
                <th className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort('batchRoom')}
                    className="inline-flex items-center gap-1 cursor-pointer hover:text-[#F1F5F9]"
                  >
                    Batch <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort('credentialStatus')}
                    className="inline-flex items-center gap-1 cursor-pointer hover:text-[#F1F5F9]"
                  >
                    Status <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort('lastActive')}
                    className="inline-flex items-center gap-1 cursor-pointer hover:text-[#F1F5F9]"
                  >
                    Last Seen <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232530] text-xs font-mono">
              {filteredSorted.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#64748B]">
                    No participant credentials found.
                  </td>
                </tr>
              ) : (
                filteredSorted.map((op) => {
                  const plainCode = sessionPlainById[op.playerId];
                  return (
                  <tr key={op.playerId} className="hover:bg-[#111114]/60">
                    <td className="py-2.5 px-4">
                      <p className="font-sans font-semibold text-[#F1F5F9]">
                        {op.name}
                      </p>
                      <p className="text-[11px] text-[#94A3B8]">
                        {op.college || 'Unassigned'}
                      </p>
                    </td>
                    <td className="py-2.5 px-4">
                      {plainCode ? (
                        <div className="inline-flex items-center gap-1.5">
                          <code className="px-2 py-0.5 rounded bg-[#0A0A0C] border border-[#1E332A] text-[#10B981] font-bold">
                            {plainCode}
                          </code>
                          <button
                            type="button"
                            onClick={() => void handleCopyPlain(plainCode)}
                            className="p-1 rounded border border-[#262834] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                            aria-label={`Copy ${plainCode}`}
                          >
                            {copiedId === plainCode ? (
                              <Check className="w-3 h-3 text-[#10B981]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-[#64748B]">
                          Hashed (Hidden)
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-[#C084FC]">
                      P{op.batchRoom}
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`text-[10px] uppercase px-2 py-0.5 rounded border ${
                          op.credentialStatus === 'active'
                            ? 'bg-[#10B981]/10 border-[#10B981]/40 text-[#10B981]'
                            : op.credentialStatus === 'blocked'
                              ? 'bg-[#EF4444]/10 border-[#EF4444]/40 text-[#EF4444]'
                              : 'bg-[#262834]/40 border-[#262834] text-[#94A3B8]'
                        }`}
                      >
                        {op.credentialStatus}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-[#94A3B8]">
                      {op.lastActive}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => void onReset(op)}
                          className="min-h-[34px] px-2.5 rounded border border-[#262834] bg-[#0A0A0C] hover:border-[#7C3AED] text-[10px] text-[#F1F5F9] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3 text-[#7C3AED]" />
                          Reset
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmRow({ kind: 'block', op })
                          }
                          className={`min-h-[34px] px-2.5 rounded border border-[#262834] bg-[#0A0A0C] text-[10px] inline-flex items-center gap-1 cursor-pointer ${
                            op.credentialStatus === 'blocked'
                              ? 'text-[#10B981] hover:border-[#10B981]'
                              : 'text-[#F59E0B] hover:border-[#F59E0B]'
                          }`}
                        >
                          {op.credentialStatus === 'blocked' ? (
                            <>
                              <CheckCircle2 className="w-3 h-3" /> Unblock
                            </>
                          ) : (
                            <>
                              <Ban className="w-3 h-3" /> Block
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmRow({ kind: 'delete', op })
                          }
                          className="min-h-[34px] px-2.5 rounded border border-[#262834] bg-[#0A0A0C] hover:border-[#EF4444] text-[10px] text-[#EF4444] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" /> Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Danger Confirmation Modal */}
      {confirmRow && (
        <div className="fixed inset-0 z-50 bg-[#0A0A0C]/80 backdrop-blur-sm flex items-center justify-center p-4">
          <Panel className="max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-bold text-[#F1F5F9]">
              {confirmRow.kind === 'delete'
                ? `Delete ${confirmRow.op.name}'s ID?`
                : `${confirmRow.op.credentialStatus === 'blocked' ? 'Unblock' : 'Block'} ${confirmRow.op.name}?`}
            </h3>
            <p className="text-xs text-[#94A3B8]">
              {confirmRow.kind === 'delete'
                ? 'Marks the credential deleted cleanly while keeping audit logs intact.'
                : confirmRow.op.credentialStatus === 'blocked'
                  ? 'Allows the participant to log back in with their credential.'
                  : 'Immediately disconnects any active socket and prevents login.'}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmRow(null)}>
                Cancel
              </Button>
              <Button
                variant={
                  confirmRow.kind === 'block' &&
                  confirmRow.op.credentialStatus === 'blocked'
                    ? 'success'
                    : 'danger'
                }
                onClick={() => {
                  const target = confirmRow;
                  setConfirmRow(null);
                  if (target.kind === 'delete') void onDelete(target.op);
                  else void onBlockToggle(target.op);
                }}
              >
                Confirm
              </Button>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
};
