import React, { useState } from 'react';

interface ErgonsEmblemProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export const ErgonsEmblem: React.FC<ErgonsEmblemProps> = ({
  size = 'md',
  className = '',
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  const dims =
    size === 'sm'
      ? 'w-7 h-7'
      : size === 'lg'
        ? 'w-14 h-14'
        : 'w-10 h-10';

  return (
    <div
      className={`relative inline-flex items-center justify-center rounded-[5px] border border-[#232634] bg-[#050507] overflow-hidden shrink-0 ${dims} ${className}`}
    >
      {!imgFailed ? (
        <img
          src="/ergons-logo.jpg"
          alt="Ergons Emblem"
          className="w-full h-full object-cover scale-110"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <svg
          viewBox="0 0 32 32"
          className="w-2/3 h-2/3"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-label="Ergons Emblem"
        >
          <path
            d="M7 6H25V10.5H12.2V13.8H22.5V18.2H12.2V21.5H25V26H7V6Z"
            fill="#F8FAFC"
          />
          <rect x="7" y="13.8" width="5.2" height="4.4" fill="#7C3AED" />
        </svg>
      )}
      <span className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/5 rounded-[5px]" />
    </div>
  );
};
