import { Moon, Sun } from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { IconButton, Tooltip } from '../components/ui';
import { selectTheme, themeChosen } from '../store/uiSlice.js';

export default function ThemeToggle() {
  const dispatch = useDispatch();
  const theme = useSelector(selectTheme);
  const next = theme === 'dark' ? 'light' : 'dark';
  const Icon = theme === 'dark' ? Sun : Moon;
  const label = `Switch to ${next} theme`;

  return (
    <Tooltip content={label}>
      <IconButton label={label} onClick={() => dispatch(themeChosen(next))}>
        <Icon className="h-5 w-5" aria-hidden="true" />
      </IconButton>
    </Tooltip>
  );
}
