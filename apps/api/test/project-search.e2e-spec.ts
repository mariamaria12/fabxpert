import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './helpers/app';
import { authHeader, login } from './helpers/auth';
import { getTestPrisma } from './helpers/database';
import { E2E_PASSWORD, FIXTURES } from './helpers/fixtures';

/** A fixed day far from today, so the entries stay out of other specs' "today" checks. */
const WORK_DATE = '2031-03-03';

/** The project list's search box: which fields it reads, and how it treats text. */
describe('Project search (e2e)', () => {
  let app: INestApplication;
  let adminCookie: string;
  const stamp = Date.now();
  const createdIds: string[] = [];

  beforeAll(async () => {
    app = await createTestApp();
    adminCookie = (await login(app, FIXTURES.users.admin.email, E2E_PASSWORD)).cookieHeader;
  });

  afterAll(async () => {
    await getTestPrisma().timesheet.deleteMany({ where: { projectId: { in: createdIds } } });
    await getTestPrisma().project.deleteMany({ where: { id: { in: createdIds } } });
    await app.close();
  });

  async function createProject(body: Record<string, unknown>): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/projects')
      .set(authHeader(adminCookie))
      .send({ companyId: FIXTURES.companies.c1.id, ...body })
      .expect(201);
    createdIds.push(response.body.id);
    return response.body.id;
  }

  async function search(text: string, statusGroup?: 'completed'): Promise<string[]> {
    const response = await request(app.getHttpServer())
      .get('/projects')
      .query({ search: text, pageSize: 200, ...(statusGroup ? { statusGroup } : {}) })
      .set(authHeader(adminCookie))
      .expect(200);
    return (response.body.data as { id: string }[]).map((project) => project.id);
  }

  it('finds a project by the name the lists show, with or without diacritics', async () => {
    const id = await createProject({
      name: `20261222_CLIENT#E2E-${stamp}_FAB_Bordaje_RAL9002`,
      denumireLucrare: `Închideri și bordaje Corp ${stamp}`,
      code: `E2E-SRCH-A-${stamp}`,
    });

    expect(await search(`inchideri si bordaje corp ${stamp}`)).toEqual([id]);
    expect(await search(`ÎNCHIDERI ȘI BORDAJE CORP ${stamp}`)).toEqual([id]);
  });

  it('finds a folder name written without diacritics when the search has them', async () => {
    const id = await createProject({
      name: `Statie_Epurare_${stamp}`,
      code: `E2E-SRCH-B-${stamp}`,
    });

    expect(await search(`Stație_Epurare_${stamp}`)).toEqual([id]);
  });

  it('matches accented letters beyond the Romanian ones', async () => {
    const id = await createProject({
      name: `Müller Kulcsár Łódź ${stamp}`,
      code: `E2E-SRCH-F-${stamp}`,
    });

    expect(await search(`müller kulcsár łódź ${stamp}`)).toEqual([id]);
    expect(await search(`MULLER KULCSAR LODZ ${stamp}`)).toEqual([id]);
  });

  it('searches the finished projects too', async () => {
    const id = await createProject({
      name: `Proiect livrat ${stamp}`,
      denumireLucrare: `Scară exterioară ${stamp}`,
      code: `E2E-SRCH-C-${stamp}`,
      status: 'FINALIZAT',
    });

    expect(await search(`scara exterioara ${stamp}`, 'completed')).toEqual([id]);
  });

  it('takes % and _ in the search literally', async () => {
    await createProject({ name: `Procent ${stamp}`, code: `E2E-SRCH-D-${stamp}` });

    expect(await search(`%${stamp}`)).toEqual([]);
    expect(await search(`Procent_${stamp}`)).toEqual([]);
  });

  it('returns the minutes logged on each project', async () => {
    const id = await createProject({ name: `Ore logate ${stamp}`, code: `E2E-SRCH-E-${stamp}` });
    for (const durationMinutes of [120, 45]) {
      await request(app.getHttpServer())
        .post('/timesheets')
        .set(authHeader(adminCookie))
        .send({
          personId: FIXTURES.persons.employee1.id,
          projectId: id,
          activityId: FIXTURES.activities.active.id,
          workDate: WORK_DATE,
          durationMinutes,
        })
        .expect(201);
    }

    const list = await request(app.getHttpServer())
      .get('/projects')
      .query({ search: `Ore logate ${stamp}` })
      .set(authHeader(adminCookie))
      .expect(200);
    expect(list.body.data[0].loggedMinutes).toBe(165);

    const one = await request(app.getHttpServer())
      .get(`/projects/${id}`)
      .set(authHeader(adminCookie))
      .expect(200);
    expect(one.body.loggedMinutes).toBe(165);
  });
});
