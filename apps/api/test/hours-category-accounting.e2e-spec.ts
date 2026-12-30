import { INestApplication } from '@nestjs/common';
import type { AccountingTimesheetResponse } from '@fabxpert/shared/dto/overtime.dto';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { buildAccountingTimesheetXlsx } from '../src/overtime/overtime-accounting-xlsx.util';
import { createTestApp } from './helpers/app';
import { authHeader, login } from './helpers/auth';
import { getTestPrisma } from './helpers/database';
import { E2E_PASSWORD, FIXTURES } from './helpers/fixtures';

const JANUARY = '2027-01';
const DECEMBER = '2026-12';
const H = 60;

/** Header text → cell value, for one person's row of the document. */
async function documentRow(report: AccountingTimesheetResponse, name: string) {
  const workbook = new ExcelJS.Workbook();
  const buffer = await buildAccountingTimesheetXlsx(report);
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0];

  const headers: string[] = [];
  for (let column = 34; column <= sheet.columnCount; column += 1) {
    headers.push(String(sheet.getCell(1, column).value ?? ''));
  }
  let row = 4;
  while (sheet.getCell(row, 2).value !== name) {
    row += 1;
    if (row > sheet.rowCount) {
      throw new Error(`${name} is not on the document`);
    }
  }
  const at = (header: string) => 34 + headers.indexOf(header);
  return { headers, at, cell: (header: string) => sheet.getCell(row, at(header)), row };
}

