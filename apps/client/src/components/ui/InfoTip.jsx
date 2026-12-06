import { useId } from 'react';
import { Info } from 'lucide-react';
import { Tooltip } from './Tooltip.jsx';

/**
 * A small ⓘ button that explains something on hover or keyboard focus, so explanations do
 * not sit on the page as text. Screen readers get the text as the button's description.
 */
export function InfoTip({ label, children }) {
  const textId = useId();
  return (
    <>
      <Tooltip content={children} side="top" className="max-w-xs text-xs leading-snug">
        <button
          type="button"
          aria-label={label ? `About ${label}` : 'More information'}
          aria-describedby={textId}
          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted transition-colors hover:text-text"
        >
          <Info className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </Tooltip>
      <span id={textId} className="sr-only">
        {children}
      </span>
    </>
  );
}
