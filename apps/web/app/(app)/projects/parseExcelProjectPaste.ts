import {
  hasTrailingDataRows,
  normalizePastedCell,
  parseTabSeparatedRows,
  pickDataRow,
} from '@/utils/parseExcelPaste';
import { parseDateDisplay } from '@fabxpert/shared';
import { normalizeSearchText } from '@/utils/searchText';

/**
 * 1-based columns of the "COMENZI 2026" sheet in the project register.
 * Columns 1–15 are the same in every version of the register; `projectCode`
 * was added in December 2026, so older rows have "Obs." in its place.
 */
const COL = {
  startDate: 8,
  dueDate: 9,
  client: 10,
  internalNumber: 11,
  name: 13,
  finisaj: 14,
  folderName: 15,
  projectCode: 16,
} as const;

const MIN_COLUMNS = COL.name;

/** "AG-151", "ȘT-152", "AG-151A" — the shape of the register's "Cod proiect". */
const PROJECT_CODE_PATTERN = /^[\p{L}\d]+-[\p{L}\d/]+$/u;

export type ParsedExcelProjectValues = {
  name: string;
  code: string;
  clientName: string;
  startDate: string;
  dueDate: string;
  finisaj: string;
  status: 'IN_PREGATIRE';
};

export type ParseExcelProjectPasteResult =
  | {
      ok: true;
      values: ParsedExcelProjectValues;
      usedFirstRowOnly: boolean;
      /** Date cells with text the parser could not read; those fields were left empty. */
      unreadStartDate: boolean;
      unreadDueDate: boolean;
      /** The row had no "Cod proiect", so the code is the internal number. */
      codeFromInternalNumber: boolean;
    }
  | { ok: false; error: string };

const WRONG_FORMAT_ERROR =
  'Rândul nu corespunde coloanelor din registrul de evidență. Copiază rândul întreg, începând cu coloana „Nr. crt.”.';

function looksLikeProjectHeaderRow(cells: string[]): boolean {
  const joined = normalizeSearchText(cells.join('\t'));
  return joined.includes('nume folder') || joined.includes('data primirii');
}

function cellAt(cells: string[], oneBasedIndex: number): string {
  return normalizePastedCell(cells[oneBasedIndex - 1] ?? '');
}

/**
 * Register dates as Excel copies them, day first: 02.12.2026, 2/12/2026,
 * 02-12-26 → yyyy-MM-dd for form state; invalid/empty → ''.
 * Slashes with a two-digit year (12/2/26) are how a US-format Excel writes
 * month first, so they are left unread rather than guessed.
 */
export function parseRomanianExcelDate(value: string): string {
  const normalized = normalizePastedCell(value);
  if (!normalized) {
    return '';
  }

  const match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/.exec(normalized);
  if (!match) {
    return parseDateDisplay(normalized) ?? '';
  }

  const [, day, month, year] = match;
  if (year.length === 2 && normalized.includes('/')) {
    return '';
  }
  const fullYear = year.length === 2 ? `20${year}` : year;
  return parseDateDisplay(`${day}/${month}/${fullYear}`) ?? '';
}

function looksLikeDateOrNumber(value: string): boolean {
  return /^[\d\s.,/-]+$/.test(value);
}

/**
 * "Cod proiect" when the row has it, else the internal number. In the July
 * register column 16 is "Obs.", so it only counts as a code when it looks like
 * one or when the folder name (column 15) ends with it, as the register builds it.
 */
function pickProjectCode(row: string[]): { code: string; fromInternalNumber: boolean } {
  const projectCode = cellAt(row, COL.projectCode);
  const folderName = cellAt(row, COL.folderName);
  if (
    projectCode &&
    (PROJECT_CODE_PATTERN.test(projectCode) || folderName.endsWith(`_${projectCode}`))
  ) {
    return { code: projectCode, fromInternalNumber: false };
  }
  return { code: cellAt(row, COL.internalNumber), fromInternalNumber: true };
}

export function parseExcelProjectPaste(text: string): ParseExcelProjectPasteResult {
  const rows = parseTabSeparatedRows(text);
  const picked = pickDataRow(rows, looksLikeProjectHeaderRow);

  if (!picked) {
    return { ok: false, error: 'Nu am putut interpreta rândul copiat din Excel.' };
  }

  const { dataRow, dataRowIndex } = picked;

  if (dataRow.length < MIN_COLUMNS) {
    return { ok: false, error: WRONG_FORMAT_ERROR };
  }

  const name = cellAt(dataRow, COL.name);
  const { code, fromInternalNumber } = pickProjectCode(dataRow);
  const clientName = cellAt(dataRow, COL.client);

  if (!name && !code && !clientName) {
    return { ok: false, error: 'Nu am putut interpreta rândul copiat din Excel.' };
  }

  const startDateCell = cellAt(dataRow, COL.startDate);
  const dueDateCell = cellAt(dataRow, COL.dueDate);
  const startDate = parseRomanianExcelDate(startDateCell);
  const dueDate = parseRomanianExcelDate(dueDateCell);

  // A date or amount where the client should be means the columns are shifted.
  if (clientName && looksLikeDateOrNumber(clientName)) {
    return { ok: false, error: WRONG_FORMAT_ERROR };
  }

  return {
    ok: true,
    values: {
      name,
      code,
      clientName,
      startDate,
      dueDate,
      finisaj: cellAt(dataRow, COL.finisaj),
      status: 'IN_PREGATIRE',
    },
    usedFirstRowOnly: hasTrailingDataRows(rows, dataRowIndex),
    unreadStartDate: Boolean(startDateCell && !startDate),
    unreadDueDate: Boolean(dueDateCell && !dueDate),
    codeFromInternalNumber: Boolean(code) && fromInternalNumber,
  };
}

/** Notices for what the paste could not fill in as the register has it. */
export function excelPasteWarningsFor(
  result: Extract<ParseExcelProjectPasteResult, { ok: true }>,
): string[] {
  const warnings: string[] = [];
  if (result.unreadStartDate) {
    warnings.push('Nu am putut citi data lansării (coloana 8) — completează Data start manual.');
  }
  if (result.unreadDueDate) {
    warnings.push('Nu am putut citi data finalizării (coloana 9) — completează Termenul manual.');
  }
  if (result.codeFromInternalNumber) {
    warnings.push(
      `Rândul nu are Cod proiect — am folosit numărul intern ${result.values.code}. Verifică codul.`,
    );
  }
  return warnings;
}
