import { useEffect, useState } from 'react';

const TOKENS = [
  'bg',
  'surface',
  'surface2',
  'border',
  'text',
  'muted',
  'bottleneck',
  'good',
  'cause-process',
  'cause-rework',
  'cause-changeover',
  'cause-breakdown',
];

/** Read the design tokens (RGB channels on :root) as CSS colour strings Three.js accepts. */
export function readTokenColors(el = document.documentElement) {
  const style = getComputedStyle(el);
  return Object.fromEntries(
    TOKENS.map((t) => {
      const channels = style.getPropertyValue(`--${t}`).trim().split(/\s+/).map(Number);
      const ok = channels.length === 3 && channels.every((c) => Number.isFinite(c));
      return [t, ok ? `rgb(${channels.join(',')})` : 'rgb(128,128,128)'];
    }),
  );
}

/**
 * The scene's colours, from the same tokens as the rest of the UI (no hex in components), and
 * updated when the theme switches (data-theme on <html>).
 */
export function useTokenColors() {
  const [colors, setColors] = useState(() => readTokenColors());
  useEffect(() => {
    const html = document.documentElement;
    const observer = new MutationObserver(() => setColors(readTokenColors()));
    observer.observe(html, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return colors;
}

/** Colour of a machine state: cause colours for active states, muted for waiting. */
export function stateColor(colors, state, waitingColor = colors.surface2) {
  switch (state) {
    case 'process':
      return colors['cause-process'];
    case 'rework':
      return colors['cause-rework'];
    case 'changeover':
      return colors['cause-changeover'];
    case 'breakdown':
      return colors['cause-breakdown'];
    default:
      return waitingColor;
  }
}
