import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Bell, Plus, Settings } from 'lucide-react';
import {
  Badge,
  Button,
  DataTable,
  Drawer,
  EmptyState,
  ErrorState,
  Form,
  IconButton,
  KpiTile,
  Modal,
  Panel,
  SelectField,
  Skeleton,
  StatusChip,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TextField,
  TextareaField,
  Tooltip,
  useToast,
} from '../components/ui';

const machines = [
  { id: 'M-101', name: 'Cutter', status: 'process', oee: 86.4, queue: 3 },
  { id: 'M-102', name: 'Press', status: 'breakdown', oee: 41.2, queue: 12 },
  { id: 'M-103', name: 'Welder', status: 'rework', oee: 72.9, queue: 5 },
  { id: 'M-104', name: 'Painter', status: 'changeover', oee: 64.0, queue: 2 },
];

const columns = [
  { key: 'id', header: 'ID', sortable: true, mono: true },
  { key: 'name', header: 'Machine', sortable: true },
  {
    key: 'status',
    header: 'State',
    sortable: true,
    render: (row) => <StatusChip status={row.status} />,
  },
  { key: 'oee', header: 'OEE %', sortable: true, align: 'right' },
  { key: 'queue', header: 'Queue', sortable: true, align: 'right' },
];

const tokenNames = [
  'bg',
  'surface',
  'surface2',
  'border',
  'text',
  'muted',
  'bottleneck',
  'good',
  'cause-process',
  'cause-rework',
  'cause-changeover',
  'cause-breakdown',
];
// Static class map so Tailwind can see every class name.
const swatch = {
  bg: 'bg-bg',
  surface: 'bg-surface',
  surface2: 'bg-surface2',
  border: 'bg-border',
  text: 'bg-text',
  muted: 'bg-muted',
  bottleneck: 'bg-bottleneck',
  good: 'bg-good',
  'cause-process': 'bg-cause-process',
  'cause-rework': 'bg-cause-rework',
  'cause-changeover': 'bg-cause-changeover',
  'cause-breakdown': 'bg-cause-breakdown',
};

const demoSchema = z.object({
  name: z.string().min(2, 'Enter at least 2 characters'),
  type: z.string().min(1, 'Pick a machine type'),
  notes: z.string().optional(),
});

function Section({ title, children }) {
  return (
    <section className="space-y-3">
      <h3 className="text-2xs font-medium uppercase tracking-wider text-muted">{title}</h3>
      {children}
    </section>
  );
}

function DemoForm() {
  const { toast } = useToast();
  const form = useForm({
    resolver: zodResolver(demoSchema),
    defaultValues: { name: '', type: '', notes: '' },
  });
  return (
    <Form
      form={form}
      onSubmit={(values) => toast({ title: 'Saved', description: values.name, tone: 'good' })}
    >
      <TextField name="name" label="Machine name" hint="Shown on the twin" required />
      <SelectField
        name="type"
        label="Type"
        placeholder="Select…"
        options={[
          { value: 'cutter', label: 'Cutter' },
          { value: 'press', label: 'Press' },
        ]}
        required
      />
      <TextareaField name="notes" label="Notes" />
      <Button type="submit">Save machine</Button>
    </Form>
  );
}

