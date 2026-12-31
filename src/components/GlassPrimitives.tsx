import type { ButtonHTMLAttributes, ReactNode } from 'react';

export function GlassCard({
  children,
  className = '',
  strong = false,
  id,
}: {
  children: ReactNode;
  className?: string;
  strong?: boolean;
  id?: string;
}) {
  return (
    <div id={id} className={`${strong ? 'glass-surface-strong' : 'glass-surface'} rounded-[24px] ${className}`}>
      {children}
    </div>
  );
}

export function SectionHeading({
  title,
  description,
  id,
}: {
  title: string;
  description: string;
  id?: string;
}) {
  return (
    <div className="max-w-3xl">
      <h2
        id={id}
        className="text-[clamp(1.75rem,3.4vw,2.75rem)] font-medium leading-[1.12] tracking-[-0.035em] text-ink"
      >
        {title}
      </h2>
      <p className="mt-4 text-[16px] leading-[1.6] text-ink/70">{description}</p>
    </div>
  );
}

export function ActionButton({
  children,
  variant = 'primary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger';
}) {
  const styles =
    variant === 'primary'
      ? 'bg-[#16A34A] text-white border border-white/40 shadow-[0_10px_24px_-10px_rgba(22,163,74,0.65)]'
      : variant === 'danger'
        ? 'bg-[#DC2626] text-white border border-white/40 shadow-[0_10px_24px_-10px_rgba(220,38,38,0.55)]'
        : 'glass-surface text-ink border border-white/90';

  return (
    <button
      type="button"
      className={`btn-step inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-5 text-[15px] font-medium transition-colors ${styles} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function StatusPill({
  tone,
  children,
}: {
  tone: 'emerald' | 'crimson' | 'amber' | 'ink';
  children: ReactNode;
}) {
  const tones = {
    emerald: 'bg-[#16A34A]/10 text-[#15803D] border-[#16A34A]/25',
    crimson: 'bg-[#DC2626]/10 text-[#B91C1C] border-[#DC2626]/25',
    amber: 'bg-[#D97706]/10 text-[#B45309] border-[#D97706]/25',
    ink: 'bg-[#0F172A]/6 text-[#0F172A] border-[#0F172A]/12',
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] font-medium ${tones[tone]}`}
    >
      {children}
    </span>
  );
}
