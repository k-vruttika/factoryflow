import { expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DataTable } from './DataTable.jsx';

const columns = [
  { key: 'name', header: 'Machine', sortable: true },
  { key: 'queue', header: 'Queue', sortable: true, align: 'right' },
  { key: 'note', header: 'Note' },
];
const rows = [
  { id: 'a', name: 'Press', queue: 12, note: 'x' },
  { id: 'b', name: 'Cutter', queue: 3, note: 'y' },
  { id: 'c', name: 'Welder', queue: 5, note: 'z' },
];

const bodyNames = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0].textContent);

test('renders a header and one row per item', () => {
  render(<DataTable columns={columns} rows={rows} />);
  expect(screen.getAllByRole('columnheader')).toHaveLength(3);
  expect(bodyNames()).toEqual(['Press', 'Cutter', 'Welder']);
});

test('clicking a sortable header cycles ascending, descending, off', async () => {
  render(<DataTable columns={columns} rows={rows} />);
  const header = screen.getByRole('columnheader', { name: /machine/i });
  const button = within(header).getByRole('button');

  await userEvent.click(button);
  expect(header).toHaveAttribute('aria-sort', 'ascending');
  expect(bodyNames()).toEqual(['Cutter', 'Press', 'Welder']);

  await userEvent.click(button);
  expect(header).toHaveAttribute('aria-sort', 'descending');
  expect(bodyNames()).toEqual(['Welder', 'Press', 'Cutter']);

  await userEvent.click(button);
  expect(header).toHaveAttribute('aria-sort', 'none');
  expect(bodyNames()).toEqual(['Press', 'Cutter', 'Welder']);
});

test('numbers sort numerically, not as text', async () => {
  render(<DataTable columns={columns} rows={rows} />);
  await userEvent.click(screen.getByRole('button', { name: /queue/i }));
  expect(bodyNames()).toEqual(['Cutter', 'Welder', 'Press']); // 3, 5, 12
});

test('non-sortable columns have no sort button', () => {
  render(<DataTable columns={columns} rows={rows} />);
  const header = screen.getByRole('columnheader', { name: 'Note' });
  expect(within(header).queryByRole('button')).toBeNull();
  expect(header).not.toHaveAttribute('aria-sort');
});

test('honours initialSort and does not mutate the rows prop', () => {
  const input = [...rows];
  render(<DataTable columns={columns} rows={input} initialSort={{ key: 'name', dir: 'desc' }} />);
  expect(bodyNames()).toEqual(['Welder', 'Press', 'Cutter']);
  expect(input.map((r) => r.id)).toEqual(['a', 'b', 'c']);
});

test('loading shows skeleton rows and hides data', () => {
  render(<DataTable columns={columns} rows={rows} loading skeletonRows={4} />);
  expect(screen.getAllByTestId('skeleton-row')).toHaveLength(4);
  expect(screen.queryByText('Press')).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('Loading');
});

test('empty rows show the empty state with the given copy', () => {
  render(
    <DataTable
      columns={columns}
      rows={[]}
      emptyTitle="No machines yet"
      emptyDescription="Add one in the Line Designer."
    />,
  );
  expect(screen.getByText('No machines yet')).toBeInTheDocument();
  expect(screen.getByText('Add one in the Line Designer.')).toBeInTheDocument();
});

test('error shows an alert and the retry button calls onRetry', async () => {
  const onRetry = vi.fn();
  render(<DataTable columns={columns} rows={[]} error="Request timed out" onRetry={onRetry} />);
  expect(screen.getByRole('alert')).toHaveTextContent('Request timed out');
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(onRetry).toHaveBeenCalledTimes(1);
});

test('custom render functions are used for cells', () => {
  render(
    <DataTable
      columns={[{ key: 'name', header: 'Machine', render: (row) => <b>{row.name}!</b> }]}
      rows={rows}
    />,
  );
  expect(screen.getByText('Press!')).toBeInTheDocument();
});
