import { expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button } from './Button.jsx';

test('renders a real button that is type="button" by default and fires onClick', async () => {
  const onClick = vi.fn();
  render(<Button onClick={onClick}>Save</Button>);
  const button = screen.getByRole('button', { name: 'Save' });
  expect(button).toHaveAttribute('type', 'button');
  await userEvent.click(button);
  expect(onClick).toHaveBeenCalledTimes(1);
});

test('disabled buttons do not fire onClick', async () => {
  const onClick = vi.fn();
  render(
    <Button disabled onClick={onClick}>
      Save
    </Button>,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(onClick).not.toHaveBeenCalled();
});

test('loading disables the button and marks it busy', async () => {
  const onClick = vi.fn();
  render(
    <Button loading onClick={onClick}>
      Saving
    </Button>,
  );
  const button = screen.getByRole('button', { name: 'Saving' });
  expect(button).toBeDisabled();
  expect(button).toHaveAttribute('aria-busy', 'true');
  await userEvent.click(button);
  expect(onClick).not.toHaveBeenCalled();
});

test('variant classes are applied and a caller class wins on conflicts', () => {
  render(
    <Button variant="secondary" className="h-12">
      Go
    </Button>,
  );
  const button = screen.getByRole('button', { name: 'Go' });
  expect(button).toHaveClass('bg-surface2', 'h-12');
  expect(button).not.toHaveClass('h-10');
});

test('can be activated from the keyboard', async () => {
  const onClick = vi.fn();
  render(<Button onClick={onClick}>Run</Button>);
  await userEvent.tab();
  expect(screen.getByRole('button', { name: 'Run' })).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  expect(onClick).toHaveBeenCalledTimes(1);
});
