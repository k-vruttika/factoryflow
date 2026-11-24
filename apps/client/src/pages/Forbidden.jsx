import { Lock } from 'lucide-react';
import { ROLE_LABELS } from '@factoryflow/shared';
import { ButtonLink, EmptyState, Panel } from '../components/ui';
import { useCurrentUser } from '../auth/hooks.js';
import { homeFor } from '../auth/access.js';

export default function Forbidden() {
  const user = useCurrentUser();
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">No access</h1>
      <Panel>
        <EmptyState
          icon={Lock}
          title="You don't have access to this page"
          description={`Your role (${ROLE_LABELS[user?.role] ?? 'unknown'}) cannot open it. Ask an admin if you need access.`}
          action={<ButtonLink to={homeFor(user?.role)}>Go to your home page</ButtonLink>}
        />
      </Panel>
    </div>
  );
}
