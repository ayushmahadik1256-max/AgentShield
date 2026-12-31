import { useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Layers3, BookOpen, Clock, ShieldCheck } from 'lucide-react';
import { LAYERS } from '../data/evidence';
import { useCapabilities } from '../hooks/useCapabilities';
import { GlassCard, SectionHeading, StatusPill } from './GlassPrimitives';

const ACCENTS = {
  emerald: { line: 'rgba(22,163,74,0.55)', glow: 'rgba(22,163,74,0.18)', text: '#15803D' },
  amber: { line: 'rgba(217,119,6,0.55)', glow: 'rgba(217,119,6,0.18)', text: '#B45309' },
  ink: { line: 'rgba(15,23,42,0.42)', glow: 'rgba(15,23,42,0.12)', text: '#0F172A' },
};

export function LayerStack3D() {
  const [selected, setSelected] = useState(0);
  const { canHover, reducedMotion: capReduced } = useCapabilities();
  const reducedMotion = useReducedMotion() || capReduced;
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const layer = LAYERS[selected];

  const handleTilt = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!canHover || reducedMotion) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const nx = (event.clientX - rect.left) / rect.width - 0.5;
    const ny = (event.clientY - rect.top) / rect.height - 0.5;
    setTilt({ x: -ny * 5, y: nx * 6 });
  };

  return (
    <section className="mx-auto w-full max-w-[1280px] scroll-mt-24 px-5 py-24 sm:px-8 lg:px-16" id="layers">
      <SectionHeading
        title="Four layers, one pipeline"
        description="Select a plate to separate the stack and see what it checks, when it runs and which result backs it."
      />

      <div className="mt-10 grid gap-6 lg:grid-cols-12">
        <GlassCard strong className="min-w-0 p-5 sm:p-7 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-[13px] font-medium text-ink/70">
              <Layers3 size={16} aria-hidden="true" />
              Isometric stack
            </span>
            <span className="code-surface text-[12px] text-ink/50">01 → 04</span>
          </div>

          <div
            aria-hidden="true"
            className={`pointer-events-none mt-6 flex h-[320px] items-center justify-center sm:h-[380px] ${canHover && !reducedMotion ? 'tilt-surface' : ''}`}
            style={{ '--tilt-x': `${tilt.x}deg`, '--tilt-y': `${tilt.y}deg`, perspective: '1200px' } as CSSProperties}
            onPointerMove={handleTilt}
            onPointerLeave={() => setTilt({ x: 0, y: 0 })}
          >
            <div
              className="relative h-[180px] w-[215px] sm:h-[240px] sm:w-[300px]"
              style={{
                transformStyle: 'preserve-3d',
                transform: `rotateX(58deg) rotateZ(-32deg)`,
                transition: reducedMotion ? 'none' : 'transform 240ms ease-out',
              }}
            >
              {LAYERS.map((item, index) => {
                const isSelected = selected === index;
                const separation = reducedMotion ? 0 : isSelected ? 128 : -index * 18;
                const palette = ACCENTS[item.accent];
                return (
                  <div
                    key={item.id}
                    className="absolute inset-0 rounded-[22px] border text-left"
                    style={{
                      transform: `translateZ(${separation}px)`,
                      transition: reducedMotion ? 'none' : 'transform 420ms cubic-bezier(0.22,1,0.36,1), box-shadow 300ms ease-out',
                      background: isSelected
                        ? `linear-gradient(145deg, rgba(255,255,255,0.94), ${palette.glow})`
                        : 'rgba(255,255,255,0.66)',
                      borderColor: isSelected ? palette.line : 'rgba(255,255,255,0.95)',
                      boxShadow: isSelected
                        ? `0 18px 44px -16px ${palette.line}, 0 1px 0 rgba(255,255,255,1) inset`
                        : '0 8px 24px -14px rgba(15,23,42,0.18), 0 1px 0 rgba(255,255,255,0.95) inset',
                      backdropFilter: 'blur(20px) saturate(180%)',
                      WebkitBackdropFilter: 'blur(20px) saturate(180%)',
                    }}
                  >
                    <span className="absolute left-4 top-4 flex items-center gap-2">
                      <span
                        className="code-surface text-[12px] font-medium"
                        style={{ color: palette.text }}
                      >
                        {item.number}
                      </span>
                      <span className="text-[14px] font-medium text-ink">{item.name}</span>
                    </span>
                    <span className="absolute bottom-4 left-4 right-4 text-[12px] text-ink/60">
                      {item.short}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="snap-rail mt-4 w-full gap-2 pb-1" role="group" aria-label="Select a shield layer">
            {LAYERS.map((item, index) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={selected === index}
                onClick={() => setSelected(index)}
                className={`btn-step min-h-[44px] shrink-0 rounded-full border px-3.5 text-[13px] font-medium transition-colors ${
                  selected === index
                    ? 'border-[#16A34A]/40 bg-[#16A34A]/12 text-[#15803D]'
                    : 'border-ink/10 bg-white/70 text-ink/70'
                }`}
              >
                {item.number} · {item.name}
              </button>
            ))}
          </div>
        </GlassCard>

        <GlassCard strong className="min-w-0 p-6 sm:p-8 lg:col-span-6">
          <motion.div
            key={layer.id}
            initial={reducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
          >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="code-surface text-[12px] font-medium text-[#15803D]">
                    LAYER {layer.number}
                  </span>
                  <h3 className="mt-1 text-[clamp(1.5rem,2.4vw,2rem)] font-medium tracking-[-0.03em] text-ink">
                    {layer.name}
                  </h3>
                </div>
                <StatusPill tone={layer.accent === 'amber' ? 'amber' : 'emerald'}>
                  <ShieldCheck size={13} aria-hidden="true" />
                  {layer.citation}
                </StatusPill>
              </div>

              <p className="mt-4 text-[16px] leading-[1.6] text-ink/80">{layer.mechanism}</p>

              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-ink/8 bg-canvas/90 p-4">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink/70">
                    <Clock size={14} aria-hidden="true" />
                    Latency handling
                  </span>
                  <p className="mt-2 text-[14px] leading-[1.55] text-ink/80">{layer.latency}</p>
                </div>
                <div className="rounded-2xl border border-ink/8 bg-canvas/90 p-4">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink/70">
                    <BookOpen size={14} aria-hidden="true" />
                    Cited benchmark
                  </span>
                  <p className="mt-2 text-[14px] leading-[1.55] text-ink/80">{layer.benchmark}</p>
                </div>
              </div>
          </motion.div>
        </GlassCard>
      </div>
    </section>
  );
}
