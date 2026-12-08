import React from 'react';
import { FlaskConical, PauseOctagon } from 'lucide-react';

export const TestModeBanner: React.FC<{ active: boolean }> = ({ active }) => {
  if (!active) return null;
  return (
    <div className="sticky top-0 z-40 w-full bg-[#F59E0B] text-[#050507] px-3 py-1 text-center font-mono text-[11px] font-bold tracking-[0.14em] uppercase flex items-center justify-center gap-2">
      <FlaskConical className="w-3.5 h-3.5 shrink-0" />
      <span>TEST MODE ACTIVE — SIMULATED DATA ISOLATED FROM REAL EVENT</span>
    </div>
  );
};

export const EmergencyPauseOverlay: React.FC<{ visible: boolean }> = ({
  visible,
}) => {
  if (!visible) return null;
  return (
    <div className="fixed inset-0 z-50 bg-[#0A0A0C]/95 backdrop-blur-sm flex items-center justify-center p-6 text-center">
      <div className="max-w-md w-full rounded-[10px] border border-[#EF4444] bg-[#16171C] p-6 sm:p-8 space-y-4 shadow-2xl">
        <div className="w-12 h-12 mx-auto rounded-full bg-[#EF4444]/15 border border-[#EF4444]/50 flex items-center justify-center text-[#EF4444]">
          <PauseOctagon className="w-6 h-6 animate-pulse" />
        </div>
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#EF4444]">
          EMERGENCY FREEZE
        </p>
        <h2 className="font-display text-2xl font-bold text-[#F1F5F9]">
          Paused by admin. Please wait.
        </h2>
        <p className="text-xs text-[#94A3B8]">
          All timers and editors are locked cleanly until the host resumes the
          match.
        </p>
      </div>
    </div>
  );
};
