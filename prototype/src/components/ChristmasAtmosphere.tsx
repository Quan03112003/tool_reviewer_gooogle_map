import React, { useMemo } from 'react';

const CHRISTMAS_STORAGE_KEY = 'a25_christmas_theme_enabled';

export function getInitialChristmasEnabled(): boolean {
  try {
    const saved = localStorage.getItem(CHRISTMAS_STORAGE_KEY);
    if (saved === 'false') return false;
    return true; // Default ON for December festive season
  } catch {
    return true;
  }
}

export function saveChristmasEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(CHRISTMAS_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

interface FlakeSpec {
  id: number;
  leftPct: number;
  sizePx: number;
  durationSec: number;
  delaySec: number;
  driftPx: number;
  opacity: number;
  glyph: string;
}

/**
 * Lightweight, pointer-events-none luxury Christmas snowfall overlay.
 * Uses deterministic pseudo-random distribution so snowflakes stay smooth across re-renders.
 */
export const ChristmasSnowfall: React.FC<{ enabled: boolean; darkBackdrop?: boolean }> = ({
  enabled,
  darkBackdrop = false,
}) => {
  const flakes = useMemo<FlakeSpec[]>(() => {
    const glyphs = ['❄', '❅', '•', '✦'];
    return Array.from({ length: 24 }, (_, idx) => {
      const seed = (idx * 37 + 13) % 100;
      const seed2 = (idx * 53 + 29) % 100;
      return {
        id: idx,
        leftPct: (idx * 4.2 + (seed % 5)) % 98,
        sizePx: idx % 3 === 0 ? 14 : idx % 3 === 1 ? 10 : 8,
        durationSec: 11 + (seed % 11),
        delaySec: -((seed2 % 18) * 0.9),
        driftPx: (idx % 2 === 0 ? 1 : -1) * (18 + (seed % 34)),
        opacity: darkBackdrop ? 0.35 + (seed % 40) / 100 : 0.25 + (seed % 30) / 100,
        glyph: glyphs[idx % glyphs.length],
      };
    });
  }, [darkBackdrop]);

  if (!enabled) return null;

  return (
    <div aria-hidden="true" className="fixed inset-0 pointer-events-none overflow-hidden z-40">
      {flakes.map((f) => (
        <span
          key={f.id}
          className={`a25-snowflake ${darkBackdrop ? 'text-amber-100' : 'text-rose-300/90'}`}
          style={
            {
              left: `${f.leftPct}%`,
              fontSize: `${f.sizePx}px`,
              animationDuration: `${f.durationSec}s`,
              animationDelay: `${f.delaySec}s`,
              '--flake-drift': `${f.driftPx}px`,
              '--flake-opacity': f.opacity,
            } as React.CSSProperties
          }
        >
          {f.glyph}
        </span>
      ))}
    </div>
  );
};

/**
 * Subtle luxury warm fairy-lights garland (champagne gold, ruby crimson, emerald pine).
 */
export const ChristmasLightsGarland: React.FC<{ enabled: boolean }> = ({ enabled }) => {
  if (!enabled) return null;
  const bulbs = Array.from({ length: 22 }, (_, i) => {
    const colors = ['#f5c542', '#e11d48', '#10b981', '#fde68a'];
    const x = 30 + i * 64;
    const y = i % 2 === 0 ? 16 : 21;
    return { i, x, y, color: colors[i % colors.length], delay: `${(i % 4) * 0.55}s` };
  });

  return (
    <div aria-hidden="true" className="w-full overflow-hidden pointer-events-none select-none leading-none">
      <svg
        viewBox="0 0 1440 30"
        preserveAspectRatio="none"
        className="w-full h-6 block"
      >
        <path
          d="M0,4 Q180,26 360,8 T720,8 T1080,8 T1440,6"
          fill="none"
          stroke="rgba(212, 166, 70, 0.45)"
          strokeWidth="1.5"
        />
        {bulbs.map((b) => (
          <g key={b.i} transform={`translate(${b.x}, ${b.y})`}>
            <rect x="-2" y="-5" width="4" height="4" rx="1" fill="#475569" />
            <ellipse
              cx="0"
              cy="2"
              rx="3.4"
              ry="4.8"
              fill={b.color}
              className="a25-bulb"
              style={{ color: b.color, animationDelay: b.delay }}
            />
          </g>
        ))}
      </svg>
    </div>
  );
};
