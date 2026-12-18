import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './helpers/app';
import { authHeader, login } from './helpers/auth';
import { E2E_PASSWORD, FIXTURES } from './helpers/fixtures';

/** A start or due date set on the form can be taken off again. */
describe('Project start and due dates (e2e)', () => {
  let app: INestApplication;
  let adminCookie: string;
  let projectId: string | null = null;

  beforeAll(async () => {
    app = await createTestApp();
    adminCookie = (await login(app, FIXTURES.users.admin.email, E2E_PASSWORD)).cookieHeader;
  });

  afterAll(async () => {
    if (projectId) {
      await request(app.getHttpServer())
        .delete(`/projects/${projectId}`)
        .set(authHeader(adminCookie));
    }
    await app.close();
  });

  function patchProject(id: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .patch(`/projects/${id}`)
      .set(authHeader(adminCookie))
      .send(body);
  }

  it('clears both dates with null and keeps them when left out', async () => {
    const created = await request(app.getHttpServer())
      .post('/projects')
      .set(authHeader(adminCookie))
      .send({
        companyId: FIXTURES.companies.c1.id,
        name: 'E2E Project Dates',
        code: `E2E-DATES-${Date.now()}`,
        startDate: '2026-03-02',
        dueDate: '2026-04-30',
      })
      .expect(201);
    projectId = created.body.id as string;

    const untouched = await patchProject(projectId, { name: 'E2E Project Dates (renamed)' }).expect(200);
    expect(untouched.body.startDate).not.toBeNull();
    expect(untouched.body.dueDate).not.toBeNull();

    const cleared = await patchProject(projectId, { startDate: null, dueDate: null }).expect(200);
    expect(cleared.body.startDate).toBeNull();
    expect(cleared.body.dueDate).toBeNull();
  });
});
