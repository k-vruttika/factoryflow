import { Tooltip } from '../components/ui';
import { cn } from '../lib/cn.js';
import { healthState, useGetHealthQuery } from '../store/api.js';

const dotClass = {
  loading: 'bg-muted',
  ok: 'live-dot',
  degraded: 'bg-bottleneck',
  down: 'bg-bottleneck',
};

/** Small API status dot for the top bar. Polls /api/v1/health every 30 s. */
export default function HealthDot() {
  const result = useGetHealthQuery(undefined, { pollingInterval: 30_000 });
  const { state, label, detail } = healthState(result);

  return (
    <Tooltip content={detail ? `${label} (${detail})` : label}>
      <span
        role="status"
        aria-label={label}
        tabIndex={0}
        className="inline-flex h-10 items-center gap-2 rounded px-2 text-2xs text-muted"
      >
        <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', dotClass[state])} />
        <span className="hidden font-mono nav:inline" aria-hidden="true">
          API
        </span>
      </span>
    </Tooltip>
  );
}
