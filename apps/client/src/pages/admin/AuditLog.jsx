import { ScrollText } from 'lucide-react';
import { EmptyState, Panel } from '../../components/ui';

// TODO(Phase 10): searchable audit log with cursor pagination and before/after diffs.
// Entries are already written by the server (auditLogs collection) for user and plant changes.
export default function AuditLog() {
  return (
    <Panel>
      <EmptyState
        icon={ScrollText}
        title="Audit log arrives in Phase 10"
        description="User, role and plant changes are already being recorded. The searchable log with diffs is built in Phase 10."
      />
    </Panel>
  );
}
