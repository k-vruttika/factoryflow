import { Suspense, lazy } from 'react';
import { Skeleton } from '../../components/ui';

const FlowViewImpl = lazy(() => import('./FlowView.jsx').then((m) => ({ default: m.FlowView })));

/** The Flow view, loaded when its tab first opens (keeps Recharts out of the page bundle). */
export function FlowView(props) {
  return (
    <Suspense fallback={<Skeleton label="Loading unit flow" className="h-96" />}>
      <FlowViewImpl {...props} />
    </Suspense>
  );
}
