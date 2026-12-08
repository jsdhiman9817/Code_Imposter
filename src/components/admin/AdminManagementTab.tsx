import React, { useEffect, useState } from 'react';
import {
  Ban,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  RotateCcw,
  ShieldPlus,
  Trash2,
  X,
} from 'lucide-react';
import {
  fetchAdminsList,
  superAdminBlockAdmin,
  superAdminCreateAdminAccount,
  superAdminDeleteAdmin,
  superAdminResetAdminId,
  superAdminSetAdminExpiry,
} from '../../lib/api';
import { AdminAccountRow } from '../../types';
import { Button, Panel } from '../ui';

interface AdminManagementTabProps {
  sessionToken: string;
  onToast: (tone: 'ok' | 'err', msg: string) => void;
}

export const AdminManagementTab: React.FC<AdminManagementTabProps> = ({
  sessionToken,
  onToast,
}) => {
  const [admins, setAdmins] = useState<AdminAccountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [batchRoom, setBatchRoom] = useState('01');
  const [expiresAt, setExpiresAt] = useState('');
  const [creating, setCreating] = useState(false);

  const [revealedPlainId, setRevealedPlainId] = useState<{
    label: string;
    plainCode: string;
  } | null>(null);
  const [sessionPlainById, setSessionPlainById] = useState<
    Record<string, string>
  >({});
  const [copied, setCopied] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<{
    kind: 'delete' | 'reset' | 'block';
    admin: AdminAccountRow;
  } | null>(null);
  const [expiryTarget, setExpiryTarget] = useState<AdminAccountRow | null>(null);
  const [newExpiry, setNewExpiry] = useState('');

  const loadAdmins = async () => {
    setLoading(true);
    try {
      const rows = await fetchAdminsList(sessionToken);
      setAdmins(rows);
    } catch (err) {
      onToast(
        'err',
        err instanceof Error ? err.message : 'Failed to load admin accounts'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAdmins();
  }, [sessionToken]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || creating) return;
    setCreating(true);
    try {
      const res = await superAdminCreateAdminAccount(sessionToken, {
        name: name.trim(),
        batchRoom,
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
      });
      setAdmins((prev) => [res.created, ...prev]);
      setSessionPlainById((prev) => ({
        ...prev,
        [res.created.id]: res.plainCode,
      }));
      setRevealedPlainId({ label: res.created.name, plainCode: res.plainCode });
      setName('');
      setExpiresAt('');
      onToast('ok', `Created admin ID for ${res.created.name}`);
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Create failed');
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleUpdateExpiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expiryTarget) return;
    try {
      await superAdminSetAdminExpiry(
        sessionToken,
        expiryTarget.id,
        newExpiry ? new Date(newExpiry).toISOString() : null
      );
      setExpiryTarget(null);
      await loadAdmins();
      onToast('ok', 'Updated admin expiry');
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Update failed');
    }
  };

  const runDangerAction = async () => {
    if (!confirmTarget) return;
    const { kind, admin } = confirmTarget;
    setConfirmTarget(null);
    try {
      if (kind === 'block') {
        const blocking = admin.status !== 'blocked';
        await superAdminBlockAdmin(sessionToken, admin.id, blocking);
        onToast('ok', blocking ? `Blocked ${admin.name}` : `Unblocked ${admin.name}`);
      } else if (kind === 'reset') {
        const res = await superAdminResetAdminId(sessionToken, admin.id);
        setSessionPlainById((prev) => ({
          ...prev,
          [admin.id]: res.plainCode,
        }));
        setRevealedPlainId({
          label: `${admin.name} (Reset ID)`,
          plainCode: res.plainCode,
        });
        onToast('ok', `Generated fresh Admin ID for ${admin.name}`);
      } else {
        await superAdminDeleteAdmin(sessionToken, admin.id);
        onToast('ok', `Deleted admin ${admin.name}`);
      }
      await loadAdmins();
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Action failed');
    }
  };

  return (
    <div className="space-y-6">
      {revealedPlainId && (
        <Panel className="p-4 border-[#10B981] bg-[#0F1B17] flex flex-wrap items-center justify-between gap-3 animate-phase-enter">
          <div>
            <p className="font-mono text-xs font-bold uppercase text-[#10B981]">
              ONE-TIME ADMIN ID — {revealedPlainId.label}
            </p>
            <p className="text-xs text-[#94A3B8]">
              Copy now. Only its hash is stored in the database.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <code className="px-3 py-1.5 rounded bg-[#0A0A0C] border border-[#1E332A] font-mono text-sm font-bold text-[#10B981]">
              {revealedPlainId.plainCode}
            </code>
            <Button
              variant="success"
              onClick={() => void handleCopy(revealedPlainId.plainCode)}
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copied ? 'Copied' : 'Copy ID'}
            </Button>
            <button
              type="button"
              onClick={() => setRevealedPlainId(null)}
              className="p-2 text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </Panel>
      )}

      {/* Create Admin Account */}
      <Panel className="overflow-hidden">
        <div className="px-4 py-3 border-b border-[#262834] bg-[#111114] flex items-center gap-2">
          <ShieldPlus className="w-4 h-4 text-[#7C3AED]" />
          <h2 className="text-xs font-mono font-semibold uppercase tracking-wider">
            Provision Event Admin (Super Admin Only — EGS/ADM&lt;ROOM&gt;-&lt;RANDOM&gt;)
          </h2>
        </div>

        <form
          onSubmit={handleCreate}
          className="p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
        >
          <div className="sm:col-span-2">
            <label className="block font-mono text-[10px] uppercase text-[#94A3B8] mb-1">
              Host / Admin Name *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Rohan (Lead Coordinator)"
              className="w-full min-h-[42px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] text-xs text-[#F1F5F9]"
            />
          </div>

          <div>
            <label className="block font-mono text-[10px] uppercase text-[#94A3B8] mb-1">
              Batch (2 digits)
            </label>
            <input
              type="text"
              maxLength={2}
              value={batchRoom}
              onChange={(e) =>
                setBatchRoom(e.target.value.replace(/\D/g, '').slice(0, 2))
              }
              className="w-full min-h-[42px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] font-mono text-xs text-[#F1F5F9]"
            />
          </div>

          <div>
            <label className="block font-mono text-[10px] uppercase text-[#94A3B8] mb-1">
              Optional Expiry
            </label>
            <input
              type="datetime-local"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] font-mono text-xs text-[#F1F5F9]"
            />
          </div>

          <div className="sm:col-span-4 flex justify-end">
            <Button
              type="submit"
              variant="primary"
              disabled={creating || !name.trim()}
            >
              <KeyRound className="w-4 h-4" />
              {creating ? 'Provisioning...' : 'Create Admin ID'}
            </Button>
          </div>
        </form>
      </Panel>

      {/* Admin Accounts Table */}
      <Panel className="overflow-hidden">
        <div className="px-4 py-3 border-b border-[#262834] bg-[#111114]">
          <h3 className="text-xs font-mono font-semibold uppercase tracking-wider">
            Registered Event Admins ({admins.length})
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left border-collapse">
            <thead className="bg-[#111114]">
              <tr className="border-b border-[#262834] font-mono text-[10px] uppercase text-[#94A3B8]">
                <th className="py-2.5 px-4">Admin</th>
                <th className="py-2.5 px-4">Assigned ID</th>
                <th className="py-2.5 px-4">Batch</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Expires At</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232530] text-xs font-mono">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[#94A3B8]">
                    Loading admin accounts...
                  </td>
                </tr>
              ) : admins.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[#64748B]">
                    No event admins provisioned yet.
                  </td>
                </tr>
              ) : (
                admins.map((adm) => {
                  const plainCode = sessionPlainById[adm.id];
                  return (
                  <tr key={adm.id} className="hover:bg-[#111114]/60">
                    <td className="py-2.5 px-4">
                      <p className="font-sans font-semibold text-[#F1F5F9]">
                        {adm.name}
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        Created by {adm.createdBy}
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
                            onClick={() => void handleCopy(plainCode)}
                            className="p-1 rounded border border-[#262834] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                            aria-label={`Copy ${plainCode}`}
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-[#64748B]">
                          Hashed (Hidden)
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-[#C084FC]">
                      ADM{adm.batchRoom}
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`text-[10px] uppercase px-2 py-0.5 rounded border ${
                          adm.status === 'active'
                            ? 'bg-[#10B981]/10 border-[#10B981]/40 text-[#10B981]'
                            : adm.status === 'blocked'
                              ? 'bg-[#EF4444]/10 border-[#EF4444]/40 text-[#EF4444]'
                              : 'bg-[#262834]/40 border-[#262834] text-[#94A3B8]'
                        }`}
                      >
                        {adm.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-[#94A3B8]">
                      {adm.expiresAt
                        ? new Date(adm.expiresAt).toLocaleString()
                        : 'Never'}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setExpiryTarget(adm);
                            setNewExpiry(
                              adm.expiresAt
                                ? new Date(adm.expiresAt)
                                    .toISOString()
                                    .slice(0, 16)
                                : ''
                            );
                          }}
                          className="min-h-[34px] px-2.5 rounded border border-[#262834] bg-[#0A0A0C] hover:border-[#7C3AED] text-[10px] text-[#F1F5F9] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CalendarClock className="w-3 h-3 text-[#C084FC]" />
                          Expiry
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmTarget({ kind: 'reset', admin: adm })
                          }
                          className="min-h-[34px] px-2.5 rounded border border-[#262834] bg-[#0A0A0C] hover:border-[#7C3AED] text-[10px] text-[#F1F5F9] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3 text-[#7C3AED]" />
                          Reset ID
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmTarget({ kind: 'block', admin: adm })
                          }
                          className={`min-h-[34px] px-2.5 rounded border border-[#262834] bg-[#0A0A0C] text-[10px] inline-flex items-center gap-1 cursor-pointer ${
                            adm.status === 'blocked'
                              ? 'text-[#10B981]'
                              : 'text-[#F59E0B]'
                          }`}
                        >
                          {adm.status === 'blocked' ? (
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
                            setConfirmTarget({ kind: 'delete', admin: adm })
                          }
                          className="min-h-[34px] px-2.5 rounded border border-[#262834] bg-[#0A0A0C] hover:border-[#EF4444] text-[10px] text-[#EF4444] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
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

      {/* Set Expiry Modal */}
      {expiryTarget && (
        <div className="fixed inset-0 z-50 bg-[#0A0A0C]/80 backdrop-blur-sm flex items-center justify-center p-4">
          <Panel className="max-w-sm w-full p-5 space-y-4">
            <h3 className="text-sm font-bold text-[#F1F5F9]">
              Set Expiry — {expiryTarget.name}
            </h3>
            <form onSubmit={handleUpdateExpiry} className="space-y-3">
              <input
                type="datetime-local"
                value={newExpiry}
                onChange={(e) => setNewExpiry(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-[6px] bg-[#0A0A0C] border border-[#262834] font-mono text-xs text-[#F1F5F9]"
              />
              <div className="flex justify-between gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setNewExpiry('')}
                >
                  Clear Expiry
                </Button>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setExpiryTarget(null)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary">
                    Save
                  </Button>
                </div>
              </div>
            </form>
          </Panel>
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmTarget && (
        <div className="fixed inset-0 z-50 bg-[#0A0A0C]/80 backdrop-blur-sm flex items-center justify-center p-4">
          <Panel className="max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-bold text-[#F1F5F9]">
              {confirmTarget.kind === 'delete'
                ? `Delete Admin ${confirmTarget.admin.name}?`
                : confirmTarget.kind === 'reset'
                  ? `Rotate Access ID for ${confirmTarget.admin.name}?`
                  : `${confirmTarget.admin.status === 'blocked' ? 'Unblock' : 'Block'} Admin ${confirmTarget.admin.name}?`}
            </h3>
            <p className="text-xs text-[#94A3B8]">
              {confirmTarget.kind === 'reset'
                ? 'Generates a brand-new EGS/ADM ID and disconnects their current session immediately.'
                : confirmTarget.kind === 'delete'
                  ? 'Permanently revokes this admin credential.'
                  : 'Disconnects their active admin session immediately.'}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmTarget(null)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={() => void runDangerAction()}>
                Confirm
              </Button>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
};
