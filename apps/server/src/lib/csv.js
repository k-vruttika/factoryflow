/**
 * Minimal RFC 4180 CSV parser: commas, double-quoted fields ("" escapes a quote), quoted line
 * breaks, LF or CRLF, an optional UTF-8 BOM. Blank lines are skipped.
 * Returns [{ line, cells }] where `line` is the 1-based line the record starts on, so validation
 * reports point at the line a person sees in a spreadsheet or editor.
 */
export function parseCsv(text) {
  const raw = String(text ?? '');
  const src = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw; // drop a UTF-8 BOM
  const records = [];
  let cells = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  let sawAny = false;

  const endCell = () => {
    cells.push(cell);
    cell = '';
  };
  const endRecord = () => {
    endCell();
    if (sawAny || cells.length > 1 || cells[0] !== '') records.push({ line: start, cells });
    cells = [];
    sawAny = false;
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell === '') {
      quoted = true;
      sawAny = true;
    } else if (ch === ',') {
      endCell();
      sawAny = true;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      endRecord();
      line++;
      start = line;
    } else {
      cell += ch;
    }
  }
  if (quoted) throw new Error(`Unclosed quote in the record starting on line ${start}`);
  if (cell !== '' || cells.length > 0 || sawAny) endRecord();
  return records;
}
