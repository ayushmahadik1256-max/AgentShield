import { lazy, Suspense, useMemo, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { ShieldCheck, Rotate3D, Move3D } from 'lucide-react';
import { useCapabilities } from '../hooks/useCapabilities';
import { ActionButton, StatusPill } from './GlassPrimitives';

const HeroCanvas = lazy(() => import('./HeroCanvas'));

const LAYER_NAMES = ['Input Sanitizer', 'Re-execution Check', 'Policy + Isolation', 'Audit Narrator'];
const TOOL_NAMES = ['UPI ₹', 'Email', 'Files'];

function webglAvailable(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

function StaticFallback() {
  return (
    <div
      className="flex h-full min-h-[180px] flex-col justify-center gap-3 p-4 sm:min-h-[300px] sm:gap-4 sm:p-8"
      role="img"
      aria-label="Four-layer AgentShield core between an AI agent and UPI, Email and Files tools"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="glass-surface rounded-2xl px-4 py-3 text-sm font-medium">AI Agent</span>
        <div className="flex flex-1 flex-col gap-1.5">
          {LAYER_NAMES.map((name, i) => (
            <span key={name} className="glass-surface rounded-xl px-3 py-1.5 text-xs font-medium">
              0{i + 1} {name}
            </span>
          ))}
        </div>
        <div className="flex flex-col gap-2">
          {TOOL_NAMES.map((name) => (
            <span key={name} className="glass-surface rounded-xl px-3 py-1.5 text-xs font-medium">
              {name}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Hero3DStage() {
  const { canHover, coarsePointer, reducedMotion } = useCapabilities();
  const [activeLayer, setActiveLayer] = useState<number | null>(null);
  const [interactActive, setInteractActive] = useState(false);
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const supported = useMemo(webglAvailable, []);

  const tiltHandler = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!canHover || reducedMotion) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const nx = (event.clientX - rect.left) / rect.width - 0.5;
    const ny = (event.clientY - rect.top) / rect.height - 0.5;
    setTilt({ x: -ny * 4, y: nx * 5 });
  };

  return (
    <section className="hero-viewport relative flex flex-col justify-center overflow-hidden px-4 pb-16 pt-[76px] sm:px-8 sm:pb-24 sm:pt-28 lg:px-16 lg:pt-32" id="top">
      <div className="mx-auto grid w-full max-w-[1280px] items-center gap-5 sm:gap-8 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-5">
          <StatusPill tone="emerald">
            <ShieldCheck size={15} aria-hidden="true" />
            4-layer runtime firewall & audit proxy
          </StatusPill>
          <h1 className="mt-4 text-[clamp(2.1rem,5.2vw,4.35rem)] font-medium leading-[1.04] tracking-[-0.045em] text-ink sm:mt-6">
            Runtime firewall for AI agents
          </h1>
          <p className="mt-3 max-w-xl text-[15px] leading-[1.5] text-ink/75 sm:mt-5 sm:text-[18px] sm:leading-[1.55]">
            Inspect every input, plan, tool call and memory write between your agent and its tools, before money or data moves.
          </p>
          <p className="mt-2.5 max-w-xl text-[13.5px] leading-[1.5] text-ink/65 sm:mt-4 sm:text-[15px] sm:leading-[1.55]">
            <strong className="font-medium text-ink">24%</strong> of 1,054 test cases: ReAct GPT-4 agents followed indirect prompt injection (Zhan 2024).
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3 sm:mt-7">
            <ActionButton onClick={() => document.getElementById('sandbox')?.scrollIntoView({ behavior: 'auto' })}>
              Run Live Attack
            </ActionButton>
            <ActionButton
              variant="secondary"
              onClick={() => document.getElementById('layers')?.scrollIntoView({ behavior: 'auto' })}
            >
              See the 4 layers
            </ActionButton>
          </div>
        </div>

        <div className="min-w-0 lg:col-span-7">
          <div
            className={`hero-canvas-shell glass-surface-strong relative min-w-0 overflow-hidden rounded-[28px] ${canHover && !reducedMotion ? 'tilt-surface' : ''}`}
            data-interact={interactActive ? 'active' : 'inactive'}
            onPointerMove={tiltHandler}
            onPointerLeave={() => setTilt({ x: 0, y: 0 })}
            style={{ '--tilt-x': `${tilt.x}deg`, '--tilt-y': `${tilt.y}deg` } as CSSProperties}
          >
            <div className="flex items-center justify-between gap-2 border-b border-ink/8 px-3 py-2.5 sm:px-5 sm:py-3">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-[#16A34A] pulse-loop" />
                <span className="text-[12px] font-medium text-ink sm:text-[13px]">AgentShield Core · live pipeline</span>
              </div>
              <span className="code-surface text-[12px] text-ink/55">4 gates · 3 tools</span>
            </div>

            <div
              className="h-[180px] sm:h-[300px] lg:h-[440px]"
              role="img"
              aria-label="3D view of trusted green packets passing through four translucent glass shield layers while poisoned crimson packets deflect with sparks"
            >
              {supported ? (
                <Suspense fallback={<StaticFallback />}>
                  <HeroCanvas
                    coarse={coarsePointer}
                    reducedMotion={reducedMotion}
                    activeLayer={activeLayer}
                    interactActive={interactActive}
                  />
                </Suspense>
              ) : (
                <StaticFallback />
              )}
            </div>

            <div className="flex flex-col gap-2.5 border-t border-ink/8 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5 sm:py-3">
              <div className="snap-rail snap-wrap min-w-0 w-full gap-1.5 sm:w-auto" role="group" aria-label="Inspect a shield layer">
                {LAYER_NAMES.map((name, index) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={activeLayer === index}
                    onClick={() => setActiveLayer(activeLayer === index ? null : index)}
                    className={`chip-control shrink-0 min-h-[44px] rounded-full border px-3 text-[12px] font-medium transition-colors ${
                      activeLayer === index
                        ? 'border-[#16A34A]/40 bg-[#16A34A]/12 text-[#15803D]'
                        : 'border-ink/10 bg-white/70 text-ink/75'
                    }`}
                  >
                    0{index + 1} {name}
                  </button>
                ))}
              </div>
              <button
                type="button"
                aria-pressed={interactActive}
                onClick={() => setInteractActive((v) => !v)}
                className="btn-step inline-flex shrink-0 min-h-[44px] items-center gap-1.5 self-start rounded-full border border-ink/12 bg-white/75 px-3.5 text-[13px] font-medium text-ink sm:self-auto"
              >
                {interactActive ? <Move3D size={15} aria-hidden="true" /> : <Rotate3D size={15} aria-hidden="true" />}
                {interactActive ? 'Interacting 3D' : 'Interact 3D'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
