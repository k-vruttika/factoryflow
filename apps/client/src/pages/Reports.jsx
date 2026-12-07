import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Download, FileText, Mail, Plus } from 'lucide-react';
import {
  PERMISSIONS,
  REPORT_FORMATS,
  REPORT_FORMAT_LABELS,
  REPORT_TYPES,
  REPORT_TYPE_LABELS,
  createReportSchema,
  localDay,
  periodEnding,
} from '@factoryflow/shared';
import {
  Badge,
  Button,
  DataTable,
  Form,
  IconButton,
  Modal,
  Panel,
  SelectField,
  TextField,
  useToast,
  InfoTip,
} from '../components/ui';
import { canAccess } from '../auth/access.js';
import { useCurrentUser } from '../auth/hooks.js';
import { formatDateTime } from '../lib/format.js';
import { errorMessage } from '../store/api.js';
import {
  useCreateReportMutation,
  useDownloadReportMutation,
  useListReportsQuery,
  useSendWeeklyReportsMutation,
} from '../store/analyticsApi.js';
import { useCurrentLine, useLineNames } from '../features/lines/useCurrentLine.js';
import { LinePicker } from '../features/twin/pickers.jsx';
import { PageTitle } from '../layout/PageTitle.jsx';

const size = (bytes) =>
  bytes >= 1_048_576
    ? `${(bytes / 1_048_576).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

function NewReportDialog({ lines, defaultLineId, onClose, onCreated }) {
  const lineOptions = lines.map((l) => ({
    value: l.id,
    label: l.name,
  }));
  const form = useForm({
    // "All lines" is an empty option; the API takes null for it.
    resolver: (values, context, options) =>
      zodResolver(createReportSchema)(
        { ...values, lineId: values.lineId || null },
        context,
        options,
      ),
    defaultValues: {
      type: 'oee',
      format: 'pdf',
      lineId: defaultLineId ?? '',
      ...periodEnding(localDay(new Date()), 7),
    },
  });
  const [create, state] = useCreateReportMutation();

  async function submit(values) {
    const r = await create({ ...values, lineId: values.lineId || null });
    if (r.data) onCreated(r.data);
  }

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="New report"
      description="Made now from the latest data and kept here. At most a year per report."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="new-report-form" loading={state.isLoading}>
            Create report
          </Button>
        </>
      }
    >
      <Form form={form} onSubmit={submit} id="new-report-form">
        <div className="grid grid-cols-2 gap-3">
          <SelectField
            name="type"
            label="Report"
            options={REPORT_TYPES.map((t) => ({ value: t, label: REPORT_TYPE_LABELS[t] }))}
          />
          <SelectField
            name="format"
            label="Format"
            options={REPORT_FORMATS.map((f) => ({ value: f, label: REPORT_FORMAT_LABELS[f] }))}
          />
          <TextField name="from" label="From" type="date" required />
          <TextField name="to" label="To" type="date" required />
          <SelectField name="lineId" label="Line" options={lineOptions} placeholder="All lines" />
        </div>
        {state.error && (
          <p role="alert" className="border-l-2 border-bottleneck pl-2 text-sm">
            {errorMessage(state.error)}
          </p>
        )}
      </Form>
    </Modal>
  );
}

/** /reports: generated PDF and Excel reports and the weekly email (module 18). */
export default function Reports() {
  const user = useCurrentUser();
  const { toast } = useToast();
  const current = useCurrentLine({ allowAll: true });
  const lineName = useLineNames();
  const reports = useListReportsQuery(current.lineId ? { lineId: current.lineId } : undefined);
  const [download, downloadState] = useDownloadReportMutation();
  const [sendWeekly, weeklyState] = useSendWeeklyReportsMutation();
  const [creating, setCreating] = useState(false);
  const canSend = canAccess(user?.role, PERMISSIONS.MANAGE_ORDERS);

  async function save(report) {
    const r = await download(report);
    if (r.error) {
      toast({
        title: 'Could not download the report',
        description: errorMessage(r.error),
        tone: 'alert',
      });
    }
  }

  async function weekly() {
    const r = await sendWeekly();
    if (r.error) {
      toast({
        title: 'Could not send the weekly report',
        description: errorMessage(r.error),
        tone: 'alert',
      });
      return;
    }
    const [sent] = r.data.sent;
    toast(
      sent
        ? {
            title: `Weekly report sent to ${sent.emailedTo.length} plant manager${sent.emailedTo.length === 1 ? '' : 's'}`,
            description: `${sent.period.from} to ${sent.period.to}, PDF and Excel`,
            tone: 'good',
          }
        : { title: 'Nothing to send', description: 'No shifts were logged last week.' },
    );
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center gap-3">
        <PageTitle pageId="reports">Reports</PageTitle>
        <LinePicker
          lines={current.lines}
          value={current.lineId}
          onChange={current.setLine}
          allowAll
        />
        <div className="ml-auto flex items-center gap-2">
          <InfoTip label="weekly reports">
            Every Monday at 08:00 the OEE report of the week before goes to each plant manager by
            email, as PDF and Excel. Reports made here or by the weekly email are kept below.
          </InfoTip>
          {canSend && (
            <Button variant="secondary" onClick={weekly} loading={weeklyState.isLoading}>
              <Mail className="h-4 w-4" aria-hidden="true" /> Email weekly report now
            </Button>
          )}
          <Button onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> New report
          </Button>
        </div>
      </header>
      <Panel padded={false}>
        <DataTable
          caption="Reports"
          loading={reports.isLoading}
          error={reports.error ? errorMessage(reports.error) : null}
          onRetry={reports.refetch}
          rows={reports.data?.data}
          emptyTitle="No reports yet"
          emptyDescription="Create one, or export from OEE Analytics."
          emptyAction={
            <Button onClick={() => setCreating(true)}>
              <FileText className="h-4 w-4" aria-hidden="true" /> New report
            </Button>
          }
          columns={[
            { key: 'title', header: 'Report', sortable: true },
            {
              key: 'line',
              header: 'Line',
              nowrap: true,
              render: (r) => r.lineName ?? (lineName(r.lineId) || 'All lines'),
            },
            {
              key: 'format',
              header: 'Format',
              render: (r) => <Badge>{REPORT_FORMAT_LABELS[r.format]}</Badge>,
            },
            {
              key: 'source',
              header: 'Made by',
              render: (r) =>
                r.source === 'schedule' ? (
                  <span>
                    Weekly email
                    {r.emailedTo.length > 0 && (
                      <span className="text-muted"> · sent to {r.emailedTo.length}</span>
                    )}
                  </span>
                ) : (
                  (r.createdBy?.name ?? '–')
                ),
            },
            {
              key: 'createdAt',
              header: 'Created',
              mono: true,
              nowrap: true,
              sortable: true,
              render: (r) => formatDateTime(r.createdAt),
            },
            {
              key: 'size',
              header: 'Size',
              align: 'right',
              mono: true,
              render: (r) => size(r.size),
            },
            {
              key: 'download',
              header: <span className="sr-only">Download</span>,
              render: (r) => (
                <IconButton
                  label={`Download ${r.fileName}`}
                  size="sm"
                  onClick={() => save(r)}
                  disabled={downloadState.isLoading && downloadState.originalArgs?.id === r.id}
                >
                  <Download className="h-4 w-4" />
                </IconButton>
              ),
            },
          ]}
        />
      </Panel>
      {creating && (
        <NewReportDialog
          lines={current.lines}
          defaultLineId={current.lineId}
          onClose={() => setCreating(false)}
          onCreated={(report) => {
            setCreating(false);
            toast({ title: 'Report ready', description: report.title, tone: 'good' });
            save(report);
          }}
        />
      )}
    </div>
  );
}
