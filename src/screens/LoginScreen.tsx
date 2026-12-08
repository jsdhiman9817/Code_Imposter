import React, { useState } from 'react';
import {
  ArrowRight,
  AlertCircle,
  Code2,
  Loader2,
  KeyRound,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import { ErgonsEmblem } from '../components/ErgonsEmblem';
import { Button, Panel } from '../components/ui';
import { ApiError, apiLogin, LoginResponse } from '../lib/api';

interface LoginScreenProps {
  onAuthenticated: (resp: LoginResponse) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onAuthenticated,
}) => {
  const [inputCode, setInputCode] = useState('');
  const [secondSecret, setSecondSecret] = useState('');
  const [needsSecret, setNeedsSecret] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = inputCode.replace(/\s+/g, '').toUpperCase();
    if (!cleaned) {
      setError('Enter your assigned Access ID.');
      return;
    }
    if (needsSecret && !secondSecret.trim()) {
      setError('Enter the second authorization secret.');
      return;
    }

    setError('');
    setLoading(true);
    try {
      const savedToken = localStorage.getItem('cm_session_token');
      const resp = await apiLogin(
        cleaned,
        savedToken,
        needsSecret ? secondSecret.trim() : undefined
      );
      onAuthenticated(resp);
    } catch (err) {
      if (err instanceof ApiError && err.requiresSecondFactor) {
        setNeedsSecret(true);
        setError(
          err.message === 'SECOND_FACTOR_REQUIRED'
            ? 'Enter the secondary authorization secret to continue.'
            : err.message
        );
      } else {
        setError(err instanceof Error ? err.message : 'Unable to connect.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-room-canvas animate-ambient-grid flex flex-col px-5 py-6 sm:px-8 lg:px-12 animate-phase-enter">
      <header className="mx-auto flex w-full max-w-[1180px] items-center gap-3">
        <ErgonsEmblem size="sm" />
        <div>
          <p className="font-display text-sm font-bold tracking-wide text-[#F1F5F9]">
            ERGONS
          </p>
          <p className="font-mono text-[10px] tracking-[0.14em] text-[#858597]">
            COMMUNITY GAME
          </p>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-[1180px] flex-1 items-center gap-12 py-10 md:grid-cols-[minmax(0,1.15fr)_minmax(360px,0.85fr)] lg:gap-20">
        <section className="max-w-[620px]">
          <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-[#31303D] bg-[#17161F]/80 px-3 py-1.5 text-xs text-[#C6C5D2]">
            <span className="h-2 w-2 rounded-full bg-[#34D399]" />
            A live coding game by Ergons
          </p>
          <h1 className="font-display text-5xl font-bold leading-[1.04] tracking-[-0.055em] text-[#F7F6FB] sm:text-6xl lg:text-7xl">
            Fix the code.
            <br />
            <span className="text-[#B49AFB]">Find the bug.</span>
          </h1>
          <p className="mt-6 max-w-[520px] text-base leading-7 text-[#B5B4C2] sm:text-lg">
            Work together on a shared JavaScript challenge. Some players are
            secretly trying to break your fixes.
          </p>

          <div className="mt-10 grid max-w-[580px] grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              { icon: Code2, label: 'One shared challenge' },
              { icon: UsersRound, label: 'Hidden roles' },
              { icon: ShieldCheck, label: 'Three rounds' },
            ].map(({ icon: Icon, label }) => (
              <div
                key={label}
                className="flex items-center gap-2.5 rounded-lg border border-[#292936] bg-[#111117]/70 px-3 py-3 text-sm text-[#D2D1DC]"
              >
                <Icon className="h-4 w-4 shrink-0 text-[#A78BFA]" />
                <span>{label}</span>
              </div>
            ))}
          </div>
          <p className="mt-8 font-mono text-xs text-[#777787]">
            Trust no cursor.
          </p>
        </section>

        <section className="w-full max-w-[460px] justify-self-center md:justify-self-end">
          <Panel className="overflow-hidden border-[#343340] bg-[#15151D]/95 shadow-[0_24px_80px_rgba(0,0,0,0.38)]">
            <div className="h-1 w-full bg-gradient-to-r from-[#7C3AED] via-[#A78BFA] to-[#34D399]" />
            <div className="p-6 sm:p-8">
              <div className="mb-7">
                <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#A78BFA]">
                  Player access
                </p>
                <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight text-[#F7F6FB]">
                  Join your room
                </h2>
                <p className="mt-2 text-sm leading-6 text-[#A1A1B2]">
                  Enter the ID your event organizer gave you.
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <label
                  htmlFor="access-id"
                  className="mb-2 block text-sm font-medium text-[#E4E3EC]"
                >
                  Event ID
                </label>

                <div className="relative">
                  <input
                    id="access-id"
                    type="text"
                    value={inputCode}
                    disabled={loading}
                    onChange={(e) => {
                      setInputCode(e.target.value);
                      if (needsSecret) {
                        setNeedsSecret(false);
                        setSecondSecret('');
                      }
                      if (error) setError('');
                    }}
                    placeholder="Enter your ID"
                    maxLength={40}
                    autoComplete="off"
                    className={`w-full min-h-[52px] px-4 rounded-lg bg-[#0F0F15] border font-mono text-sm sm:text-base tracking-[0.04em] uppercase text-[#F1F5F9] placeholder:normal-case placeholder:tracking-normal placeholder:text-[#777787] focus:outline-none focus:ring-2 transition-colors ${
                      error
                        ? 'border-[#EF4444] focus:ring-[#EF4444]/40'
                        : 'border-[#343340] focus:border-[#A78BFA] focus:ring-[#7C3AED]/35'
                    }`}
                  />
                </div>
                <p className="mt-2 text-xs text-[#777787]">
                  Your organizer can help if you can’t find it.
                </p>
              </div>

              {needsSecret && (
                <div className="animate-phase-enter">
                  <label
                    htmlFor="sa-secret"
                    className="mb-2 block text-sm font-medium text-[#E4E3EC]"
                  >
                    Admin verification secret
                  </label>
                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A78BFA]" />
                    <input
                      id="sa-secret"
                      type="password"
                      value={secondSecret}
                      disabled={loading}
                      onChange={(e) => {
                        setSecondSecret(e.target.value);
                        if (error) setError('');
                      }}
                      placeholder="Enter the secret"
                      autoComplete="off"
                      autoFocus
                      className="w-full min-h-[52px] pl-10 pr-4 rounded-lg bg-[#0F0F15] border border-[#7C3AED]/60 font-mono text-sm text-[#F1F5F9] placeholder:text-[#777787] focus:outline-none focus:ring-2 focus:ring-[#7C3AED]/40"
                    />
                  </div>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-[#EF4444]/25 bg-[#EF4444]/[0.07] p-3 text-sm text-[#FCA5A5]"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                disabled={loading}
                className="w-full min-h-[50px]"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Checking ID…</span>
                  </>
                ) : (
                  <>
                    <span>Join room</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </Button>

              <p className="pt-1 text-center text-xs leading-5 text-[#858597]">
                Event admins can review in-game activity during the match.
              </p>
            </form>
          </div>
        </Panel>
        </section>
      </main>

      <footer className="mx-auto flex w-full max-w-[1180px] items-center justify-between border-t border-[#24232E] pt-4 text-xs text-[#777787]">
        <span>Code Imposter · Ergons</span>
        <span>Built for people who love a good mystery.</span>
      </footer>
    </div>
  );
};