describe('Hours categories in overtime and accounting (e2e)', () => {
  const personId = FIXTURES.persons.employee1.id;
  const prisma = getTestPrisma();
  const timesheetIds: string[] = [];
  const activityIds: string[] = [];
  const categoryIds: string[] = [];
  let app: INestApplication;
  let adminCookie: string;
  let personName: string;
  let driverActivityId: string;
  let driverId: string;
  let passengerId: string;

  const log = async (day: string, minutes: number, activityId: string | null = null) => {
    const [year, month, date] = day.split('-').map(Number);
    const row = await prisma.timesheet.create({
      data: {
        personId,
        userId: FIXTURES.users.employee1.id,
        projectId: FIXTURES.projects.ready.id,
        activityId,
        workDate: new Date(year, month - 1, date),
        durationMinutes: minutes,
      },
    });
    timesheetIds.push(row.id);
  };

  const activityOn = async (name: string, hoursCategoryId: string) => {
    const activity = await prisma.activity.create({ data: { name, hoursCategoryId } });
    activityIds.push(activity.id);
    return activity.id;
  };

  const report = async (month: string): Promise<AccountingTimesheetResponse> =>
    (
      await request(app.getHttpServer())
        .get('/overtime/accounting')
        .query({ month })
        .set(authHeader(adminCookie))
        .expect(200)
    ).body;

  const lineOf = (body: AccountingTimesheetResponse) =>
    body.lines.find((line) => line.person.id === personId)!;

  beforeAll(async () => {
    // Only the clock: the end of January 2027, when its approvals are open.
    jest.useFakeTimers({
      now: new Date(2027, 0, 29, 12),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
    app = await createTestApp();
    adminCookie = (await login(app, FIXTURES.users.admin.email, E2E_PASSWORD)).cookieHeader;

    const person = await prisma.person.findUniqueOrThrow({ where: { id: personId } });
    personName = `${person.lastName} ${person.firstName}`;
    const byName = (name: string) =>
      prisma.hoursCategory.findFirstOrThrow({ where: { name }, select: { id: true } });
    driverId = (await byName('Tranzit șofer')).id;
    passengerId = (await byName('Tranzit pasager')).id;
    driverActivityId = await activityOn('E2E șofer', driverId);

    // Default 9h norm. Work short of it: one driving hour fills it, one is past.
    await log('2027-01-04', 8 * H);
    await log('2027-01-04', 2 * H, driverActivityId);
    // Work past the norm on its own: an hour of overtime, driving all outside.
    await log('2027-01-05', 10 * H);
    await log('2027-01-05', 2 * H, driverActivityId);
    // A Saturday: the driving stays out of the Saturday hours.
    await log('2027-01-09', 5 * H);
    await log('2027-01-09', 3 * H, driverActivityId);
    // Before the rule: ordinary work.
    await log('2026-12-14', 9 * H);
    await log('2026-12-14', 2 * H, driverActivityId);
  });

  afterAll(async () => {
    await prisma.timesheet.deleteMany({ where: { id: { in: timesheetIds } } });
    await prisma.activity.deleteMany({ where: { id: { in: activityIds } } });
    await prisma.hoursCategory.deleteMany({ where: { id: { in: categoryIds } } });
    await app.close();
    jest.useRealTimers();
  });

  it('keeps category hours out of the balance and the weekend columns', async () => {
    const response = await request(app.getHttpServer())
      .get('/overtime/balances')
      .query({ month: JANUARY })
      .set(authHeader(adminCookie))
      .expect(200);
    const { balance } = response.body.rows.find(
      (row: { person: { id: string } }) => row.person.id === personId,
    );

    expect(balance.earnedMinutes).toBe(1 * H);
    expect(balance.saturdayMinutes).toBe(5 * H);
    expect(balance.hoursCategories).toEqual([
      { categoryId: driverId, inNormMinutes: 1 * H, outsideNormMinutes: 6 * H },
    ]);
    expect(response.body.hoursCategories.map((item: { id: string }) => item.id)).toEqual(
      expect.arrayContaining([driverId, passengerId]),
    );
  });

  it('gives accounting the same hours, each counted once', async () => {
    const line = lineOf(await report(JANUARY));

    expect(line.loggedMinutes).toBe(30 * H);
    expect(line.normalMinutes).toBe(18 * H);
    expect(line.pendingBalanceMinutes).not.toBeNull();
    expect(line.saturdayMinutes).toBe(5 * H);
    expect(line.weekendDayMinutes[8]).toBe(5 * H);
    // 18 normal + 1 overtime + 5 Saturday + 6 past the norm = the 30 logged.
    expect(line.hoursCategories).toEqual([
      { categoryId: driverId, inNormMinutes: 1 * H, outsideNormMinutes: 6 * H },
    ]);
  });

  it('writes the columns in the document and keeps the pay formula on its cells', async () => {
    const { headers, cell, at, row } = await documentRow(await report(JANUARY), personName);

    const from = headers.indexOf('Ore duminică');
    expect(headers.slice(from + 1, from + 5)).toEqual([
      'Tranzit șofer în normă',
      'Tranzit șofer peste normă',
      'Tranzit pasager în normă',
      'Tranzit pasager peste normă',
    ]);
    expect(headers.indexOf('Ore extra')).toBe(from + 5);
    expect(cell('Tranzit șofer în normă').value).toBe(1);
    expect(cell('Tranzit șofer peste normă').value).toBe(6);
    expect(cell('Tranzit pasager peste normă').value).toBeNull();

    // "Total de plată" = NET + ore extra × tarif, wherever those columns moved.
    const address = (header: string) => cell(header).address.replace(/\d+$/, '') + String(row);
    expect(at('Total de plată')).toBeGreaterThan(at('Ore extra'));
    expect(cell('Total de plată').formula).toBe(
      `${address('NET')}+${address('Ore extra')}*${address('Tarif ore extra 150%')}`,
    );
  });

  it('a category added later gets its column by itself', async () => {
    const created = await request(app.getHttpServer())
      .post('/hours-categories')
      .set(authHeader(adminCookie))
      .send({ name: 'E2E gardă' })
      .expect(201);
    categoryIds.push(created.body.id);
    await log('2027-01-11', 9 * H);
    await log('2027-01-11', 2 * H, await activityOn('E2E gardă act', created.body.id));

    const { headers, cell } = await documentRow(await report(JANUARY), personName);
    expect(headers).toContain('E2E gardă');
    expect(cell('E2E gardă').value).toBe(2);
    expect(headers.indexOf('Ore extra')).toBe(headers.indexOf('E2E gardă') + 1);
  });

  it('an inactive category stays only in a month that has hours on it', async () => {
    const id = categoryIds[0];
    await prisma.hoursCategory.update({ where: { id }, data: { isActive: false } });

    const ids = async (month: string) => (await report(month)).hoursCategories.map((c) => c.id);
    expect(await ids(JANUARY)).toContain(id);
    expect(await ids('2027-02')).not.toContain(id);
    expect(await ids('2027-02')).toContain(driverId);
  });

  it('leaves the months before January 2027 as they were', async () => {
    const body = await report(DECEMBER);
    const line = lineOf(body);

    expect(body.hoursCategories).toEqual([]);
    expect(line.hoursCategories).toEqual([]);

    const { headers } = await documentRow(body, personName);
    expect(headers[headers.indexOf('Ore duminică') + 1]).toBe('Ore extra');
    expect(headers).toHaveLength(21);
  });
});
