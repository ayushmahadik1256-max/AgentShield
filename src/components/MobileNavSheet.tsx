import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Menu, X, ShieldCheck, Play, Layers3, BarChart3 } from 'lucide-react';
import { ActionButton } from './GlassPrimitives';

const LINKS = [
  { href: '#top', label: 'Pipeline', icon: ShieldCheck },
  { href: '#sandbox', label: 'Live Sandbox', icon: Play },
  { href: '#layers', label: '4 Layers', icon: Layers3 },
  { href: '#evidence', label: 'Evidence', icon: BarChart3 },
  { href: '#coverage', label: 'Coverage', icon: BarChart3 },
];

export function MobileNavSheet({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (value: boolean) => void;
}) {
  const reducedMotion = useReducedMotion();
  const [dragY, setDragY] = useState(0);
  const startY = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const onHandleDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    startY.current = event.clientY;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onHandleMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (startY.current === null) return;
    setDragY(Math.max(0, event.clientY - startY.current));
  };

  const onHandleUp = () => {
    if (dragY > 110) setOpen(false);
    setDragY(0);
    startY.current = null;
  };

  return (
    <>
      <nav className="mobile-dock glass-surface-strong fixed inset-x-0 bottom-0 z-30 px-4 pt-2 sm:hidden" aria-label="Quick navigation">
        <div className="mx-auto flex max-w-lg items-center justify-between gap-2">
          {LINKS.slice(0, 3).map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="glass-link flex min-h-[44px] flex-1 flex-col items-center justify-center rounded-2xl text-[12px] font-medium text-ink/80"
            >
              <item.icon size={17} aria-hidden="true" />
              <span className="mt-0.5">{item.label}</span>
            </a>
          ))}
          <button
            type="button"
            aria-label={open ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={open}
            onClick={() => setOpen(true)}
            className="glass-link flex min-h-[44px] min-w-[56px] flex-col items-center justify-center rounded-2xl text-[12px] font-medium text-ink"
          >
            <Menu size={18} aria-hidden="true" />
            <span className="mt-0.5">Menu</span>
          </button>
        </div>
      </nav>

      <AnimatePresence>
        {open && (
          <motion.div
            className="fixed inset-0 z-40 lg:hidden"
            initial={reducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reducedMotion ? undefined : { opacity: 0 }}
            transition={{ duration: 0.18 }}
          >
            <button
              type="button"
              aria-label="Close navigation menu"
              onClick={() => setOpen(false)}
              className="absolute inset-0 bg-[#0F172A]/35 backdrop-blur-sm"
            />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="AgentShield navigation"
              className="mobile-sheet glass-surface-strong absolute inset-x-0 bottom-0 flex flex-col rounded-t-[28px] px-5 pt-3 sm:max-w-2xl sm:mx-auto"
              initial={reducedMotion ? false : { y: '100%' }}
              animate={{ y: dragY }}
              exit={reducedMotion ? undefined : { y: '100%' }}
              transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 36 }}
            >
              <button
                type="button"
                aria-label="Drag down to dismiss menu"
                onPointerDown={onHandleDown}
                onPointerMove={onHandleMove}
                onPointerUp={onHandleUp}
                onPointerCancel={onHandleUp}
                className="drag-handle mx-auto flex h-11 w-full max-w-[140px] items-center justify-center"
                style={{ touchAction: 'pan-y' }}
              >
                <span className="h-1.5 w-12 rounded-full bg-ink/20" />
              </button>

              <div className="flex items-center justify-between pb-4">
                <span className="text-[18px] font-medium tracking-[-0.02em] text-ink">AgentShield</span>
                <button
                  type="button"
                  aria-label="Close navigation menu"
                  onClick={() => setOpen(false)}
                  className="btn-step flex h-11 w-11 items-center justify-center rounded-full border border-ink/10 bg-white/80 text-ink"
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>

              <div className="drawer-scroll flex-1 overflow-y-auto pb-4" data-scroll-region>
                <div className="grid gap-2">
                  {LINKS.map((item) => (
                    <a
                      key={item.href}
                      href={item.href}
                      onClick={() => setOpen(false)}
                      className="glass-link flex min-h-[56px] items-center gap-3 rounded-2xl border border-white/90 bg-white/70 px-4 text-[16px] font-medium text-ink"
                    >
                      <item.icon size={18} className="text-[#16A34A]" aria-hidden="true" />
                      {item.label}
                    </a>
                  ))}
                </div>
                <div className="mt-6">
                  <ActionButton
                    className="w-full"
                    onClick={() => {
                      setOpen(false);
                      document.getElementById('sandbox')?.scrollIntoView({ behavior: 'auto' });
                    }}
                  >
                    Run Live Attack
                  </ActionButton>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
