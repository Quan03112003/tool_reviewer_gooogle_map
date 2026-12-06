import React, { useEffect, useMemo, useRef, useState } from 'react';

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
  colorClass: string;
}

/**
 * Vivid, multi-depth, pointer-events-none Christmas snowfall overlay.
 * Clearly visible across both dark sidebars/backdrops and warm cream dashboard surfaces.
 */
export const ChristmasSnowfall: React.FC<{
  enabled: boolean;
  darkBackdrop?: boolean;
  boosted?: boolean;
}> = ({ enabled, darkBackdrop = false, boosted = false }) => {
  const flakes = useMemo<FlakeSpec[]>(() => {
    const glyphs = ['❄', '❅', '❆', '✦', '•'];
    const lightPalette = [
      'text-sky-400 drop-shadow-[0_1px_3px_rgba(14,165,233,0.45)]',
      'text-white drop-shadow-[0_1px_4px_rgba(15,23,42,0.35)]',
      'text-amber-400 drop-shadow-[0_1px_3px_rgba(217,119,6,0.45)]',
      'text-rose-400 drop-shadow-[0_1px_3px_rgba(139,30,36,0.35)]',
      'text-cyan-400 drop-shadow-[0_1px_3px_rgba(6,182,212,0.4)]',
    ];
    const darkPalette = [
      'text-white drop-shadow-[0_0_6px_rgba(255,255,255,0.7)]',
      'text-sky-200 drop-shadow-[0_0_6px_rgba(186,230,253,0.65)]',
      'text-amber-200 drop-shadow-[0_0_6px_rgba(253,230,138,0.7)]',
      'text-rose-200 drop-shadow-[0_0_5px_rgba(254,205,211,0.55)]',
    ];
    const count = boosted ? 72 : 46;
    return Array.from({ length: count }, (_, idx) => {
      const seed = (idx * 37 + 13) % 100;
      const seed2 = (idx * 53 + 29) % 100;
      const layer = idx % 3; // 0 = foreground, 1 = mid, 2 = background
      const sizePx = layer === 0 ? 18 + (seed % 7) : layer === 1 ? 13 + (seed % 5) : 9 + (seed % 4);
      const baseDuration = layer === 0 ? 7.5 : layer === 1 ? 10.5 : 13.5;
      const durationSec = (baseDuration + (seed % 6)) * (boosted ? 0.65 : 1);
      const palette = darkBackdrop ? darkPalette : lightPalette;
      return {
        id: idx,
        leftPct: (idx * (98 / count) + (seed % 5)) % 98,
        sizePx,
        durationSec,
        delaySec: -((seed2 % 20) * 0.7),
        driftPx: (idx % 2 === 0 ? 1 : -1) * (26 + (seed % 42)),
        opacity: darkBackdrop
          ? layer === 0
            ? 0.92
            : 0.65 + (seed % 25) / 100
          : layer === 0
            ? 0.88
            : 0.58 + (seed % 28) / 100,
        glyph: glyphs[idx % glyphs.length],
        colorClass: palette[idx % palette.length],
      };
    });
  }, [darkBackdrop, boosted]);

  if (!enabled) return null;

  return (
    <div aria-hidden="true" className="fixed inset-0 pointer-events-none overflow-hidden z-40">
      {flakes.map((f) => (
        <span
          key={f.id}
          className={`a25-snowflake ${f.colorClass}`}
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

interface SparkleParticle {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  glyph: string;
  color: string;
  size: number;
}

/**
 * Interactive festive click-sparkle / snow burst:
 * Whenever the user clicks a button or interactive element in Christmas mode,
 * 6 gentle snow/gold sparkles pop outward from the click point without blocking clicks.
 */
export const ChristmasClickSparkles: React.FC<{ enabled: boolean }> = ({ enabled }) => {
  const [particles, setParticles] = useState<SparkleParticle[]>([]);
  const nextIdRef = useRef(1);

  useEffect(() => {
    if (!enabled) return;
    const glyphs = ['❄', '✦', '✨', '❅', '★'];
    const colors = ['#f59e0b', '#e11d48', '#38bdf8', '#10b981', '#d4a646'];

    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const isInteractive = Boolean(target?.closest('button, a, [role="button"], summary'));
      const count = isInteractive ? 7 : 4;
      const batch: SparkleParticle[] = [];
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
        const dist = (isInteractive ? 26 : 18) + Math.random() * 24;
        batch.push({
          id: nextIdRef.current++,
          x: e.clientX,
          y: e.clientY,
          dx: Math.round(Math.cos(angle) * dist),
          dy: Math.round(Math.sin(angle) * dist - 8),
          glyph: glyphs[(nextIdRef.current + i) % glyphs.length],
          color: colors[(nextIdRef.current + i) % colors.length],
          size: isInteractive ? 12 + (i % 3) * 3 : 10 + (i % 2) * 3,
        });
      }
      setParticles((prev) => [...prev.slice(-36), ...batch]);
      const ids = new Set(batch.map((p) => p.id));
      window.setTimeout(() => {
        setParticles((prev) => prev.filter((p) => !ids.has(p.id)));
      }, 720);
    };

    window.addEventListener('click', handleClick, { passive: true });
    return () => window.removeEventListener('click', handleClick);
  }, [enabled]);

  if (!enabled || particles.length === 0) return null;

  return (
    <div aria-hidden="true" className="fixed inset-0 pointer-events-none overflow-hidden z-[9999]">
      {particles.map((p) => (
        <span
          key={p.id}
          className="a25-click-sparkle"
          style={
            {
              left: `${p.x}px`,
              top: `${p.y}px`,
              color: p.color,
              fontSize: `${p.size}px`,
              '--sx': `${p.dx}px`,
              '--sy': `${p.dy}px`,
            } as React.CSSProperties
          }
        >
          {p.glyph}
        </span>
      ))}
    </div>
  );
};

/**
 * Luxury warm twinkling fairy-lights garland with golden cord & glowing bulbs.
 */
export const ChristmasLightsGarland: React.FC<{ enabled: boolean }> = ({ enabled }) => {
  if (!enabled) return null;
  const bulbs = Array.from({ length: 24 }, (_, i) => {
    const colors = ['#f5c542', '#fb7185', '#34d399', '#fde68a', '#38bdf8'];
    const x = 24 + i * 60;
    const y = i % 2 === 0 ? 15 : 22;
    return { i, x, y, color: colors[i % colors.length], delay: `${(i % 5) * 0.4}s` };
  });

  return (
    <div aria-hidden="true" className="w-full overflow-hidden pointer-events-none select-none leading-none">
      <svg viewBox="0 0 1440 34" preserveAspectRatio="none" className="w-full h-7 block">
        <path
          d="M0,4 Q180,28 360,8 T720,8 T1080,8 T1440,6"
          fill="none"
          stroke="rgba(212, 166, 70, 0.55)"
          strokeWidth="1.8"
        />
        {bulbs.map((b) => (
          <g key={b.i} transform={`translate(${b.x}, ${b.y})`}>
            <rect x="-2" y="-5" width="4" height="4" rx="1" fill="#64748b" />
            <ellipse
              cx="0"
              cy="2"
              rx="3.8"
              ry="5.4"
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
