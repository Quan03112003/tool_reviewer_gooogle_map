import React, { useEffect, useRef, useState } from 'react';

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

interface CanvasFlake {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  speedX: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  rotation: number;
  rotSpeed: number;
  opacity: number;
  isCrystal: boolean;
  tint: string;
}

function drawSnowCrystal(
  ctx: CanvasRenderingContext2D,
  r: number,
  strokeStyle: string,
  shadowColor: string
) {
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = Math.max(1.2, r * 0.17);
  ctx.lineCap = 'round';
  ctx.shadowColor = shadowColor;
  ctx.shadowBlur = 4;

  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(cos * r, sin * r);
    // Tiny crystal side branches
    const bx = cos * r * 0.6;
    const by = sin * r * 0.6;
    const br = r * 0.3;
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + Math.cos(angle + 0.65) * br, by + Math.sin(angle + 0.65) * br);
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + Math.cos(angle - 0.65) * br, by + Math.sin(angle - 0.65) * br);
    ctx.stroke();
  }
}

/**
 * 60fps HTML5 Canvas Christmas snowfall overlay.
 * - Draws crisp 6-pointed snowflake crystals + soft glowing snowballs across the full screen.
 * - Immune to Windows prefers-reduced-motion CSS freezing or missing Unicode font glyphs.
 * - Strictly pointer-events-none and controlled directly by the user's BẬT/TẮT toggle.
 */
export const ChristmasSnowfall: React.FC<{
  enabled: boolean;
  darkBackdrop?: boolean;
  boosted?: boolean;
}> = ({ enabled, darkBackdrop = false, boosted = false }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const lightTints = ['#38bdf8', '#0ea5e9', '#60a5fa', '#ffffff', '#f59e0b'];
    const darkTints = ['#ffffff', '#e0f2fe', '#bae6fd', '#fde68a', '#fecdd3'];
    const palette = darkBackdrop ? darkTints : lightTints;

    const count = boosted ? 120 : 68;
    const flakes: CanvasFlake[] = Array.from({ length: count }, (_, idx) => {
      const isCrystal = idx % 3 !== 2;
      const radius = isCrystal ? 5 + Math.random() * 6.5 : 2.2 + Math.random() * 3.8;
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        radius,
        speedY: (boosted ? 1.15 : 0.65) + Math.random() * (boosted ? 1.85 : 1.25),
        speedX: (Math.random() - 0.5) * 0.45,
        swayAmp: 0.4 + Math.random() * 0.9,
        swayFreq: 0.008 + Math.random() * 0.015,
        phase: Math.random() * Math.PI * 2,
        rotation: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.025,
        opacity: darkBackdrop ? 0.55 + Math.random() * 0.42 : 0.48 + Math.random() * 0.44,
        isCrystal,
        tint: palette[idx % palette.length],
      };
    });

    let rafId = 0;
    let tick = 0;
    const shadowColor = darkBackdrop ? 'rgba(255,255,255,0.55)' : 'rgba(15, 23, 42, 0.28)';

    const render = () => {
      tick++;
      ctx.clearRect(0, 0, width, height);

      for (const f of flakes) {
        f.y += f.speedY;
        f.x += f.speedX + Math.sin(tick * f.swayFreq + f.phase) * f.swayAmp;
        f.rotation += f.rotSpeed;

        if (f.y > height + 20) {
          f.y = -16;
          f.x = Math.random() * width;
        }
        if (f.x > width + 20) f.x = -16;
        if (f.x < -20) f.x = width + 16;

        ctx.save();
        ctx.globalAlpha = f.opacity;
        ctx.translate(f.x, f.y);
        if (f.isCrystal) {
          ctx.rotate(f.rotation);
          drawSnowCrystal(ctx, f.radius, f.tint, shadowColor);
        } else {
          ctx.shadowColor = shadowColor;
          ctx.shadowBlur = 4;
          ctx.fillStyle = f.tint;
          ctx.beginPath();
          ctx.arc(0, 0, f.radius, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [enabled, darkBackdrop, boosted]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-[9990]"
    />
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
 * festive snow/gold sparkles pop outward from the cursor without blocking clicks.
 */
export const ChristmasClickSparkles: React.FC<{ enabled: boolean }> = ({ enabled }) => {
  const [particles, setParticles] = useState<SparkleParticle[]>([]);
  const nextIdRef = useRef(1);

  useEffect(() => {
    if (!enabled) return;
    const glyphs = ['❄', '✦', '✨', '❅', '★'];
    const colors = ['#f59e0b', '#e11d48', '#0ea5e9', '#10b981', '#d4a646'];

    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const isInteractive = Boolean(target?.closest('button, a, [role="button"], summary'));
      const count = isInteractive ? 8 : 5;
      const batch: SparkleParticle[] = [];
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
        const dist = (isInteractive ? 30 : 20) + Math.random() * 26;
        batch.push({
          id: nextIdRef.current++,
          x: e.clientX,
          y: e.clientY,
          dx: Math.round(Math.cos(angle) * dist),
          dy: Math.round(Math.sin(angle) * dist - 10),
          glyph: glyphs[(nextIdRef.current + i) % glyphs.length],
          color: colors[(nextIdRef.current + i) % colors.length],
          size: isInteractive ? 14 + (i % 3) * 3 : 11 + (i % 2) * 3,
        });
      }
      setParticles((prev) => [...prev.slice(-40), ...batch]);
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
