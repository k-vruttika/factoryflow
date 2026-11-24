import { Hammer } from 'lucide-react';
import { getPage } from '../app/pages.js';
import { EmptyState, Panel } from '../components/ui';

/** Stand-in until the page is built. TODO(later phase): replace with the real screen. */
export default function PagePlaceholder({ pageId }) {
  const page = getPage(pageId);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">{page.title}</h1>
      <Panel>
        <EmptyState
          icon={Hammer}
          title="Coming in a later phase"
          description={`Planned: ${page.concept}.`}
        />
      </Panel>
    </div>
  );
}
