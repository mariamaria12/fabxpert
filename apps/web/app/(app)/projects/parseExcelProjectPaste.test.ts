import test from 'node:test';
import assert from 'node:assert/strict';
import {
  excelPasteWarningsFor,
  parseExcelProjectPaste,
  parseRomanianExcelDate,
} from './parseExcelProjectPaste';

const row = (cells: string[]) => cells.join('\t');

// December 2026 register: "Cod proiect" in column 16, "Obs." in 17.
const decemberRow = row([
  '', '', '', '', '', '', '',
  '02.12.2026', '31.12.2026', 'AG CON INVEST SRL', '151-26', 'FABRICARE',
  'Scara exterioara', 'RAL7032',
  '20261202_AG CON INVEST SRL#151-26_FAB_Scara exterioara_RAL7032_AG-151',
  'AG-151', '',
]);

// July 2026 register: no "Cod proiect", "Obs." sits in column 16.
const julyRow = row([
  '1', '04.12.2025', '04.12.2025', 'xxx', '11.12.2025', '100', '500',
  '22.12.2025', '14.01.2026', 'MIMO', '1-26', 'FABRICARE', 'BT_Cluj-Napoca',
  'Vopsire_RAL9005', '20251222_MIMO_#1-26_FAB_BT_Cluj-Napoca_Vopsire_RAL9005',
  'livrare partiala',
]);

test('reads a row from the December register', () => {
  const result = parseExcelProjectPaste(decemberRow);
  assert.ok(result.ok);
  assert.deepEqual(excelPasteWarningsFor(result), []);
  assert.deepEqual(result.values, {
    name: '20261202_AG CON INVEST SRL#151-26_FAB_Scara exterioara_RAL7032_AG-151',
    denumireLucrare: 'Scara exterioara',
    code: 'AG-151',
    clientName: 'AG CON INVEST SRL',
    startDate: '2026-12-02',
    dueDate: '2026-12-31',
    finisaj: 'RAL7032',
    status: 'IN_PREGATIRE',
  });
});

test('falls back to the internal number on the July register', () => {
  const result = parseExcelProjectPaste(julyRow);
  assert.ok(result.ok);
  assert.equal(result.values.code, '1-26');
  assert.equal(result.codeFromInternalNumber, true);
  assert.equal(result.values.clientName, 'MIMO');
  assert.equal(result.values.startDate, '2025-12-22');
  assert.equal(result.values.dueDate, '2026-01-14');
  assert.equal(result.values.finisaj, 'Vopsire_RAL9005');
});

test('skips a pasted header row, as Excel quotes its multi-line titles', () => {
  const header = row([
    'Nr. crt.', 'Data primirii cererii de ofertă', 'Data transmiterii ofertei',
    'Nr. intern ofertă', 'Data confirmării  ofertei',
    '"Valoare estimată\n(lei fără TVA)"', '"Valoare realizată\n(lei fără TVA)"',
    'Data lansării în execuție', 'Data estimată a finalizării', 'Client',
    'Număr intern proiect / comandă', 'Tip de lucrare',
    '"Nume intern proiect\n(Denumire lucrare)"', 'Finisaj', 'Nume folder/fișier',
    'Cod proiect', 'Obs.',
  ]);
  const result = parseExcelProjectPaste(`${header}\n${decemberRow}`);
  assert.ok(result.ok);
  assert.equal(result.values.code, 'AG-151');
});

test('reads a row pasted without the first two columns', () => {
  // What the register actually gives when copied: no "Nr. crt." and "Data primirii".
  const result = parseExcelProjectPaste(decemberRow.split('\t').slice(2).join('\t'));
  assert.ok(result.ok);
  assert.deepEqual(excelPasteWarningsFor(result), []);
  assert.equal(result.values.code, 'AG-151');
  assert.equal(result.values.clientName, 'AG CON INVEST SRL');
  assert.equal(result.values.startDate, '2026-12-02');
  assert.equal(result.values.denumireLucrare, 'Scara exterioara');
  assert.match(result.values.name, /^20261202_AG CON INVEST SRL/);
  assert.equal(result.values.finisaj, 'RAL7032');
});

test('finds the row start without a folder name', () => {
  const cells = julyRow.split('\t');
  cells[14] = '';
  const result = parseExcelProjectPaste(cells.slice(2).join('\t'));
  assert.ok(result.ok);
  assert.equal(result.values.clientName, 'MIMO');
  assert.equal(result.values.startDate, '2025-12-22');
  assert.equal(result.values.code, '1-26');
  // No folder name yet: the internal name stands in as the project name.
  assert.equal(result.values.name, 'BT_Cluj-Napoca');
});

test('rejects a row whose columns are shifted', () => {
  // Copied from the client onwards: the dates are not in the row at all.
  const fromClient = decemberRow.split('\t').slice(9).join('\t');
  assert.equal(parseExcelProjectPaste(fromClient).ok, false);
});

test('flags unreadable dates but keeps the rest of the row', () => {
  const cells = decemberRow.split('\t');
  cells[7] = 'Dec 2, 2026';
  const result = parseExcelProjectPaste(cells.join('\t'));
  assert.ok(result.ok);
  assert.equal(result.unreadStartDate, true);
  assert.equal(result.unreadDueDate, false);
  assert.equal(excelPasteWarningsFor(result).length, 1);
  assert.equal(result.values.startDate, '');
  assert.equal(result.values.dueDate, '2026-12-31');
  assert.equal(result.values.code, 'AG-151');
});

test('reads day-first dates in the spellings Excel copies', () => {
  assert.equal(parseRomanianExcelDate('02.12.2026'), '2026-12-02');
  assert.equal(parseRomanianExcelDate('2/12/2026'), '2026-12-02');
  assert.equal(parseRomanianExcelDate('02-12-26'), '2026-12-02');
  assert.equal(parseRomanianExcelDate('2026-12-02'), '2026-12-02');
  assert.equal(parseRomanianExcelDate('31.02.2026'), '');
  // US-format Excel writes month first with a short year: not guessed.
  assert.equal(parseRomanianExcelDate('12/2/26'), '');
  assert.equal(parseRomanianExcelDate(''), '');
});

test('takes codes with Romanian letters or a suffix from Cod proiect', () => {
  for (const projectCode of ['ȘT-152', 'AG-151A']) {
    const cells = decemberRow.split('\t');
    cells[15] = projectCode;
    const result = parseExcelProjectPaste(cells.join('\t'));
    assert.ok(result.ok);
    assert.equal(result.values.code, projectCode);
    assert.equal(result.codeFromInternalNumber, false);
  }
});

test('flags a December row whose Cod proiect is still empty', () => {
  const cells = decemberRow.split('\t');
  cells[15] = '';
  const result = parseExcelProjectPaste(cells.join('\t'));
  assert.ok(result.ok);
  assert.equal(result.values.code, '151-26');
  assert.equal(result.codeFromInternalNumber, true);
});

test('unquotes client names Excel wrapped in quotes', () => {
  const cells = decemberRow.split('\t');
  cells[9] = '"SC ""X"" SRL"';
  const result = parseExcelProjectPaste(cells.join('\t'));
  assert.ok(result.ok);
  assert.equal(result.values.clientName, 'SC "X" SRL');
});
