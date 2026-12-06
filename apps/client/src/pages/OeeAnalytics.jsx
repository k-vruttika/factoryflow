import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  ChevronDown,
  ClipboardList,
  Download,
  FileSpreadsheet,
  FileText,
  Gauge,
  Pencil,
} from 'lucide-react';
import { PERMISSIONS, REJECT_REASON_LABELS, localDay, periodEnding } from '@factoryflow/shared';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  IconButton,
  Panel,
  Skeleton,
  useToast,
  InfoTip,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../components/ui';
import { canAccess } from '../auth/access.js';
import { useCurrentUser } from '../auth/hooks.js';
import { buttonSizes, buttonVariants } from '../components/ui/Button.jsx';
import { cn } from '../lib/cn.js';
import { errorMessage, useListPlantsQuery } from '../store/api.js';
import {
  useCreateReportMutation,
  useDownloadReportMutation,
  useGetOeeQuery,
  useListProductionLogsQuery,
} from '../store/analyticsApi.js';
import { useListLinesInfiniteQuery } from '../store/factoryApi.js';
import {
  DowntimeBars,
  OeeDistribution,
  OeeRings,
  OeeTrend,
  RejectPareto,
  int,
  pct,
} from '../features/analytics/charts.jsx';
import { ShiftLogDialog } from '../features/analytics/ShiftLogDialog.jsx';
import { inputClass } from '../features/line-designer/parts.jsx';
import { useSetSearchParam } from '../lib/searchParams.js';
import { PageTitle } from '../layout/PageTitle.jsx';

const PERIODS = [7, 30, 90];
/** Shifts shown in the shift log before "Show all". */
export const SHIFT_LOG_PREVIEW = 10;
const P = PERMISSIONS;
export const LOG_PRODUCTION = [P.MANAGE_ORDERS, P.RUN_SIMULATIONS];

const ratio = (key, header) => ({
  key,
  header,
  align: 'right',
  mono: true,
  sortable: true,
  render: (r) => pct(r[key]),
});

/** A chart panel with its title and a one-line explanation. */
function ChartPanel({ title, note, info, className, children }) {
  return (
    <Panel className={cn('space-y-3', className)}>
      <header>
        <div className="flex items-center gap-1">
          <h2 className="text-base font-medium">{title}</h2>
          {info && <InfoTip label={title}>{info}</InfoTip>}
        </div>
        {note && <p className="text-2xs text-muted">{note}</p>}
      </header>
      {children}
    </Panel>
  );
}

const VIEWS = ['losses', 'shifts', 'log'];

const menuItem =
  'flex cursor-pointer select-none items-center gap-2 rounded px-2 py-2 text-sm outline-none data-[highlighted]:bg-surface2 data-[disabled]:opacity-50';

