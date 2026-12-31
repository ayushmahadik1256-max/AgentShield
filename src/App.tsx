import { useState } from 'react';
import { GlassNav } from './components/GlassNav';
import { Hero3DStage } from './components/Hero3DStage';
import { LiveSandbox } from './components/LiveSandbox';
import { LayerStack3D } from './components/LayerStack3D';
import { EvidenceAndBenchmarks } from './components/EvidenceAndBenchmarks';
import { MobileNavSheet } from './components/MobileNavSheet';
import { ActionButton, GlassCard } from './components/GlassPrimitives';

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <>
      <a
        href="#top"
        className="glass-surface-strong fixed left-4 z-50 inline-flex min-h-[44px] -translate-y-24 items-center rounded-full px-4 text-[14px] font-medium text-ink focus:translate-y-3"
      >
        Skip to content
      </a>
      <GlassNav onOpenMenu={() => setMenuOpen(true)} menuOpen={menuOpen} />

      <main>
        <Hero3DStage />
        <LiveSandbox />
        <LayerStack3D />
        <EvidenceAndBenchmarks />
      </main>

      <footer className="mx-auto w-full max-w-[1280px] px-5 pb-36 pt-8 sm:px-8 lg:px-16 lg:pb-16">
        <GlassCard strong className="p-6 sm:p-10">
          <div className="flex flex-wrap items-center justify-between gap-6">
            <div className="max-w-2xl">
              <h2 className="text-[clamp(1.6rem,3vw,2.5rem)] font-medium leading-[1.12] tracking-[-0.035em] text-ink">
                Put the firewall between the agent and its tools
              </h2>
              <p className="mt-3 text-[16px] leading-[1.6] text-ink/70">
                Inspect inputs, plans, tool calls and memory writes with an Ed25519-signed, SHA-256 hash-chained audit log.
              </p>
            </div>
            <ActionButton
              onClick={() => document.getElementById('sandbox')?.scrollIntoView({ behavior: 'auto' })}
            >
              Run Live Attack
            </ActionButton>
          </div>
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-ink/10 pt-5 text-[13px] text-ink/60">
            <span>AgentShield · 2026</span>
            <span>Sources: Zhan 2024; Shi 2025; Zhu 2025; Tripathi 2026; Li 2025; Zhang 2026.</span>
          </div>
        </GlassCard>
      </footer>

      <MobileNavSheet open={menuOpen} setOpen={setMenuOpen} />
    </>
  );
}
