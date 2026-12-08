import React, { useEffect, useRef, useState } from 'react';
import { Code2, Bug, Search, Shield, Lock } from 'lucide-react';
import { MuteToggleButton } from '../components/ui';
import { soundEngine } from '../lib/sound';
import { RoleType } from '../types';

interface RoleRevealOverlayProps {
  role: RoleType;
  userName: string;
  serverSeconds?: number;
  muted: boolean;
  onToggleMute: () => void;
  onComplete: () => void;
}

const ROLE_CONFIG: Record<
  RoleType,
  {
    headline: string;
    instruction: string;
    accentHex: string;
    borderClass: string;
    badgeClass: string;
    barClass: string;
    glowShadow: string;
    icon: React.FC<{ className?: string }>;
  }
> = {
  DEVELOPER: {
    headline: 'You are a DEVELOPER',
    instruction: 'Fix the code. Find the Bug.',
    accentHex: '#10B981',
    borderClass: 'border-[#10B981]/60',
    badgeClass: 'bg-[#10B981]/10 border-[#10B981]/50 text-[#10B981]',
    barClass: 'bg-[#10B981]',
    glowShadow: '0 0 64px rgba(16,185,129,0.16)',
    icon: Code2,
  },
  BUG: {
    headline: 'You are a BUG',
    instruction: 'Break the code. Stay hidden.',
    accentHex: '#EF4444',
    borderClass: 'border-[#EF4444]/60',
    badgeClass: 'bg-[#EF4444]/10 border-[#EF4444]/50 text-[#EF4444]',
    barClass: 'bg-[#EF4444]',
    glowShadow: '0 0 64px rgba(239,68,68,0.18)',
    icon: Bug,
  },
  DEBUGGER: {
    headline: 'You are the DEBUGGER',
    instruction: 'Check one player each round.',
    accentHex: '#F59E0B',
    borderClass: 'border-[#F59E0B]/60',
    badgeClass: 'bg-[#F59E0B]/10 border-[#F59E0B]/50 text-[#F59E0B]',
    barClass: 'bg-[#F59E0B]',
    glowShadow: '0 0 64px rgba(245,158,11,0.16)',
    icon: Search,
  },
};

export const RoleRevealOverlay: React.FC<RoleRevealOverlayProps> = ({
  role,
  userName,
  serverSeconds,
  muted,
  onToggleMute,
  onComplete,
}) => {
  const [countdown, setCountdown] = useState(
    serverSeconds && serverSeconds > 0 ? Math.min(4, serverSeconds) : 4
  );
  const [fadingOut, setFadingOut] = useState(false);

  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const cfg = ROLE_CONFIG[role];
  const Icon = cfg.icon;

  useEffect(() => {
    soundEngine.playRoleReveal(role);
  }, [role]);

  useEffect(() => {
    setCountdown(4);
    const interval = setInterval(() => {
      setCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [role]);

  useEffect(() => {
    if (countdown !== 0) return;
    setFadingOut(true);
    const t = setTimeout(() => onCompleteRef.current(), 280);
    return () => clearTimeout(t);
  }, [countdown]);

  return (
    <div
      className={`fixed inset-0 z-40 bg-room-canvas bg-scanlines flex flex-col items-center px-4 py-6 overflow-y-auto select-none transition-opacity duration-300 ${
        fadingOut ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {/* Mute toggle top-right */}
      <div className="fixed top-4 right-4 z-50">
        <MuteToggleButton muted={muted} onToggle={onToggleMute} />
      </div>

      {/* Horizontal scanline accent */}
      <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-px bg-gradient-to-r from-transparent via-[#7C3AED]/60 to-transparent" />

      {/* 3D Flipping Role Card + Subtle Shake */}
      <div
        className={`relative z-10 my-auto w-full max-w-[580px] rounded-[10px] border ${cfg.borderClass} bg-[#111114] overflow-hidden animate-role-flip animate-subtle-shake`}
        style={{ boxShadow: cfg.glowShadow }}
      >
        <div className="h-[3px] w-full bg-[#16171C]">
          <div
            className={`h-full ${cfg.barClass} transition-all duration-1000 ease-linear`}
            style={{ width: `${(countdown / 4) * 100}%` }}
          />
        </div>

        <div className="p-6 sm:p-10 text-center">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-[6px] bg-[#16171C] border border-[#262834] mb-6">
            <Shield className="w-3.5 h-3.5 text-[#7C3AED] shrink-0" />
            <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#94A3B8]">
              PRIVATE TRANSMISSION // {userName}
            </span>
          </div>

          <div className="flex justify-center mb-5">
            <div
              className={`w-16 h-16 rounded-[8px] border flex items-center justify-center ${cfg.badgeClass}`}
            >
              <Icon className="w-8 h-8" />
            </div>
          </div>

          <h1
            className="font-display text-3xl sm:text-5xl font-bold tracking-[-0.03em] mb-4"
            style={{ color: cfg.accentHex }}
          >
            {cfg.headline}
          </h1>

          <p className="font-display text-lg sm:text-2xl font-medium text-[#F1F5F9] mb-8">
            {cfg.instruction}
          </p>

          <div className="inline-flex items-center justify-center gap-2.5 px-4 min-h-[44px] rounded-[6px] bg-[#16171C] border border-[#262834]">
            <Lock className="w-3.5 h-3.5 text-[#7C3AED]" />
            <span className="font-mono text-xs tracking-[0.1em] text-[#F1F5F9]">
              ENTERING ROOM IN{' '}
              <span className="text-[#7C3AED] font-bold">{countdown}s</span>...
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