/** One "Export" button: the period's OEE report as PDF or Excel (also kept under Reports). */
function ExportMenu({ onExport, disabled, busy }) {
  return (
    <Menu.Root>
      <Menu.Trigger
        disabled={disabled || busy}
        aria-busy={busy || undefined}
        className={cn(
          'inline-flex items-center justify-center whitespace-nowrap rounded border font-medium transition-colors',
          'disabled:cursor-not-allowed disabled:opacity-50',
          buttonVariants.secondary,
          buttonSizes.sm,
        )}
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        {busy ? 'Exporting…' : 'Export'}
        <ChevronDown className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end"
          sideOffset={6}
          className="z-50 w-44 animate-fade-in rounded-md border bg-surface p-1 text-text"
        >
          <Menu.Item className={menuItem} onSelect={() => onExport('pdf')}>
            <FileText className="h-4 w-4 text-muted" aria-hidden="true" /> PDF
          </Menu.Item>
          <Menu.Item className={menuItem} onSelect={() => onExport('xlsx')}>
            <FileSpreadsheet className="h-4 w-4 text-muted" aria-hidden="true" /> Excel
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** /oee-analytics: OEE = availability × performance × quality from shift logs (module 12). */
export default function OeeAnalytics() {
  const user = useCurrentUser();
  const { toast } = useToast();
  const [params] = useSearchParams();
  const days = PERIODS.includes(Number(params.get('days'))) ? Number(params.get('days')) : 30;
  const lineId = params.get('line') ?? '';
  // Details under the headline row, one tab at a time: losses (default), shifts, shift log.
  const view = VIEWS.includes(params.get('view')) ? params.get('view') : 'losses';
  const period = useMemo(() => periodEnding(localDay(new Date()), days), [days]);
  const query = { ...period, lineId: lineId || undefined };

  const lines = useListLinesInfiniteQuery({ limit: 50 });
  const lineList = lines.data?.pages.flatMap((p) => p.data) ?? [];
  const plants = useListPlantsQuery();
  const plant = plants.data?.data.find((p) => p.id === user?.plantId) ?? plants.data?.data[0];
  const oee = useGetOeeQuery(query);
  const logs = useListProductionLogsQuery({ ...query, limit: 200 });
  const [logging, setLogging] = useState(false);
  // The shift log shows the latest few shifts; "Show all" lists the whole period.
  // Reset when the period or line changes.
  const logKey = `${days}|${lineId}`;
  const [allLogsFor, setAllLogsFor] = useState(null);
  const showAllLogs = allLogsFor === logKey;
  const logRows = logs.data?.data;
  const shownLogs = showAllLogs ? logRows : logRows?.slice(0, SHIFT_LOG_PREVIEW);
  const hiddenLogs = (logRows?.length ?? 0) - (shownLogs?.length ?? 0);
  const [createReport, reportState] = useCreateReportMutation();
  const [download] = useDownloadReportMutation();
  const canLog = canAccess(user?.role, LOG_PRODUCTION);

  const set = useSetSearchParam();

  async function exportAs(format) {
    const r = await createReport({ type: 'oee', format, ...period, lineId: lineId || null });
    if (r.error) {
      toast({
        title: 'Could not create the report',
        description: errorMessage(r.error),
        tone: 'alert',
      });
      return;
    }
    const d = await download(r.data);
    toast(
      d.error
        ? {
            title: 'Could not download the report',
            description: errorMessage(d.error),
            tone: 'alert',
          }
        : {
            title: `${r.data.fileName} downloaded`,
            description: 'It is also kept under Reports.',
            tone: 'good',
          },
    );
  }

  const data = oee.data;
  const empty = data && data.totals.shifts === 0;

  const shiftLog = (
    <ChartPanel
      title="Shift log"
      note={
        showAllLogs
          ? 'Every logged shift in the period, newest first.'
          : `The latest ${SHIFT_LOG_PREVIEW} logged shifts in the period, newest first.`
      }
    >
      <DataTable
        caption="Shift logs"
        loading={logs.isLoading}
        error={logs.error ? errorMessage(logs.error) : null}
        onRetry={logs.refetch}
        rows={shownLogs}
        emptyTitle="No shifts logged"
        columns={[
          { key: 'day', header: 'Day', mono: true, nowrap: true, sortable: true },
          { key: 'shift', header: 'Shift', mono: true, sortable: true },
          { key: 'lineName', header: 'Line', sortable: true },
          { key: 'productName', header: 'Product', render: (r) => r.productName ?? '–' },
          {
            key: 'totalCount',
            header: 'Made',
            align: 'right',
            mono: true,
            sortable: true,
            render: (r) => int(r.totalCount),
          },
          {
            key: 'downtimeMin',
            header: 'Down',
            align: 'right',
            mono: true,
            sortable: true,
            render: (r) => `${r.downtimeMin} min`,
          },
          ratio('availability', 'A'),
          ratio('performance', 'P'),
          ratio('quality', 'Q'),
          ratio('oee', 'OEE'),
          ...(canLog
            ? [
                {
                  key: 'edit',
                  header: <span className="sr-only">Correct</span>,
                  render: (r) => (
                    <IconButton
                      label={`Correct ${r.lineName} shift ${r.shift} of ${r.day}`}
                      size="sm"
                      onClick={() => setLogging({ lineId: r.lineId, day: r.day, shift: r.shift })}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </IconButton>
                  ),
                },
              ]
            : []),
        ]}
      />
      {(hiddenLogs > 0 || showAllLogs) && (
        <div className="flex justify-center">
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showAllLogs}
            onClick={() => setAllLogsFor(showAllLogs ? null : logKey)}
          >
            {showAllLogs
              ? `Show latest ${SHIFT_LOG_PREVIEW}`
              : `Show all ${int(logRows.length)} shifts`}
          </Button>
        </div>
      )}
    </ChartPanel>
  );

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center gap-3">
        <PageTitle
          pageId="oee-analytics"
          note={
            <span className="ml-2 font-mono text-2xs">
              {period.from} to {period.to}
            </span>
          }
        >
          OEE Analytics
        </PageTitle>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted">Line</span>
            <select
              className={cn(inputClass, 'w-40')}
              value={lineId}
              onChange={(e) => set('line', e.target.value)}
            >
              <option value="">All lines</option>
              {lineList.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <div role="group" aria-label="Period" className="flex rounded border p-0.5">
            {PERIODS.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={d === days}
                onClick={() => set('days', d === 30 ? '' : String(d))}
                className={cn(
                  'rounded-sm px-2.5 py-1 text-sm text-muted hover:text-text',
                  d === days && 'bg-surface2 text-text',
                )}
              >
                {d} days
              </button>
            ))}
          </div>
          <ExportMenu onExport={exportAs} disabled={!data || empty} busy={reportState.isLoading} />
          {canLog && (
            <Button
              size="sm"
              onClick={() => setLogging(true)}
              disabled={!lineList.length || !plant}
            >
              <ClipboardList className="h-4 w-4" aria-hidden="true" /> Log shift output
            </Button>
          )}
        </div>
      </header>

      {oee.isLoading ? (
        <>
          <div className="grid grid-cols-3 gap-4">
            <Skeleton label="Loading OEE" className="h-64" />
            <Skeleton label="Loading the trend" className="col-span-2 h-64" />
          </div>
          {shiftLog}
        </>
      ) : oee.error ? (
        <>
          <Panel>
            <ErrorState
              title="Could not load OEE"
              message={errorMessage(oee.error)}
              onRetry={oee.refetch}
            />
          </Panel>
          {shiftLog}
        </>
      ) : empty ? (
        <Panel>
          <EmptyState
            icon={Gauge}
            title="No shifts logged in this period"
            description="OEE is worked out from shift logs: what each line made, how long it stood still and how many units were good."
            action={
              canLog && (
                <Button onClick={() => setLogging(true)} disabled={!lineList.length || !plant}>
                  Log shift output
                </Button>
              )
            }
          />
        </Panel>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-4">
            <ChartPanel
              className="flex flex-col [&>div]:flex [&>div]:flex-1 [&>div]:flex-col"
              title="Overall equipment effectiveness"
              note={`${data.totals.shifts} shifts · ${int(data.totals.totalCount)} units made · ${int(data.totals.downtimeMin)} min down`}
            >
              <div className="flex flex-1 items-center">
                <OeeRings totals={data.totals} target={data.target} previous={data.previous} />
              </div>
            </ChartPanel>
            <ChartPanel
              className="col-span-2"
              title="OEE trend"
              info="Each day's OEE, and the rolling 7-day OEE that smooths it."
            >
              <OeeTrend days={data.byDay} target={data.target} />
            </ChartPanel>
          </div>

          <Tabs value={view} onValueChange={(v) => set('view', v === 'losses' ? '' : v)}>
            <TabsList aria-label="OEE details">
              <TabsTrigger value="losses">Losses</TabsTrigger>
              <TabsTrigger value="shifts">Shifts</TabsTrigger>
              <TabsTrigger value="log">Shift log</TabsTrigger>
            </TabsList>
            <TabsContent value="losses">
              <div className="grid grid-cols-2 gap-4">
                <ChartPanel
                  title="Downtime by reason"
                  info="Minutes the line stood still, which lowers availability."
                >
                  {data.downtime.length ? (
                    <DowntimeBars rows={data.downtime} />
                  ) : (
                    <p className="text-sm text-muted">No downtime in this period.</p>
                  )}
                </ChartPanel>
                <ChartPanel
                  title="Reject Pareto"
                  info="Rejects by failed QC check, largest first. Fix the first few to fix most rejects."
                >
                  {data.rejects.length ? (
                    <>
                      <RejectPareto rows={data.rejects} />
                      {/* The same numbers as the chart: one click away instead of always on screen. */}
                      <details>
                        <summary className="cursor-pointer text-sm text-muted hover:text-text">
                          Show as table
                        </summary>
                        <DataTable
                          caption="Rejects by failed check"
                          rows={data.rejects.map((r) => ({
                            ...r,
                            label: REJECT_REASON_LABELS[r.reason] ?? r.reason,
                          }))}
                          getRowId={(r) => r.reason}
                          columns={[
                            { key: 'label', header: 'Check' },
                            {
                              key: 'count',
                              header: 'Rejects',
                              align: 'right',
                              mono: true,
                              render: (r) => int(r.count),
                            },
                            {
                              key: 'share',
                              header: 'Share',
                              align: 'right',
                              mono: true,
                              render: (r) => pct(r.share),
                            },
                            {
                              key: 'cumulativeShare',
                              header: 'Running share',
                              align: 'right',
                              mono: true,
                              render: (r) => pct(r.cumulativeShare),
                            },
                          ]}
                        />
                      </details>
                    </>
                  ) : (
                    <p className="text-sm text-muted">No rejects in this period.</p>
                  )}
                </ChartPanel>
              </div>
            </TabsContent>
            <TabsContent value="shifts">
              <div className="grid grid-cols-3 gap-4">
                <ChartPanel title="By shift">
                  <DataTable
                    caption="OEE by shift"
                    rows={data.byShift}
                    getRowId={(r) => r.shift}
                    columns={[
                      { key: 'shift', header: 'Shift', mono: true },
                      ratio('availability', 'A'),
                      ratio('performance', 'P'),
                      ratio('quality', 'Q'),
                      ratio('oee', 'OEE'),
                    ]}
                  />
                  {data.byLine.length > 1 && (
                    <DataTable
                      caption="OEE by line"
                      rows={data.byLine}
                      getRowId={(r) => r.lineId}
                      columns={[{ key: 'name', header: 'Line' }, ratio('oee', 'OEE')]}
                    />
                  )}
                </ChartPanel>
                <ChartPanel
                  title="Shifts by OEE"
                  info={`How many shifts fell in each OEE band; ${pct(data.target, 0)} and up is on target.`}
                >
                  <OeeDistribution buckets={data.distribution} target={data.target} />
                </ChartPanel>
                <ChartPanel title="Lowest OEE shifts">
                  <DataTable
                    caption="The five lowest OEE shifts"
                    rows={data.worst}
                    columns={[
                      { key: 'day', header: 'Day', mono: true, nowrap: true },
                      { key: 'shift', header: 'Shift', mono: true },
                      {
                        key: 'downtimeMin',
                        header: 'Down',
                        align: 'right',
                        mono: true,
                        render: (r) => `${int(r.downtimeMin)} min`,
                      },
                      {
                        key: 'oee',
                        header: 'OEE',
                        align: 'right',
                        mono: true,
                        render: (r) => pct(r.oee),
                      },
                    ]}
                  />
                </ChartPanel>
              </div>
            </TabsContent>
            <TabsContent value="log">{shiftLog}</TabsContent>
          </Tabs>
        </>
      )}

      {logging && plant && (
        <ShiftLogDialog
          open
          onClose={() => setLogging(false)}
          lines={lineList}
          plant={plant}
          defaultLineId={logging.lineId ?? lineId}
          defaultDay={logging.day}
          defaultShift={logging.shift}
        />
      )}
    </div>
  );
}
