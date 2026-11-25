import { useMemo, useRef, useState } from 'react';
import { Download, GitMerge, RotateCcw, Upload } from 'lucide-react';
import { IMPORT_COLUMNS } from '@factoryflow/shared';
import { Badge, Button, Modal } from '../../components/ui';
import { formatDateTime } from '../../lib/format.js';
import { errorMessage } from '../../store/api.js';
import { useImportMachinesMutation } from '../../store/factoryApi.js';
import { FormError } from '../../pages/auth/AuthLayout.jsx';
import { mergeDesigns } from './merge.js';
import { toDoc } from './model.js';

/**
 * Shown on a 409: someone saved the line while you were editing. Merge keeps both sets of
 * changes (yours win where you both changed the same thing); reload drops your unsaved edits.
 */
export function ConflictDialog({ open, onOpenChange, conflict, onMerge, onReload }) {
  const preview = useMemo(() => {
    if (!conflict) return null;
    return mergeDesigns(conflict.base, conflict.mine, toDoc(conflict.theirs));
  }, [conflict]);
  if (!conflict) return null;
  const { theirs } = conflict;
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="This line changed while you were editing"
      description={`${theirs.updatedBy?.name ?? 'Someone else'} saved version ${theirs.version} at ${formatDateTime(theirs.updatedAt)}. Your latest edits are not saved yet.`}
      footer={
        <>
          <Button variant="secondary" onClick={() => onReload(theirs)}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Reload their version
          </Button>
          <Button onClick={() => onMerge(theirs, preview.doc)}>
            <GitMerge className="h-4 w-4" aria-hidden="true" />
            Merge my changes
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p>
          <strong className="font-medium">Merge</strong> applies your changes on top of their
          version. Where you both changed the same machine, buffer or connection, yours is kept.
        </p>
        <p>
          <strong className="font-medium">Reload</strong> discards your unsaved changes and shows
          their version.
        </p>
        {preview.notes.length > 0 && (
          <ul
            className="space-y-1 rounded border bg-surface2 p-3 text-2xs"
            aria-label="Merge notes"
          >
            {preview.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

const TEMPLATE = [
  IMPORT_COLUMNS.join(','),
  'M01,Rinser,rinser,60,"normal(1, 0.1)",900,15,10,30,0.5',
  'M02,Filler,filler,50,"normal(1.2, 0.15)",600,20,10,30,0.5',
  'M03,Labeller,labeller,50,"triangular(1, 1.2, 1.6)",480,18,10,30,0.5',
].join('\n');

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'machines-template.csv';
  a.click();
  URL.revokeObjectURL(url);
}

const ACTION_TONE = { create: 'good', update: 'neutral', error: 'bottleneck' };

/** Choose a CSV, see the per-row report, then import if every row is valid. */
export function ImportDialog({ open, onOpenChange, lineId, version, canCommit, onImported }) {
  const [file, setFile] = useState(null);
  const [csv, setCsv] = useState('');
  const [result, setResult] = useState(null);
  const [run, state] = useImportMachinesMutation();
  const inputRef = useRef(null);

  function close(next) {
    if (!next) {
      setFile(null);
      setCsv('');
      setResult(null);
      state.reset();
    }
    onOpenChange(next);
  }

  async function choose(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    setFile(f);
    const text = await f.text();
    setCsv(text);
    const res = await run({ id: lineId, csv: text, mode: 'validate' });
    setResult(res.data ?? null);
  }

  async function commit() {
    const res = await run({ id: lineId, csv, mode: 'commit', version });
    if (res.data?.line) {
      onImported(res.data.line, res.data.report);
      close(false);
    }
  }

  const report = result?.report;
  const errorText = errorMessage(state.error);
  const headerProblem = state.error?.data?.error?.details;
  return (
    <Modal
      open={open}
      onOpenChange={close}
      className="max-w-3xl"
      title="Import machines from CSV"
      description="Rows with a code already on this line update that machine; new codes are added and connected after the end of the flow."
      footer={
        <>
          <Button variant="ghost" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button
            onClick={commit}
            disabled={!report?.valid || !canCommit}
            loading={state.isLoading && Boolean(report)}
          >
            {report?.valid
              ? `Import ${report.summary.create + report.summary.update} machine(s)`
              : 'Import'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            id="machine-csv"
            onChange={choose}
          />
          <Button variant="secondary" onClick={() => inputRef.current?.click()}>
            <Upload className="h-4 w-4" aria-hidden="true" />
            {file ? 'Choose another file' : 'Choose CSV file'}
          </Button>
          <Button variant="ghost" onClick={downloadTemplate}>
            <Download className="h-4 w-4" aria-hidden="true" />
            Template
          </Button>
          {file && <span className="font-mono text-2xs text-muted">{file.name}</span>}
        </div>
        <p className="text-2xs text-muted">
          Columns: <span className="font-mono">{IMPORT_COLUMNS.join(', ')}</span>. Only code and
          type are required; empty cells use the defaults for the type. Cycle time is seconds, e.g.{' '}
          <span className="font-mono">normal(2.5, 0.3)</span> or{' '}
          <span className="font-mono">1.2</span>.
        </p>
        {!canCommit && report?.valid && (
          <p className="text-2xs text-muted">Wait until your changes are saved, then import.</p>
        )}
        <FormError>{errorText}</FormError>
        {headerProblem?.missing && (
          <p className="text-2xs">
            Missing: <span className="font-mono">{headerProblem.missing.join(', ') || '—'}</span>.
            Unknown: <span className="font-mono">{headerProblem.unknown?.join(', ') || '—'}</span>.
          </p>
        )}
        {report && (
          <>
            <div className="flex flex-wrap gap-2" aria-label="Import summary">
              <Badge>{report.summary.rows} rows</Badge>
              <Badge tone="good">{report.summary.create} new</Badge>
              <Badge>{report.summary.update} update</Badge>
              <Badge tone={report.summary.errors ? 'bottleneck' : 'neutral'}>
                {report.summary.errors} with errors
              </Badge>
            </div>
            <div className="relative max-h-72 overflow-auto rounded border">
              <table className="w-full text-sm">
                <caption className="sr-only">Import report</caption>
                <thead className="sticky top-0 bg-surface">
                  <tr className="border-b text-left text-2xs uppercase tracking-wider text-muted">
                    <th scope="col" className="px-3 py-2">
                      Line
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Code
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Result
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Problems
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((r) => (
                    <tr key={r.row} className="border-b last:border-0">
                      <td className="px-3 py-2 font-mono text-xs">{r.row}</td>
                      <td className="px-3 py-2 font-mono text-xs">{r.code || '—'}</td>
                      <td className="px-3 py-2">
                        <Badge tone={ACTION_TONE[r.action]}>
                          {r.action === 'error'
                            ? 'Error'
                            : r.action === 'create'
                              ? 'New'
                              : 'Update'}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-2xs">
                        {r.errors.map((e) => (
                          <div key={e.field}>
                            <span className="font-mono">{e.field}</span>: {e.message}
                          </div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
