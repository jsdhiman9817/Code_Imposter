import React from 'react';
import { Button, Panel } from '../components/ui';

interface NotFoundScreenProps {
  onBack?: () => void;
}

export const NotFoundScreen: React.FC<NotFoundScreenProps> = ({ onBack }) => (
  <div className="min-h-screen w-full bg-[#0A0A0C] text-[#F1F5F9] flex items-center justify-center p-4">
    <Panel className="max-w-sm w-full p-6 text-center space-y-4">
      <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#94A3B8]">
        404
      </p>
      <h1 className="font-display text-xl font-bold text-[#F1F5F9]">
        Page Not Found
      </h1>
      <p className="text-xs text-[#94A3B8]">
        The requested page does not exist or is unavailable.
      </p>
      {onBack && (
        <Button variant="secondary" onClick={onBack} className="w-full">
          Return
        </Button>
      )}
    </Panel>
  </div>
);
