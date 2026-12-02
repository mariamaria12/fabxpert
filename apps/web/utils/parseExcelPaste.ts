export function normalizePastedCell(value: string): string {
  const trimmed = value.trim();
  const missingMarkers = new Set(['', '.', '-', '–', '—', 'N/A', 'n/a']);
  return missingMarkers.has(trimmed) ? '' : trimmed;
}

/**
 * Splits clipboard text from Excel into rows of trimmed cells. Excel wraps a
 * cell in double quotes when it holds a line break, tab or quote (written
 * as ""), so a quoted cell may span several lines.
 */
export function parseTabSeparatedRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let i = 0;

  const endCell = () => {
    row.push(cell.trim());
    cell = '';
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };

  while (i < text.length) {
    const char = text[i];

    if (char === '"' && cell.trim() === '') {
      // Quoted cell: read up to the closing quote, "" stands for one quote.
      let value = '';
      let j = i + 1;
      let closed = false;
      while (j < text.length) {
        if (text[j] === '"') {
          if (text[j + 1] === '"') {
            value += '"';
            j += 2;
            continue;
          }
          closed = true;
          j += 1;
          break;
        }
        value += text[j];
        j += 1;
      }
      const next = text[j];
      if (closed && (next === undefined || next === '\t' || next === '\n' || next === '\r')) {
        cell = value;
        i = j;
        continue;
      }
      // Not a real quoted cell (e.g. `"abc"def`): keep the quote as text.
    }

    if (char === '\t') {
      endCell();
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') {
        i += 1;
      }
      endRow();
    } else {
      cell += char;
    }
    i += 1;
  }

  if (cell !== '' || row.length > 0) {
    endRow();
  }

  return rows.filter((cells) => cells.some((value) => value.length > 0));
}

export function pickDataRow(
  rows: string[][],
  looksLikeHeaderRow: (cells: string[]) => boolean,
): { dataRow: string[]; dataRowIndex: number } | null {
  if (rows.length === 0) {
    return null;
  }

  let dataRowIndex = 0;
  if (looksLikeHeaderRow(rows[0])) {
    if (rows.length < 2) {
      return null;
    }
    dataRowIndex = 1;
  }

  return { dataRow: rows[dataRowIndex], dataRowIndex };
}

export function hasTrailingDataRows(rows: string[][], dataRowIndex: number): boolean {
  return rows.length > dataRowIndex + 1;
}
