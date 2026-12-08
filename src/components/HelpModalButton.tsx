import React, { useState } from 'react';
import { Socket } from 'socket.io-client';
import { CheckCircle2, LifeBuoy, Send, X } from 'lucide-react';
import { HelpReplyNotice } from '../types';
import { Button, Panel } from './ui';

interface HelpModalButtonProps {
  socket: Socket | null;
  replyNotice: HelpReplyNotice | null;
  onDismissReply: () => void;
}

const PRESET_CATEGORIES = [
  'Editor stuck',
  "Can't see the code",
  'Lost connection',
  'Other',
];

export const HelpModalButton: React.FC<HelpModalButtonProps> = ({
  socket,
  replyNotice,
  onDismissReply,
}) => {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState(PRESET_CATEGORIES[0]);
  const [message, setMessage] = useState('');
  const [statusMsg, setStatusMsg] = useState<{
    tone: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [sending, setSending] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!socket || sending) return;
    setSending(true);
    setStatusMsg(null);
    socket.emit(
      'player:help_request',
      { category, message: message.trim() || category },
      (res?: { ok?: boolean; error?: string }) => {
        setSending(false);
        if (res?.ok) {
          setStatusMsg({
            tone: 'ok',
            text: 'Help request sent to Admin. Stay on this screen.',
          });
          setMessage('');
          window.setTimeout(() => {
            setOpen(false);
            setStatusMsg(null);
          }, 1500);
        } else {
          setStatusMsg({
            tone: 'err',
            text: res?.error || 'Could not send help request.',
          });
        }
      }
    );
  };

  return (
    <>
      {/* Direct Admin Help Reply Toast */}
      {replyNotice && (
        <div className="fixed bottom-20 left-4 z-50 max-w-sm rounded-[8px] border border-[#10B981] bg-[#16171C] p-3.5 shadow-2xl animate-phase-enter">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#10B981] font-semibold">
                ADMIN SUPPORT REPLY ({replyNotice.from} • {replyNotice.timestamp})
              </p>
              <p className="text-xs text-[#F1F5F9] mt-1">{replyNotice.message}</p>
            </div>
            <button
              type="button"
              onClick={onDismissReply}
              className="text-[#94A3B8] hover:text-[#F1F5F9] p-1 cursor-pointer"
              aria-label="Close reply"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Floating Small Help Trigger */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-4 left-4 z-30 min-h-[44px] px-3 rounded-[8px] border border-[#262834] bg-[#16171C]/95 hover:border-[#7C3AED] text-[#94A3B8] hover:text-[#F1F5F9] font-mono text-xs inline-flex items-center gap-1.5 shadow-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3AED]"
        aria-label="Request admin help"
      >
        <LifeBuoy className="w-4 h-4 text-[#7C3AED]" />
        <span>Help</span>
      </button>

      {/* Help Modal */}
      {open && (
        <div className="fixed inset-0 z-50 bg-[#0A0A0C]/80 backdrop-blur-sm flex items-center justify-center p-4">
          <Panel className="max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <LifeBuoy className="w-4 h-4 text-[#7C3AED]" />
                <h2 className="text-sm font-semibold text-[#F1F5F9]">
                  Request Host Help (1 per min)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                aria-label="Close help dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                {PRESET_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`min-h-[40px] px-2.5 rounded-[6px] border text-xs font-mono text-left cursor-pointer transition-colors ${
                      category === cat
                        ? 'bg-[#7C3AED]/20 border-[#7C3AED] text-[#F1F5F9]'
                        : 'bg-[#111114] border-[#262834] text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <textarea
                rows={3}
                maxLength={280}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Optional details for the host..."
                className="w-full p-3 rounded-[6px] bg-[#111114] border border-[#262834] text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
              />

              {statusMsg && (
                <div
                  className={`text-xs font-mono px-3 py-2 rounded-[6px] border flex items-center gap-2 ${
                    statusMsg.tone === 'ok'
                      ? 'bg-[#10B981]/10 border-[#10B981]/40 text-[#10B981]'
                      : 'bg-[#EF4444]/10 border-[#EF4444]/40 text-[#EF4444]'
                  }`}
                >
                  {statusMsg.tone === 'ok' && (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{statusMsg.text}</span>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={sending}>
                  <Send className="w-3.5 h-3.5" />
                  {sending ? 'Sending...' : 'Send Help Request'}
                </Button>
              </div>
            </form>
          </Panel>
        </div>
      )}
    </>
  );
};
