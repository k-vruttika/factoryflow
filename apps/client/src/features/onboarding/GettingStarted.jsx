import { Link } from 'react-router-dom';
import { CheckCircle2, Circle } from 'lucide-react';
import { PERMISSIONS as P } from '@factoryflow/shared';
import { canAccess } from '../../auth/access.js';
import { useCurrentUser } from '../../auth/hooks.js';
import { Panel } from '../../components/ui';
import {
  useListScenariosQuery,
  useListSimulationsInfiniteQuery,
} from '../../store/simulationApi.js';
import { cn } from '../../lib/cn.js';

/**
 * First steps for a new plant, shown on Command Center until a simulation has finished:
 * design a line, make a scenario, run it. Each step ticks itself off from real data and links to
 * where it is done. Hidden for roles that cannot run simulations, and while anything is loading
 * or failed (it is a hint, never a blocker).
 */
export function GettingStarted({ lineCount }) {
  const user = useCurrentUser();
  const canRun = canAccess(user?.role, P.RUN_SIMULATIONS);
  const scenarios = useListScenariosQuery(undefined, { skip: !canRun });
  const runs = useListSimulationsInfiniteQuery(
    { status: 'succeeded', limit: 1 },
    { skip: !canRun },
  );

  if (!canRun || scenarios.isLoading || runs.isLoading || scenarios.error || runs.error)
    return null;
  const hasRun = (runs.data?.pages[0]?.data.length ?? 0) > 0;
  if (hasRun) return null;

  const steps = [
    {
      title: 'Design a production line',
      detail: 'Add its machines in flow order.',
      to: '/line-designer',
      done: lineCount > 0,
    },
    {
      title: 'Create a scenario',
      detail: 'A copy of the line to simulate and change.',
      to: '/simulation-runs/scenarios',
      done: (scenarios.data?.length ?? 0) > 0,
    },
    {
      title: 'Run your first simulation',
      detail: 'Then Bottleneck Intelligence shows which machine holds the line back.',
      to: '/simulation-runs',
      done: false,
    },
  ];
  const next = steps.find((s) => !s.done);

  return (
    <Panel title="Getting started" subtitle={`${steps.filter((s) => s.done).length} of 3 done`}>
      <ol className="grid grid-cols-3 gap-3">
        {steps.map((step, i) => {
          const Icon = step.done ? CheckCircle2 : Circle;
          return (
            <li
              key={step.to}
              className={cn(
                'flex gap-3 rounded border p-3',
                step === next ? 'border-text' : 'border-border',
              )}
            >
              <Icon
                className={cn('mt-0.5 h-4 w-4 shrink-0', step.done ? 'text-good' : 'text-muted')}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className={cn('text-sm font-medium', step.done && 'text-muted line-through')}>
                  <span className="sr-only">
                    Step {i + 1}, {step.done ? 'done' : 'to do'}:{' '}
                  </span>
                  {step.done ? (
                    step.title
                  ) : (
                    <Link to={step.to} className="underline-offset-2 hover:underline">
                      {step.title}
                    </Link>
                  )}
                </p>
                <p className="text-2xs text-muted">{step.detail}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}
