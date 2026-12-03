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
 * What people paste often starts a few columns later (in practice without
 * "Nr. crt." and "Data primirii"), so `locateRegisterOffset` finds where the
 * row really starts before these are read.
 */
const COL = {
  startDate: 8,
  dueDate: 9,
  client: 10,
  internalNumber: 11,
  internalName: 13,
  finisaj: 14,
  folderName: 15,
  projectCode: 16,
} as const;

/** How far a pasted row may start after column 1 of the register. */
const MAX_LEADING_COLUMNS_MISSING = 7;

/** "20261202_AG CON INVEST SRL#151-26_FAB_…" — the register's folder name. */
const FOLDER_NAME_PATTERN = /^\d{8}_/;

/** "AG-151", "ȘT-152", "AG-151A" — the shape of the register's "Cod proiect". */
const PROJECT_CODE_PATTERN = /^[\p{L}\d]+-[\p{L}\d/]+$/u;

export type ParsedExcelProjectValues = {
  /** "Nume folder/fișier"; the internal name when the folder is not named yet. */
  name: string;
  /** "Nume intern proiect (Denumire lucrare)". */
  denumireLucrare: string;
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
  'Rândul nu corespunde coloanelor din registrul de evidență. Copiază rândul întreg, inclusiv coloanele Client și Nume folder/fișier.';

function looksLikeProjectHeaderRow(cells: string[]): boolean {
  const joined = normalizeSearchText(cells.join('\t'));
  return joined.includes('nume folder') || joined.includes('data primirii');
}

type RegisterRow = { cells: string[]; offset: number };

/** Cell at a register column, `offset` columns earlier in the pasted row. */
function cellAt(row: RegisterRow, column: number): string {
  return normalizePastedCell(row.cells[column - 1 - row.offset] ?? '');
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

/** Dates (or nothing) under the date columns and a name under the client column. */
function fitsRegisterColumns(row: RegisterRow): boolean {
  const client = cellAt(row, COL.client);
  const dateCells = [cellAt(row, COL.startDate), cellAt(row, COL.dueDate)];
  return (
    client !== '' &&
    !looksLikeDateOrNumber(client) &&
    dateCells.every((cell) => !cell || looksLikeDateOrNumber(cell))
  );
}

/**
 * How many leading register columns are missing from the pasted row. The
 * folder name has a fixed shape and sits in column 15, so it pins the row
 * down; without it, the first shift that puts dates and a client in place wins.
 */
function locateRegisterOffset(cells: string[]): number | null {
  const folderIndex = cells.findIndex((cell) => FOLDER_NAME_PATTERN.test(cell));
  if (folderIndex >= 0) {
    const offset = COL.folderName - 1 - folderIndex;
    if (offset >= 0 && offset <= MAX_LEADING_COLUMNS_MISSING) {
      return offset;
    }
  }

  for (let offset = 0; offset <= MAX_LEADING_COLUMNS_MISSING; offset += 1) {
    if (fitsRegisterColumns({ cells, offset })) {
      return offset;
    }
  }
  return null;
}

/**
 * "Cod proiect" when the row has it, else the internal number. In the July
 * register column 16 is "Obs.", so it only counts as a code when it looks like
 * one or when the folder name (column 15) ends with it, as the register builds it.
 */
function pickProjectCode(row: RegisterRow): { code: string; fromInternalNumber: boolean } {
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

  const { dataRow: cells, dataRowIndex } = picked;
  const offset = locateRegisterOffset(cells);

  if (offset === null || cells.length < COL.internalName - offset) {
    return { ok: false, error: WRONG_FORMAT_ERROR };
  }

  const dataRow: RegisterRow = { cells, offset };
  const denumireLucrare = cellAt(dataRow, COL.internalName);
  const name = cellAt(dataRow, COL.folderName) || denumireLucrare;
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
      denumireLucrare,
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
    warnings.push('Nu am putut citi data lansării în execuție — completează Data start manual.');
  }
  if (result.unreadDueDate) {
    warnings.push('Nu am putut citi data estimată a finalizării — completează Termenul manual.');
  }
  if (result.codeFromInternalNumber) {
    warnings.push(
      `Rândul nu are Cod proiect — am folosit numărul intern ${result.values.code}. Verifică codul.`,
    );
  }
  return warnings;
}
