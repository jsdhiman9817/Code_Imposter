import React, { useEffect, useState } from 'react';
import { Radio, X } from 'lucide-react';
import { BroadcastAlert } from '../types';

interface BroadcastBannerProps {
  alert: BroadcastAlert | null;
  onDismiss: () => void;
}

export const BroadcastBanner: React.FC<BroadcastBannerProps> = ({
  alert,
  onDismiss,
}) => {
  const totalDur = Math.max(5, Math.min(10, Number(alert?.duration) || 8));
  const [secondsLeft, setSecondsLeft] = useState(totalDur);

  useEffect(() => {
    if (!alert) return;
    const dur = Math.max(5, Math.min(10, Number(alert.duration) || 8));
    setSecondsLeft(dur);
    const interval = setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [alert]);

  useEffect(() => {
    if (alert && secondsLeft === 0) {
      onDismiss();
    }
  }, [alert, secondsLeft, onDismiss]);

  if (!alert) return null;

  return (
    <div className="fixed top-3 sm:top-16 left-1/2 -translate-x-1/2 z-50 w-[min(94vw,740px)] animate-phase-enter">
      <div className="relative overflow-hidden rounded-[8px] border border-[#7C3AED] bg-[#16171C] shadow-[0_12px_40px_rgba(0,0,0,0.85)]">
        <div className="flex items-start sm:items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-[#7C3AED]/15 border border-[#7C3AED]/40 text-[#C084FC]">
              <Radio className="w-4 h-4 animate-pulse" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono uppercase tracking-[0.12em] text-[#94A3B8]">
                <span className="text-[#C084FC] font-semibold">
                  HOST BROADCAST {alert.sentBy ? `• ${alert.sentBy}` : ''}
                </span>
                <span>•</span>
                <span>{alert.target}</span>
                <span>•</span>
                <span>{alert.timestamp}</span>
              </div>
              <p className="text-xs sm:text-sm font-medium text-[#F1F5F9] break-words leading-snug mt-0.5">
                {alert.message}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="font-mono text-[11px] px-2 py-0.5 rounded-[4px] bg-[#0A0A0C] border border-[#262834] text-[#94A3B8]">
              {secondsLeft}s
            </span>
            <button
              type="button"
              onClick={onDismiss}
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-[4px] text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#262834]/60 cursor-pointer"
              aria-label="Dismiss broadcast"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="h-[2px] w-full bg-[#0A0A0C]">
          <div
            className="h-full bg-[#7C3AED] transition-all duration-1000 ease-linear"
            style={{ width: `${(secondsLeft / totalDur) * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
};