/** Every component once. Rendered in both themes side by side on the page. */
function Gallery() {
  const { toast } = useToast();
  const [modalOpen, setModalOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <div className="space-y-8">
      <Section title="Colour tokens">
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {tokenNames.map((name) => (
            <li key={name} className="space-y-1">
              <span className={`block h-8 rounded border ${swatch[name]}`} />
              <span className="block font-mono text-2xs text-muted">{name}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap items-center gap-2">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button disabled>Disabled</Button>
          <Button loading>Saving</Button>
          <Button size="sm">Small</Button>
          <Button size="lg">Large</Button>
        </div>
        <div className="flex gap-2">
          <Tooltip content="Add machine">
            <IconButton label="Add machine" variant="secondary">
              <Plus className="h-5 w-5" aria-hidden="true" />
            </IconButton>
          </Tooltip>
          <IconButton label="Settings">
            <Settings className="h-5 w-5" aria-hidden="true" />
          </IconButton>
          <IconButton label="Alerts" size="sm">
            <Bell className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        </div>
      </Section>

      <Section title="Status chips and badges">
        <div className="flex flex-wrap gap-2">
          {['live', 'ok', 'idle', 'bottleneck', 'process', 'rework', 'changeover', 'breakdown'].map(
            (status) => (
              <StatusChip key={status} status={status} />
            ),
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge>Neutral</Badge>
          <Badge tone="good">Within target</Badge>
          <Badge tone="bottleneck">Alert</Badge>
          <Badge tone="process">Process</Badge>
          <Badge tone="rework">Rework</Badge>
          <Badge tone="changeover">Changeover</Badge>
          <Badge tone="breakdown">Breakdown</Badge>
          <Badge mono>RUN-0042</Badge>
        </div>
      </Section>

      <Section title="KPI tiles">
        <div className="grid grid-cols-2 gap-3">
          <KpiTile
            label="Throughput"
            value="128"
            unit="units/h"
            trend="+4.2% vs last shift"
            trendTone="good"
          />
          <KpiTile label="Bottleneck" value="Press" trend="Breakdown, 12 min" bottleneck />
          <KpiTile label="OEE" value="71.8" unit="%" />
          <KpiTile label="Reject rate" value="" loading />
        </div>
      </Section>

      <Section title="Glow utilities (live elements only)">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-2 text-sm">
            <span className="live-dot" aria-hidden="true" /> Live dot
          </span>
          <div className="glow-bottleneck rounded-md border bg-surface px-4 py-3 text-sm">
            Bottleneck glow
          </div>
          <div
            className="conveyor-stripe h-3 w-40 rounded"
            role="img"
            aria-label="Conveyor stripe"
          />
        </div>
      </Section>

      <Section title="Panel">
        <Panel
          title="Panel title"
          subtitle="Optional subtitle"
          actions={
            <Button size="sm" variant="secondary">
              Action
            </Button>
          }
        >
          Panel body content.
        </Panel>
      </Section>

      <Section title="Data table">
        <Panel padded={false}>
          <DataTable
            caption="Machines"
            columns={columns}
            rows={machines}
            initialSort={{ key: 'oee', dir: 'asc' }}
          />
        </Panel>
        <Tabs defaultValue="loading">
          <TabsList aria-label="Table states">
            <TabsTrigger value="loading">Loading</TabsTrigger>
            <TabsTrigger value="empty">Empty</TabsTrigger>
            <TabsTrigger value="error">Error</TabsTrigger>
          </TabsList>
          <TabsContent value="loading">
            <Panel padded={false}>
              <DataTable columns={columns} rows={[]} loading skeletonRows={3} />
            </Panel>
          </TabsContent>
          <TabsContent value="empty">
            <Panel padded={false}>
              <DataTable
                columns={columns}
                rows={[]}
                emptyTitle="No machines yet"
                emptyDescription="Add a machine in the Line Designer."
              />
            </Panel>
          </TabsContent>
          <TabsContent value="error">
            <Panel padded={false}>
              <DataTable columns={columns} rows={[]} error="Request timed out" onRetry={() => {}} />
            </Panel>
          </TabsContent>
        </Tabs>
      </Section>

      <Section title="Skeleton, empty and error states">
        <div className="space-y-2">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-16 w-full" />
        </div>
        <Panel>
          <EmptyState title="No runs yet" description="Start a simulation to see results here." />
        </Panel>
        <Panel>
          <ErrorState
            message="The server returned an unexpected response."
            details="req 9f2c-41"
            onRetry={() => {}}
          />
        </Panel>
      </Section>

      <Section title="Overlays">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setModalOpen(true)}>
            Open modal
          </Button>
          <Button variant="secondary" onClick={() => setDrawerOpen(true)}>
            Open drawer
          </Button>
          <Button
            variant="secondary"
            onClick={() => toast({ title: 'Run finished', description: 'RUN-0042 completed' })}
          >
            Toast
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              toast({ title: 'Press is down', description: 'Breakdown on M-102', tone: 'alert' })
            }
          >
            Alert toast
          </Button>
        </div>
        <p className="text-2xs text-muted">
          Overlays render at the page root and follow the app theme.
        </p>
        <Modal
          open={modalOpen}
          onOpenChange={setModalOpen}
          title="Delete layout?"
          description="This cannot be undone."
          footer={
            <>
              <Button variant="ghost" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={() => setModalOpen(false)}>
                Delete
              </Button>
            </>
          }
        >
          Modal body content.
        </Modal>
        <Drawer
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          title="Machine M-102"
          description="Inspector"
        >
          Drawer body content.
        </Drawer>
      </Section>

      <Section title="Tabs">
        <Tabs defaultValue="a">
          <TabsList aria-label="Demo tabs">
            <TabsTrigger value="a">Overview</TabsTrigger>
            <TabsTrigger value="b">History</TabsTrigger>
          </TabsList>
          <TabsContent value="a">Overview content.</TabsContent>
          <TabsContent value="b">History content.</TabsContent>
        </Tabs>
      </Section>

      <Section title="Form fields (React Hook Form + Zod)">
        <Panel>
          <DemoForm />
        </Panel>
      </Section>
    </div>
  );
}

export default function DevUi() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Design system</h1>
        <p className="text-sm text-muted">
          Every shared component, shown in both themes at once. Use the top bar toggle to switch the
          whole app.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {['dark', 'light'].map((theme) => (
          <div
            key={theme}
            data-theme={theme}
            className="min-w-0 rounded-md border bg-bg p-4 text-text"
            aria-label={`${theme} theme preview`}
            role="group"
          >
            <p className="mb-4 font-mono text-2xs uppercase tracking-wider text-muted">{theme}</p>
            <Gallery />
          </div>
        ))}
      </div>
    </div>
  );
}
