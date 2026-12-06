import { expect, test } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Panel } from './Panel.jsx';
import { TooltipProvider } from './Tooltip.jsx';

test('a panel explanation sits behind an ⓘ button, described for screen readers', async () => {
  render(
    <TooltipProvider>
      <Panel title="Downtime" subtitle="72 shifts" info="Minutes the line stood still.">
        body
      </Panel>
    </TooltipProvider>,
  );
  // Data stays visible as the subtitle.
  expect(screen.getByText('72 shifts')).toBeInTheDocument();
  const button = screen.getByRole('button', { name: 'About Downtime' });
  expect(button).toHaveAccessibleDescription('Minutes the line stood still.');
  await userEvent.hover(button);
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Minutes the line stood still.');
});

test('a panel without info has no ⓘ button', () => {
  render(
    <TooltipProvider>
      <Panel title="Downtime">body</Panel>
    </TooltipProvider>,
  );
  expect(screen.queryByRole('button', { name: /About/ })).not.toBeInTheDocument();
});
