import { Menu } from 'lucide-react';
import { ActionButton } from './GlassPrimitives';

const NAV_LINKS = [
  { href: '#top', label: 'Pipeline' },
  { href: '#sandbox', label: 'Sandbox' },
  { href: '#layers', label: 'Layers' },
  { href: '#evidence', label: 'Evidence' },
  { href: '#coverage', label: 'Coverage' },
];

export function GlassNav({
  onOpenMenu,
  menuOpen,
}: {
  onOpenMenu: () => void;
  menuOpen: boolean;
}) {
  return (
    <header className="glass-nav-fixed fixed inset-x-0 top-0 z-20 px-4 pt-3 sm:px-8 sm:pt-4 lg:px-16">
      <div className="mx-auto flex h-[60px] w-full max-w-[1280px] items-center justify-between gap-4 rounded-full px-4 sm:px-5 glass-surface-strong">
        <a href="#top" className="glass-link flex min-h-[44px] items-center gap-2.5 rounded-full text-ink" aria-label="AgentShield home">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#16A34A]/30 bg-[#16A34A]/12">
            <svg width="19" height="19" viewBox="0 0 32 32" fill="none" aria-hidden="true">
              <path d="M16 4L26 8v8c0 6.4-4.2 10.6-10 12-5.8-1.4-10-5.6-10-12V8l10-4z" fill="#16A34A" fillOpacity="0.2" stroke="#16A34A" strokeWidth="2" strokeLinejoin="round" />
              <path d="M11 16l3.4 3.4L21 12.8" stroke="#16A34A" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <span className="text-[18px] font-medium tracking-[-0.02em]">AgentShield</span>
        </a>

        <nav className="hidden items-center gap-6 lg:flex" aria-label="Main navigation">
          {NAV_LINKS.map((item) => (
            <a key={item.href} href={item.href} className="nav-link relative inline-flex min-h-[44px] items-center text-[15px] font-medium text-ink/75">
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <ActionButton
            className="hidden sm:inline-flex"
            onClick={() => document.getElementById('sandbox')?.scrollIntoView({ behavior: 'auto' })}
          >
            Run Live Attack
          </ActionButton>
          <button
            type="button"
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={menuOpen}
            onClick={onOpenMenu}
            className="btn-step flex h-11 w-11 items-center justify-center rounded-full border border-white/90 bg-white/75 text-ink lg:hidden"
          >
            <Menu size={19} aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
