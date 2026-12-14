interface AlgoQuantLogoProps {
  size?: 'sm' | 'lg';
  onClick?: () => void;
}

export function AlgoQuantLogo({ size = 'sm', onClick }: AlgoQuantLogoProps) {
  const isLarge = size === 'lg';
  const iconSize = isLarge ? 56 : 24;
  const textClass = isLarge ? 'text-5xl sm:text-6xl tracking-tight' : 'text-[17px] tracking-tight';

  const content = (
    <span className={`inline-flex items-center ${isLarge ? 'gap-4' : 'gap-2.5'} select-none`}>
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 48 48"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <defs>
          <linearGradient id={isLarge ? 'aq-grad-lg' : 'aq-grad-sm'} x1="6" y1="42" x2="42" y2="6" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#059669" />
            <stop offset="55%" stopColor="#10b981" />
            <stop offset="100%" stopColor="#34d399" />
          </linearGradient>
        </defs>
        <rect
          x="3"
          y="3"
          width="42"
          height="42"
          rx="10"
          fill="#161616"
          stroke="#2a2a2a"
          strokeWidth="1.5"
        />
        {/* Rising candlestick trio */}
        <line x1="15" y1="22" x2="15" y2="36" stroke="#787b86" strokeWidth="2" strokeLinecap="round" />
        <rect x="12" y="26" width="6" height="7" rx="1.5" fill="#787b86" />

        <line x1="24" y1="16" x2="24" y2="33" stroke={`url(#${isLarge ? 'aq-grad-lg' : 'aq-grad-sm'})`} strokeWidth="2" strokeLinecap="round" />
        <rect x="21" y="19" width="6" height="10" rx="1.5" fill={`url(#${isLarge ? 'aq-grad-lg' : 'aq-grad-sm'})`} />

        <line x1="33" y1="10" x2="33" y2="27" stroke={`url(#${isLarge ? 'aq-grad-lg' : 'aq-grad-sm'})`} strokeWidth="2" strokeLinecap="round" />
        <rect x="30" y="13" width="6" height="11" rx="1.5" fill={`url(#${isLarge ? 'aq-grad-lg' : 'aq-grad-sm'})`} />
      </svg>

      <span className={`font-bold leading-none ${textClass}`}>
        <span style={{ color: 'var(--text-primary)' }}>Algo</span>
        <span className="green-gradient-text">Quant</span>
      </span>
    </span>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex cursor-pointer items-center whitespace-nowrap rounded-md transition-opacity hover:opacity-90 focus-visible:outline-none"
        title="Back to AlgoQuant search"
      >
        {content}
      </button>
    );
  }

  return content;
}
