import React from 'react';
import { Volume2, VolumeX } from 'lucide-react';

export const Panel: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = '' }) => (
  <div
    className={`rounded-2xl border border-[#292936] bg-[#15151C] shadow-[0_10px_30px_rgba(0,0,0,0.18)] transition-all duration-200 ${className}`}
  >
    {children}
  </div>
);

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'success' | 'ghost';
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  className = '',
  children,
  ...rest
}) => {
  const base =
      'min-h-[44px] px-4 rounded-xl font-sans font-semibold text-sm tracking-normal inline-flex items-center justify-center gap-2 transition-all duration-200 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A78BFA] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0B10] hover:-translate-y-[1px] active:translate-y-0';

  const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
      primary:
        'bg-[#7C3AED] hover:bg-[#8B5CF6] text-white shadow-[0_6px_18px_rgba(124,58,237,0.24)]',
    secondary:
        'bg-[#17171F] border border-[#30303B] hover:border-[#7C3AED]/70 hover:bg-[#1D1D27] text-[#F1F5F9]',
    danger:
        'bg-[#EF4444]/10 border border-[#EF4444]/40 hover:bg-[#EF4444]/20 text-[#FCA5A5]',
    success:
        'bg-[#10B981]/10 border border-[#10B981]/40 hover:bg-[#10B981]/20 text-[#6EE7B7]',
      ghost:
        'bg-transparent hover:bg-[#1D1D27] text-[#A1A1B2] hover:text-[#F1F5F9]',
  };

  return (
    <button className={`${base} ${variants[variant]} ${className}`} {...rest}>
      {children}
    </button>
  );
};

export const Badge: React.FC<{
  tone?: 'neutral' | 'purple' | 'emerald' | 'crimson' | 'amber';
  children: React.ReactNode;
  className?: string;
}> = ({ tone = 'neutral', children, className = '' }) => {
  const tones = {
    neutral: 'bg-[#111114] border-[#262834] text-[#94A3B8]',
    purple: 'bg-[#7C3AED]/15 border-[#7C3AED]/50 text-[#F1F5F9]',
    emerald: 'bg-[#10B981]/10 border-[#10B981]/45 text-[#10B981]',
    crimson: 'bg-[#EF4444]/10 border-[#EF4444]/45 text-[#EF4444]',
    amber: 'bg-[#F59E0B]/10 border-[#F59E0B]/45 text-[#F59E0B]',
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border font-mono text-[11px] font-semibold uppercase tracking-[0.06em] transition-colors duration-200 ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
};

const AVATAR_SWATCHES = [
  '#7C3AED',
  '#38BDF8',
  '#10B981',
  '#F59E0B',
  '#EC4899',
  '#A78BFA',
];

export const AnonymousAvatar: React.FC<{
  seed?: number;
  label?: string;
  online?: boolean;
  isTyping?: boolean;
  active?: boolean;
  dimmed?: boolean;
  size?: 'sm' | 'md' | 'lg';
}> = ({
  seed = 0,
  label = 'OP',
  online = true,
  isTyping = false,
  active = false,
  dimmed = false,
  size = 'md',
}) => {
  const color = AVATAR_SWATCHES[Math.abs(seed) % AVATAR_SWATCHES.length];
  const dims =
    size === 'sm'
      ? 'w-9 h-9 text-xs'
      : size === 'lg'
        ? 'w-16 h-16 text-lg'
        : 'w-11 h-11 text-sm';

  return (
    <div
      className={`relative inline-flex items-center justify-center rounded-full border font-display font-bold transition-all ${dims} ${
        active
          ? 'border-[#7C3AED] bg-[#7C3AED]/20 text-[#F1F5F9] shadow-[0_0_24px_rgba(124,58,237,0.35)] scale-105'
          : 'border-[#262834] bg-[#111114] text-[#F1F5F9]'
      } ${dimmed ? 'opacity-45' : 'opacity-100'}`}
    >
      {(active || isTyping) && (
        <span
          className="pointer-events-none absolute inset-0 rounded-full border border-[#7C3AED] animate-pulse-ring"
        />
      )}
      <span
        className="w-2.5 h-2.5 rounded-full mr-1 hidden"
        style={{ backgroundColor: color }}
      />
      <span>{label.slice(0, 2).toUpperCase()}</span>
      <span
        aria-label={online ? 'Online' : 'Offline'}
        className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#16171C] ${
          online ? 'bg-[#10B981]' : 'bg-[#94A3B8]/40'
        }`}
      />
    </div>
  );
};

export const MuteToggleButton: React.FC<{
  muted: boolean;
  onToggle: () => void;
}> = ({ muted, onToggle }) => (
  <button
    type="button"
    onClick={onToggle}
    aria-label={muted ? 'Unmute game sounds' : 'Mute game sounds'}
    className="min-h-[40px] min-w-[40px] px-2.5 rounded-lg bg-[#15151C] border border-[#292936] hover:border-[#7C3AED]/70 text-[#A1A1B2] hover:text-[#F1F5F9] inline-flex items-center justify-center gap-1.5 font-mono text-[11px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A78BFA]"
  >
    {muted ? (
      <>
        <VolumeX className="w-4 h-4 text-[#EF4444]" />
        <span className="hidden sm:inline">MUTED</span>
      </>
    ) : (
      <>
        <Volume2 className="w-4 h-4 text-[#10B981]" />
        <span className="hidden sm:inline">SOUND</span>
      </>
    )}
  </button>
);
