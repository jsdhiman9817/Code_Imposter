import React, { useEffect, useRef } from 'react';
import { soundEngine } from '../lib/sound';

interface CircularTimerProps {
  secondsLeft: number;
  totalSeconds: number;
  paused?: boolean;
  size?: 'md' | 'lg';
}

export const CircularTimer: React.FC<CircularTimerProps> = ({
  secondsLeft,
  totalSeconds,
  paused = false,
  size = 'md',
}) => {
  const isUrgent = secondsLeft > 0 && secondsLeft <= 30;
  const lastBeatSecRef = useRef<number>(-1);

  useEffect(() => {
    if (isUrgent && !paused && secondsLeft !== lastBeatSecRef.current) {
      lastBeatSecRef.current = secondsLeft;
      soundEngine.playHeartbeat();
    }
  }, [isUrgent, paused, secondsLeft]);

  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;
  const formatted = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  const dim = size === 'lg' ? 84 : 68;
  const radius = size === 'lg' ? 35 : 28;
  const circumference = 2 * Math.PI * radius;
  const safeTotal = Math.max(1, totalSeconds);
  const ratio = Math.min(1, Math.max(0, secondsLeft / safeTotal));
  const dashOffset = circumference - ratio * circumference;

  return (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 ${
        isUrgent ? 'animate-pulse' : ''
      }`}
      style={{ width: dim, height: dim }}
      aria-label={`Timer ${formatted}`}
    >
      {/* Subtle low-contrast radial backdrop behind timer */}
      <span
        className="pointer-events-none absolute inset-1 rounded-full transition-colors duration-300"
        style={{
          background: isUrgent
            ? 'radial-gradient(circle, rgba(239,68,68,0.16) 0%, transparent 72%)'
            : 'radial-gradient(circle, rgba(124,58,237,0.14) 0%, transparent 72%)',
        }}
      />
      <svg
        className="-rotate-90"
        width={dim}
        height={dim}
        viewBox={`0 0 ${dim} ${dim}`}
      >
        <circle
          cx={dim / 2}
          cy={dim / 2}
          r={radius}
          fill="none"
          stroke="#262834"
          strokeWidth={size === 'lg' ? 5 : 4}
        />
        <circle
          cx={dim / 2}
          cy={dim / 2}
          r={radius}
          fill="none"
          stroke={isUrgent ? '#EF4444' : '#7C3AED'}
          strokeWidth={size === 'lg' ? 5 : 4}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-all duration-1000 ease-linear"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          className={`font-display font-bold tabular-nums leading-none ${
            size === 'lg' ? 'text-lg' : 'text-sm'
          } ${isUrgent ? 'text-[#EF4444]' : 'text-[#F1F5F9]'}`}
        >
          {formatted}
        </span>
        {paused && (
          <span className="font-mono text-[8px] uppercase tracking-widest text-[#F59E0B] mt-0.5">
            PAUSED
          </span>
        )}
      </div>
    </div>
  );
};
