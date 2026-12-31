import type { Config } from 'tailwindcss';

export default {
  future: {
    hoverOnlyWhenSupported: true,
  },
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#F8FAFC',
        ink: '#0F172A',
        emerald: {
          shield: '#16A34A',
        },
        crimson: {
          alert: '#DC2626',
        },
        amber: {
          explain: '#D97706',
        },
      },
      fontFamily: {
        sans: ['Geist', '"Noto Sans Devanagari"', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        glass: '0 1px 0 0 rgba(255,255,255,0.9) inset, 0 10px 30px -12px rgba(15,23,42,0.10), 0 2px 6px -2px rgba(15,23,42,0.05)',
        'glass-lg': '0 1px 0 0 rgba(255,255,255,0.95) inset, 0 24px 64px -20px rgba(15,23,42,0.16), 0 4px 12px -4px rgba(15,23,42,0.06)',
      },
      backdropBlur: {
        glass: '20px',
      },
    },
  },
  plugins: [],
} satisfies Config;
