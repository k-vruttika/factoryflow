import { useEffect, useState } from 'react';
import { Command } from 'cmdk';
import { Code2, CornerDownLeft, MonitorSmartphone, Moon, Search, Sun } from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { pagesFor } from '../app/pages.js';
import { useCurrentUser } from '../auth/hooks.js';
import { useChooseTheme } from '../lib/useChooseTheme.js';
import { paletteToggled, selectPaletteOpen, selectTheme } from '../store/uiSlice.js';
import { useSearchRecordsQuery } from '../store/api.js';

const groupClass =
  '[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted';

const itemClass =
  'flex cursor-pointer items-center gap-3 rounded px-3 py-2 text-sm data-[selected=true]:bg-surface2';

/** Ctrl+K (Cmd+K on Mac) palette: jump to any page or record (GET /search), or switch theme. */
export default function CommandPalette() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const open = useSelector(selectPaletteOpen);
  const theme = useSelector(selectTheme);
  const user = useCurrentUser();
  const chooseTheme = useChooseTheme();
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQuery(input.trim()), 250);
    return () => clearTimeout(t);
  }, [input]);
  useEffect(() => {
    if (!open) setInput('');
  }, [open]);
  const records = useSearchRecordsQuery(query, { skip: !open || query.length < 2 });
  const found = query.length >= 2 ? (records.data?.data ?? []) : [];
  const recordValue = (r) => `${input} ${r.label} ${r.detail} ${r.id}`;
  // The highlighted item: the top record as soon as records arrive, so Enter opens it.
  const [selected, setSelected] = useState('');
  const topRecord = found[0] ? recordValue(found[0]) : '';
  useEffect(() => {
    if (topRecord) setSelected(topRecord);
  }, [topRecord]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        dispatch(paletteToggled());
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dispatch]);

  const run = (action) => () => {
    dispatch(paletteToggled(false));
    action();
  };
  const nextTheme = theme === 'dark' ? 'light' : 'dark';
  const ThemeIcon = theme === 'dark' ? Sun : Moon;

  return (
    <Command.Dialog
      open={open}
      onOpenChange={(value) => dispatch(paletteToggled(value))}
      label="Command palette"
      value={selected}
      onValueChange={setSelected}
      overlayClassName="fixed inset-0 z-40 bg-bg/70 backdrop-blur-[2px] animate-fade-in"
      contentClassName="fixed left-1/2 top-[12vh] z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 animate-fade-in overflow-hidden rounded-md border bg-surface text-text"
    >
      <Command.Input
        value={input}
        onValueChange={setInput}
        placeholder="Jump to a page, machine, batch or order…"
        className="w-full border-b bg-transparent px-4 py-3 text-sm placeholder:text-muted focus:outline-none"
      />
      <Command.List className="max-h-80 overflow-y-auto p-2">
        <Command.Empty className="px-3 py-6 text-center text-sm text-muted">
          No matches.
        </Command.Empty>
        {found.length > 0 && (
          <Command.Group heading="Records" className={groupClass}>
            {found.map((r) => (
              <Command.Item
                key={`${r.type}-${r.id}`}
                // The typed text is part of the value, so cmdk keeps every server match.
                value={recordValue(r)}
                onSelect={run(() => navigate(r.path))}
                className={itemClass}
              >
                <Search className="h-4 w-4 text-muted" aria-hidden="true" />
                <span className="flex-1">
                  <span className="font-mono">{r.label}</span>
                  <span className="ml-2 text-2xs text-muted">{r.detail}</span>
                </span>
                <CornerDownLeft className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
              </Command.Item>
            ))}
          </Command.Group>
        )}
        <Command.Group heading="Pages" className={groupClass}>
          {pagesFor(user?.role).map(({ id, path, title, icon: Icon, concept }) => (
            <Command.Item
              key={id}
              value={`${title} ${concept}`}
              onSelect={run(() => navigate(path))}
              className={itemClass}
            >
              <Icon className="h-4 w-4 text-muted" aria-hidden="true" />
              <span className="flex-1">{title}</span>
              <CornerDownLeft className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
            </Command.Item>
          ))}
        </Command.Group>
        <Command.Group heading="Commands" className={groupClass}>
          <Command.Item
            value={`Switch to ${nextTheme} theme`}
            onSelect={run(() => chooseTheme(nextTheme))}
            className={itemClass}
          >
            <ThemeIcon className="h-4 w-4 text-muted" aria-hidden="true" />
            <span>Switch to {nextTheme} theme</span>
          </Command.Item>
          <Command.Item
            value="My sessions devices sign out"
            onSelect={run(() => navigate('/account/sessions'))}
            className={itemClass}
          >
            <MonitorSmartphone className="h-4 w-4 text-muted" aria-hidden="true" />
            <span>My sessions</span>
          </Command.Item>
          <Command.Item
            value="Design system dev ui components"
            onSelect={run(() => navigate('/dev/ui'))}
            className={itemClass}
          >
            <Code2 className="h-4 w-4 text-muted" aria-hidden="true" />
            <span>Design system</span>
          </Command.Item>
        </Command.Group>
      </Command.List>
    </Command.Dialog>
  );
}
