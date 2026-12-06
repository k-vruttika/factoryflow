// Single Tailwind config for the design system (SYNOPSIS section 11.2 and 11.6).
// Colours resolve to CSS variables (RGB channels) set per data-theme in src/styles/tokens.css,
// so opacity modifiers such as bg-bottleneck/20 work in both themes.
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    // 760px is where the sidebar turns into a top bar.
    screens: { sm: '640px', nav: '760px', lg: '1024px', xl: '1280px', '2xl': '1440px' },
    extend: {
      colors: {
        bg: token('bg'),
        surface: token('surface'),
        surface2: token('surface2'),
        border: token('border'),
        text: token('text'),
        muted: token('muted'),
        bottleneck: token('bottleneck'),
        good: token('good'),
        'cause-process': token('cause-process'),
        'cause-rework': token('cause-rework'),
        'cause-changeover': token('cause-changeover'),
        'cause-breakdown': token('cause-breakdown'),
      },
      borderColor: { DEFAULT: token('border') },
      // Panels use 4-6 px corners.
      borderRadius: { none: '0', sm: '4px', DEFAULT: '4px', md: '6px', lg: '6px', full: '9999px' },
      fontFamily: {
        sans: ['"Space Grotesk"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      // Data labels never go below 11 px.
      fontSize: { '2xs': ['0.6875rem', { lineHeight: '1rem' }] },
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'pop-in': {
          from: { opacity: '0', transform: 'translate(-50%, -48%) scale(0.98)' },
          to: { opacity: '1', transform: 'translate(-50%, -50%) scale(1)' },
        },
        'slide-in-right': { from: { transform: 'translateX(100%)' }, to: { transform: 'none' } },
        'slide-in-left': { from: { transform: 'translateX(-100%)' }, to: { transform: 'none' } },
        'slide-in-bottom': { from: { transform: 'translateY(100%)' }, to: { transform: 'none' } },
        'toast-in': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'none' },
        },
        shimmer: { '100%': { transform: 'translateX(100%)' } },
      },
      // All overlay motion stays under 200 ms.
      animation: {
        'fade-in': 'fade-in 150ms ease-out',
        'pop-in': 'pop-in 150ms ease-out',
        'slide-in-right': 'slide-in-right 180ms ease-out',
        'slide-in-left': 'slide-in-left 180ms ease-out',
        'slide-in-bottom': 'slide-in-bottom 180ms ease-out',
        'toast-in': 'toast-in 150ms ease-out',
        shimmer: 'shimmer 1.4s infinite',
      },
    },
  },
  plugins: [],
};
