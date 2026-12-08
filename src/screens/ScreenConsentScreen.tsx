import React from 'react';
import { AlertCircle, Check, Loader2, Maximize, MonitorUp } from 'lucide-react';
import { Button, Panel } from '../components/ui';

interface ScreenConsentScreenProps {
  userName: string;
  error: string;
  starting: boolean;
  onStart: () => void;
  onSignOut: () => void;
}

export const ScreenConsentScreen: React.FC<ScreenConsentScreenProps> = ({
  userName,
  error,
  starting,
  onStart,
  onSignOut,
}) => (
  <main className="min-h-screen w-full bg-room-canvas animate-ambient-grid text-[#F1F5F9] flex items-center justify-center p-4 sm:p-8">
    <Panel className="w-full max-w-xl overflow-hidden border-[#343340] bg-[#14141B]/95 shadow-[0_24px_80px_rgba(0,0,0,0.4)]">
      <div className="h-1 w-full bg-gradient-to-r from-[#7C3AED] via-[#A78BFA] to-[#34D399]" />
      <div className="p-6 sm:p-9">
        <div className="mb-7 flex items-center gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#8B5CF6]/40 bg-[#7C3AED]/15 text-[#C4B5FD]">
            <MonitorUp className="h-6 w-6" />
          </span>
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#A78BFA]">
              One-time setup · {userName}
            </p>
            <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight">
              Share your screen to join
            </h1>
          </div>
        </div>

        <p className="text-sm leading-6 text-[#B5B4C2]">
          Your browser will ask you to choose what to share. Select{' '}
          <strong className="text-[#F1F5F9]">Entire Screen</strong>, not a
          browser tab or window. The game will enter fullscreen after you
          approve.
        </p>

        <div className="mt-6 space-y-3 rounded-xl border border-[#292936] bg-[#0F0F15] p-4">
          {[
            {
              icon: AlertCircle,
              text: 'Your whole display may include other apps and notifications. Close anything private first.',
            },
            {
              icon: Check,
              text: 'You can stop sharing at any time using the browser’s sharing controls.',
            },
            {
              icon: Maximize,
              text: 'Fullscreen starts only after you click the button below.',
            },
            {
              icon: MonitorUp,
              text: 'This step captures locally; it does not upload video to the game server.',
            },
          ].map(({ icon: Icon, text }) => (
            <div key={text} className="flex items-start gap-3 text-sm text-[#C7C6D2]">
              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#6EE7B7]" />
              <span className="leading-5">{text}</span>
            </div>
          ))}
        </div>

        {error && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2 rounded-lg border border-[#EF4444]/30 bg-[#EF4444]/[0.07] p-3 text-sm text-[#FCA5A5]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="mt-7 flex flex-col gap-3 sm:flex-row">
          <Button
            variant="primary"
            className="min-h-[50px] flex-1"
            disabled={starting}
            onClick={onStart}
          >
            {starting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Waiting for browser approval…</span>
              </>
            ) : (
              <>
                <MonitorUp className="h-4 w-4" />
                <span>Share entire screen &amp; continue</span>
              </>
            )}
          </Button>
          <Button
            variant="ghost"
            className="min-h-[50px]"
            disabled={starting}
            onClick={onSignOut}
          >
            Sign out
          </Button>
        </div>
        <p className="mt-4 text-center text-xs leading-5 text-[#858597]">
          If you deny the request or stop sharing, you’ll remain on this screen
          and can try again.
        </p>
      </div>
    </Panel>
  </main>
);
