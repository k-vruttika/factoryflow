import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useParams } from 'react-router-dom';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { ArrowLeft, Lock, RefreshCw, Redo2, Undo2, Upload, UserPen } from 'lucide-react';
import { PERMISSIONS, ROLE_LABELS, lineDesignSchema } from '@factoryflow/shared';
import {
  Button,
  ErrorState,
  IconButton,
  Panel,
  Skeleton,
  Tooltip,
  useToast,
} from '../components/ui';
import { useCan, useCurrentUser } from '../auth/hooks.js';
import { formatDateTime } from '../lib/format.js';
import { errorMessage } from '../store/api.js';
import { useGetLineQuery } from '../store/factoryApi.js';
import { CANVAS_ID, Canvas, snapNodeDrags } from '../features/line-designer/Canvas.jsx';
import { ConflictDialog, ImportDialog } from '../features/line-designer/dialogs.jsx';
import {
  canRedo,
  canUndo,
  designerReducer,
  initialDesignerState,
} from '../features/line-designer/designerReducer.js';
import { Inspector } from '../features/line-designer/Inspector.jsx';
import {
  GRID,
  makeBuffer,
  makeMachine,
  newId,
  nextSpot,
  snap,
  toDoc,
} from '../features/line-designer/model.js';
import { Palette, PaletteChip } from '../features/line-designer/Palette.jsx';
import { PresenceAvatars, SaveIndicator } from '../features/line-designer/parts.jsx';
import { useAutosave } from '../features/line-designer/useAutosave.js';
import { useLineRoom } from '../realtime/hooks.js';

/** Arrow keys move a focused node by one grid step while keyboard-dragging (Space to pick up). */
const keyboardCoordinates = (event, { currentCoordinates }) => {
  const step = {
    ArrowRight: [GRID, 0],
    ArrowLeft: [-GRID, 0],
    ArrowDown: [0, GRID],
    ArrowUp: [0, -GRID],
  }[event.code];
  if (!step) return undefined;
  event.preventDefault();
  return { x: currentCoordinates.x + step[0], y: currentCoordinates.y + step[1] };
};

const isTyping = (el) =>
  el &&
  (el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable);

/** Validation messages keyed by path ("machines.0.speed"), and the nodes that have a problem. */
function useIssues(doc) {
  return useMemo(() => {
    const errors = new Map();
    const nodes = new Set();
    if (!doc) return { errors, nodes };
    const result = lineDesignSchema.safeParse(doc);
    if (result.success) return { errors, nodes };
    for (const issue of result.error.issues) {
      const key = issue.path.join('.');
      if (!errors.has(key)) errors.set(key, issue.message);
      const [group, index, sub] = issue.path;
      if (group === 'machines') nodes.add(doc.machines[index]?.id);
      if (group === 'buffers') nodes.add(doc.buffers[index]?.id);
      if (group === 'layout' && index === 'nodes') nodes.add(doc.layout.nodes[sub]?.id);
      if (group === 'layout' && index === 'edges' && sub !== undefined) {
        const e = doc.layout.edges[sub];
        if (e) nodes.add(e.from);
      }
    }
    return { errors, nodes };
  }, [doc]);
}

function DesignerSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading line">
      <Skeleton className="h-8 w-64" />
      <div className="flex gap-4">
        <Skeleton className="h-[32rem] w-44" />
        <Skeleton className="h-[32rem] flex-1" />
        <Skeleton className="h-[32rem] w-80" />
      </div>
    </div>
  );
}

