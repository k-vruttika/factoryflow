import { Moon, Sun } from 'lucide-react';
import { useSelector } from 'react-redux';
import { IconButton, Tooltip } from '../components/ui';
import { selectTheme } from '../store/uiSlice.js';
import { useChooseTheme } from '../lib/useChooseTheme.js';

export default function ThemeToggle() {
  const chooseTheme = useChooseTheme();
  const theme = useSelector(selectTheme);
  const next = theme === 'dark' ? 'light' : 'dark';
  const Icon = theme === 'dark' ? Sun : Moon;
  const label = `Switch to ${next} theme`;

  return (
    <Tooltip content={label}>
      <IconButton label={label} onClick={() => chooseTheme(next)}>
        <Icon className="h-5 w-5" aria-hidden="true" />
      </IconButton>
    </Tooltip>
  );
}
