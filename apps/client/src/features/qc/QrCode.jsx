import { useMemo } from 'react';
import QRCode from 'qrcode';
import { cn } from '../../lib/cn.js';

/**
 * A QR code as inline SVG (crisp on screen and in print). It is drawn in the light theme
 * whatever the page theme, dark modules on a light ground, so scanners read it reliably.
 */
export function QrCode({ value, size = 144, label, className }) {
  const modules = useMemo(() => {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    return qr.modules;
  }, [value]);
  const n = modules.size;
  const quiet = 2;
  const cells = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (modules.get(y, x)) cells.push(`M${x + quiet} ${y + quiet}h1v1h-1z`);
    }
  }
  return (
    <div
      data-theme="light"
      className={cn('inline-block rounded-sm bg-surface p-1 text-text', className)}
    >
      <svg
        role="img"
        aria-label={label ?? `QR code for ${value}`}
        width={size}
        height={size}
        viewBox={`0 0 ${n + quiet * 2} ${n + quiet * 2}`}
        shapeRendering="crispEdges"
      >
        <path d={cells.join('')} fill="currentColor" />
      </svg>
    </div>
  );
}