export default function LineDesignerEditor() {
  const { lineId } = useParams();
  const user = useCurrentUser();
  const canEdit = useCan(PERMISSIONS.DESIGN_LINES);
  const { toast } = useToast();
  // Always refetch on open: the cached copy could be older than what another editor saved.
  const query = useGetLineQuery(lineId, { refetchOnMountOrArgChange: true });
  const [state, dispatch] = useReducer(designerReducer, initialDesignerState);
  const [selection, setSelection] = useState(null);
  const [connect, setConnect] = useState(null); // { from } while picking a target
  const [dragItem, setDragItem] = useState(null);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const scrollRef = useRef(null);
  const loadedFor = useRef(null);
  const doc = state.present;
  const editable = canEdit && Boolean(doc);

  const autosave = useAutosave({ lineId, doc, enabled: editable });
  const { reset } = autosave;

  // Presence: co-editors, the advisory layout lock while I have unsaved edits, their saves.
  const editing = editable && ['pending', 'saving', 'invalid', 'error'].includes(autosave.status);
  const room = useLineRoom(lineId, { presence: true, editing, selfId: user?.id });
  const theirSave =
    room.saved && room.saved.version > (autosave.version ?? 0) && autosave.status === 'saved'
      ? room.saved
      : null;

  // First load (and a different line id): take the server copy and clear history.
  useEffect(() => {
    if (query.data && loadedFor.current !== lineId) {
      loadedFor.current = lineId;
      reset(query.data);
      dispatch({ type: 'load', doc: toDoc(query.data) });
      setSelection(null);
    }
  }, [query.data, lineId, reset]);

  // A 409 opens the merge-or-reload dialog.
  useEffect(() => {
    if (autosave.status === 'conflict') setConflictOpen(true);
  }, [autosave.status]);

  const { errors, nodes: nodeIssues } = useIssues(doc);

  // ---- actions ----
  const add = useCallback(
    (item, at) => {
      const spot = at ?? nextSpot(doc);
      const made =
        item.kind === 'machine' ? makeMachine(doc, item.type, spot) : makeBuffer(doc, spot);
      dispatch({ type: 'addNode', ...made });
      setSelection(made.node.id);
    },
    [doc],
  );
  const remove = useCallback((id) => {
    dispatch({ type: 'removeNode', id, bridgeId: newId() });
    setSelection(null);
  }, []);
  const connectNodes = useCallback((from, to) => {
    dispatch({ type: 'connect', id: newId(), from, to });
    setConnect(null);
  }, []);

  // ---- keyboard shortcuts ----
  useEffect(() => {
    if (!editable) return undefined;
    function onKey(e) {
      if (conflictOpen || importOpen || document.querySelector('[role="dialog"]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        dispatch({ type: 'undo' });
      } else if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) {
        e.preventDefault();
        dispatch({ type: 'redo' });
      } else if (e.key === 'Escape' && connect) {
        setConnect(null);
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        selection &&
        !isTyping(document.activeElement)
      ) {
        e.preventDefault();
        remove(selection);
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [editable, connect, selection, remove, conflictOpen, importOpen]);

  // Undo can remove the selected node.
  useEffect(() => {
    if (selection && doc && !doc.layout.nodes.some((n) => n.id === selection)) setSelection(null);
  }, [doc, selection]);

  // ---- drag and drop ----
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: keyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] },
    }),
  );

  function onDragStart({ active }) {
    if (active.data.current?.type === 'palette') setDragItem(active.data.current.item);
  }

  function onDragEnd({ active, delta, over }) {
    setDragItem(null);
    const data = active.data.current;
    if (data?.type === 'node') {
      const node = doc.layout.nodes.find((n) => n.id === data.id);
      if (node)
        dispatch({
          type: 'moveNode',
          id: node.id,
          x: snap(node.x + delta.x),
          y: snap(node.y + delta.y),
        });
      return;
    }
    if (data?.type === 'palette' && over?.id === CANVAS_ID) {
      const rect = active.rect.current.translated;
      const canvas = over.rect;
      if (!rect || !canvas) return add(data.item);
      add(data.item, { x: rect.left - canvas.left, y: rect.top - canvas.top });
    }
  }

  // ---- conflict, import ----
  function onMerge(theirs, merged) {
    reset(theirs, { saveNext: true });
    dispatch({ type: 'load', doc: merged });
    setConflictOpen(false);
    toast({
      title: 'Merged with the latest version',
      description: 'Saving the merged line now.',
      tone: 'good',
    });
  }
  function onReload(theirs) {
    reset(theirs);
    dispatch({ type: 'load', doc: toDoc(theirs) });
    setConflictOpen(false);
    toast({ title: `Reloaded version ${theirs.version}` });
  }
  async function reloadTheirs() {
    room.clearSaved();
    const fresh = await query.refetch();
    if (fresh.data) onReload(fresh.data);
  }
  function onImported(line, report) {
    reset(line);
    dispatch({ type: 'load', doc: toDoc(line) });
    toast({
      title: `Imported ${report.summary.create} new and ${report.summary.update} updated machine(s)`,
      tone: 'good',
    });
  }

  // ---- render ----
  if (query.isLoading || (query.data && !doc)) return <DesignerSkeleton />;
  if (query.error) {
    return (
      <Panel>
        <ErrorState
          title={query.error.status === 404 ? 'Line not found' : 'Could not load the line'}
          message={errorMessage(query.error)}
          onRetry={query.error.status === 404 ? undefined : query.refetch}
        />
        <div className="flex justify-center pb-6">
          <Link to="/line-designer" className="text-sm underline">
            Back to lines
          </Link>
        </div>
      </Panel>
    );
  }

  const busy = autosave.status !== 'saved';
  return (
    <div className="flex h-[calc(100vh-7.5rem)] min-h-[36rem] flex-col gap-3">
      <header className="flex flex-wrap items-center gap-3">
        <Tooltip content="All lines">
          <Link
            to="/line-designer"
            aria-label="Back to all lines"
            className="flex h-9 w-9 items-center justify-center rounded border hover:bg-surface2"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Tooltip>
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold">{doc.name || 'Untitled line'}</h1>
          <p className="text-2xs text-muted">
            <span className="font-mono">v{autosave.version}</span>
            {query.data?.updatedBy && ` · last saved by ${query.data.updatedBy.name}`}
            {autosave.savedAt && (
              <>
                {' '}
                · <span className="font-mono">{formatDateTime(autosave.savedAt)}</span>
              </>
            )}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {editable && (
            <>
              <IconButton
                label="Undo (Ctrl+Z)"
                onClick={() => dispatch({ type: 'undo' })}
                disabled={!canUndo(state)}
              >
                <Undo2 className="h-4 w-4" aria-hidden="true" />
              </IconButton>
              <IconButton
                label="Redo (Ctrl+Y)"
                onClick={() => dispatch({ type: 'redo' })}
                disabled={!canRedo(state)}
              >
                <Redo2 className="h-4 w-4" aria-hidden="true" />
              </IconButton>
              <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
                <Upload className="h-4 w-4" aria-hidden="true" />
                Import CSV
              </Button>
            </>
          )}
          <PresenceAvatars users={room.others} live={room.live} lockById={room.lock?.by.id} />
          <SaveIndicator
            status={autosave.status}
            message={autosave.message}
            readOnly={!editable}
            onRetry={autosave.retry}
            onResolve={() => setConflictOpen(true)}
          />
        </div>
      </header>

      {room.lock && (
        <div
          role="status"
          className="flex items-center gap-2 rounded border bg-surface2 px-3 py-2 text-sm"
        >
          <UserPen className="h-4 w-4 text-muted" aria-hidden="true" />
          <span>
            <strong className="font-semibold">{room.lock.by.name}</strong> is editing this line now.
            You can still make changes; if both of you change it, you will be asked to merge.
          </span>
        </div>
      )}
      {theirSave && (
        <div
          role="status"
          className="flex items-center gap-2 rounded border bg-surface2 px-3 py-2 text-sm"
        >
          <RefreshCw className="h-4 w-4 text-muted" aria-hidden="true" />
          <span className="flex-1">
            <strong className="font-semibold">{theirSave.by.name}</strong> saved version{' '}
            <span className="font-mono">v{theirSave.version}</span>. You are looking at{' '}
            <span className="font-mono">v{autosave.version}</span>.
          </span>
          <Button size="sm" variant="secondary" onClick={reloadTheirs}>
            Load their version
          </Button>
        </div>
      )}
      {!canEdit && (
        <div
          role="note"
          className="flex items-center gap-2 rounded border bg-surface2 px-3 py-2 text-sm"
        >
          <Lock className="h-4 w-4 text-muted" aria-hidden="true" />
          View only. Your role ({ROLE_LABELS[user?.role] ?? user?.role}) can look at lines but not
          change them.
        </div>
      )}
      {editable && autosave.status === 'invalid' && (
        <div
          role="alert"
          className="rounded border border-bottleneck/70 bg-bottleneck/10 px-3 py-2 text-sm"
        >
          Not saved: {autosave.message}
        </div>
      )}
      {editable && autosave.status === 'error' && (
        <div
          role="alert"
          className="rounded border border-bottleneck/70 bg-bottleneck/10 px-3 py-2 text-sm"
        >
          {autosave.message}
        </div>
      )}
      {connect && (
        <div role="status" className="rounded border bg-surface2 px-3 py-2 text-sm">
          Pick the step that{' '}
          <span className="font-mono">
            {doc.machines.find((m) => m.id === connect.from)?.code ?? 'the buffer'}
          </span>{' '}
          feeds into. Press Esc to cancel.
        </div>
      )}

      <DndContext
        sensors={sensors}
        modifiers={[snapNodeDrags]}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragItem(null)}
      >
        <div className="flex min-h-0 flex-1 gap-3">
          {editable && <Palette onAdd={(item) => add(item)} />}
          <Canvas
            ref={scrollRef}
            doc={doc}
            selection={selection}
            editable={editable}
            connect={connect}
            issues={nodeIssues}
            onSelect={setSelection}
            onStartConnect={(from) => setConnect({ from })}
            onPick={(to) => connectNodes(connect.from, to)}
            onDisconnect={(id) => dispatch({ type: 'disconnect', id })}
            onBackground={() => {
              setConnect(null);
              setSelection(null);
            }}
          />
          <Inspector
            doc={doc}
            selection={selection}
            errors={errors}
            editable={editable}
            dispatch={dispatch}
            onConnect={connectNodes}
            onDisconnectFrom={(from) => dispatch({ type: 'disconnectFrom', from })}
            onRemove={remove}
            onAutoConnect={() =>
              dispatch({ type: 'autoConnect', ids: doc.layout.nodes.map(() => newId()) })
            }
          />
        </div>
        {createPortal(
          <DragOverlay dropAnimation={null}>
            {dragItem && <PaletteChip item={dragItem} className="w-40 shadow-lg" />}
          </DragOverlay>,
          document.body,
        )}
      </DndContext>

      {doc.layout.nodes.length === 0 && editable && (
        <p className="sr-only" role="status">
          The canvas is empty. Add machines from the palette.
        </p>
      )}

      <ConflictDialog
        open={conflictOpen}
        onOpenChange={setConflictOpen}
        conflict={autosave.conflict}
        onMerge={onMerge}
        onReload={onReload}
      />
      {editable && (
        <ImportDialog
          open={importOpen}
          onOpenChange={setImportOpen}
          lineId={lineId}
          version={autosave.version}
          canCommit={!busy}
          onImported={onImported}
        />
      )}
    </div>
  );
}
