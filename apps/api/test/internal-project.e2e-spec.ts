import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './helpers/app';
import { authHeader, login } from './helpers/auth';
import { E2E_PASSWORD, FIXTURES } from './helpers/fixtures';

function localTodayWorkDate(): string {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

type ListedProject = { id: string; isInternal: boolean };

describe('Internal projects and activity places (e2e)', () => {
  let app: INestApplication;
  let adminCookie: string;
  let employee2Cookie: string;
  let internalId: string;

  beforeAll(async () => {
    app = await createTestApp();
    adminCookie = (await login(app, FIXTURES.users.admin.email, E2E_PASSWORD)).cookieHeader;
    employee2Cookie = (await login(app, FIXTURES.users.employee2.email, E2E_PASSWORD)).cookieHeader;

    // Not ready for execution and limited to a role the employee does not have:
    // an ordinary project like this would be hidden from them.
    const created = await request(app.getHttpServer())
      .post('/projects')
      .set(authHeader(adminCookie))
      .send({
        name: 'E2E Internal',
        code: 'E2E-INTERNAL',
        companyId: FIXTURES.companies.c1.id,
        isInternal: true,
        isPinned: true,
        readyForExecution: false,
        visibleForRoleIds: [FIXTURES.employeeRole.id],
      })
      .expect(201);
    internalId = created.body.id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('is never pinned to the panou', async () => {
    const project = await request(app.getHttpServer())
      .get(`/projects/${internalId}`)
      .set(authHeader(adminCookie))
      .expect(200);

    expect(project.body.isInternal).toBe(true);
    expect(project.body.isPinned).toBe(false);

    const pinned = await request(app.getHttpServer())
      .patch(`/projects/${internalId}`)
      .set(authHeader(adminCookie))
      .send({ isPinned: true })
      .expect(200);
    expect(pinned.body.isPinned).toBe(false);
  });

  it('stays out of the project list unless the list asks for it', async () => {
    const list = (internal?: string) =>
      request(app.getHttpServer())
        .get('/projects')
        .query({ pageSize: 100, ...(internal ? { internal } : {}) })
        .set(authHeader(adminCookie))
        .expect(200);

    const jobs: ListedProject[] = (await list()).body.data;
    expect(jobs.some((project) => project.id === internalId)).toBe(false);

    const onlyInternal: ListedProject[] = (await list('only')).body.data;
    expect(onlyInternal.map((project) => project.id)).toEqual([internalId]);

    const everything: ListedProject[] = (await list('include')).body.data;
    expect(everything.some((project) => project.id === internalId)).toBe(true);
    expect(everything.some((project) => project.id === FIXTURES.projects.ready.id)).toBe(true);

    await request(app.getHttpServer())
      .get('/projects')
      .query({ internal: 'maybe' })
      .set(authHeader(adminCookie))
      .expect(400);
  });

  it('is offered to every employee, whatever its flag and roles say', async () => {
    const available = await request(app.getHttpServer())
      .get('/projects/available')
      .set(authHeader(employee2Cookie))
      .expect(200);

    const internal = (available.body as ListedProject[]).find(
      (project) => project.id === internalId,
    );
    expect(internal?.isInternal).toBe(true);
    const ready = (available.body as ListedProject[]).find(
      (project) => project.id === FIXTURES.projects.ready.id,
    );
    expect(ready?.isInternal).toBe(false);
    // Still hidden: an ordinary project that is not ready.
    expect(
      (available.body as ListedProject[]).some(
        (project) => project.id === FIXTURES.projects.notReady.id,
      ),
    ).toBe(false);
  });

  it('stays open to an account that sees only its assigned projects', async () => {
    await request(app.getHttpServer())
      .patch(`/users/${FIXTURES.users.employee2.id}`)
      .set(authHeader(adminCookie))
      .send({ restrictedProjects: true })
      .expect(200);

    try {
      const available = await request(app.getHttpServer())
        .get('/projects/available')
        .set(authHeader(employee2Cookie))
        .expect(200);

      const ids = (available.body as ListedProject[]).map((project) => project.id);
      expect(ids).toContain(internalId);
      // The restriction still hides the ordinary projects open to everyone.
      expect(ids).not.toContain(FIXTURES.projects.ready.id);
    } finally {
      await request(app.getHttpServer())
        .patch(`/users/${FIXTURES.users.employee2.id}`)
        .set(authHeader(adminCookie))
        .send({ restrictedProjects: false })
        .expect(200);
    }
  });

  it('takes an employee pontaj and counts its hours, as a row of its own', async () => {
    const before = await request(app.getHttpServer())
      .get('/timesheets/dashboard-metrics')
      .set(authHeader(adminCookie))
      .expect(200);

    await request(app.getHttpServer())
      .post('/timesheets')
      .set(authHeader(employee2Cookie))
      .send({
        projectId: internalId,
        activityId: FIXTURES.activities.active.id,
        workDate: localTodayWorkDate(),
        durationMinutes: 90,
      })
      .expect(201);

    // An ordinary hidden project still refuses the employee.
    await request(app.getHttpServer())
      .post('/timesheets')
      .set(authHeader(employee2Cookie))
      .send({
        projectId: FIXTURES.projects.notReady.id,
        activityId: FIXTURES.activities.active.id,
        workDate: localTodayWorkDate(),
        durationMinutes: 30,
      })
      .expect(400);

    const after = await request(app.getHttpServer())
      .get('/timesheets/dashboard-metrics')
      .set(authHeader(adminCookie))
      .expect(200);

    // The hours count; the internal project is not one of the jobs in progress.
    expect(after.body.totalMinutes).toBe(before.body.totalMinutes + 90);
    expect(after.body.inProgressProjectCount).toBe(before.body.inProgressProjectCount);

    const summary = await request(app.getHttpServer())
      .get('/timesheets/project-summary')
      .query({ period: 'today' })
      .set(authHeader(adminCookie))
      .expect(200);

    const row = summary.body.projects.find((project: { id: string }) => project.id === internalId);
    expect(row.isInternal).toBe(true);
    expect(row.totalMinutes).toBe(90);
  });

  describe('GET /reports/no-project-hours', () => {
    it('is forbidden for EMPLOYEE', async () => {
      await request(app.getHttpServer())
        .get('/reports/no-project-hours')
        .set(authHeader(employee2Cookie))
        .expect(403);
    });

    it('rejects a window outside the allowed range', async () => {
      for (const months of ['0', '25', '3x']) {
        await request(app.getHttpServer())
          .get('/reports/no-project-hours')
          .query({ months })
          .set(authHeader(adminCookie))
          .expect(400);
      }
    });

    it('adds up the internal hours per activity and month, beside everything logged', async () => {
      // An hour on an ordinary job: part of what was logged, not of the table.
      await request(app.getHttpServer())
        .post('/timesheets')
        .set(authHeader(employee2Cookie))
        .send({
          projectId: FIXTURES.projects.ready.id,
          activityId: FIXTURES.activities.active.id,
          workDate: localTodayWorkDate(),
          durationMinutes: 60,
        })
        .expect(201);

      const response = await request(app.getHttpServer())
        .get('/reports/no-project-hours')
        .query({ months: '3' })
        .set(authHeader(adminCookie))
        .expect(200);
      const { body } = response;

      expect(body.months).toHaveLength(3);
      expect(body.months[2]).toBe(localTodayWorkDate().slice(0, 7));
      expect(body.internalProjectCount).toBe(1);

      // The 90 minutes logged above, in the current month only.
      expect(body.activities).toHaveLength(1);
      expect(body.activities[0]).toMatchObject({
        activityId: FIXTURES.activities.active.id,
        minutesByMonth: [0, 0, 90],
        totalMinutes: 90,
      });
      expect(body.minutesByMonth).toEqual([0, 0, 90]);
      expect(body.totalMinutes).toBe(90);

      expect(body.loggedMinutesByMonth[2]).toBeGreaterThanOrEqual(150);
      expect(body.loggedMinutes).toBeGreaterThanOrEqual(150);
    });
  });

  describe('with a second internal project, on site', () => {
    let siteId: string;

    beforeAll(async () => {
      const created = await request(app.getHttpServer())
        .post('/projects')
        .set(authHeader(adminCookie))
        .send({
          name: 'E2E Service',
          code: 'E2E-SERVICE',
          companyId: FIXTURES.companies.c1.id,
          isInternal: true,
          isOnSite: true,
        })
        .expect(201);
      siteId = created.body.id;
    });

    afterAll(async () => {
      await request(app.getHttpServer()).delete(`/projects/${siteId}`).set(authHeader(adminCookie));
    });

    it('offers both to the employee, each with its own site tick', async () => {
      const available = await request(app.getHttpServer())
        .get('/projects/available')
        .set(authHeader(employee2Cookie))
        .expect(200);
      const byId = new Map(available.body.map((project: { id: string }) => [project.id, project]));

      expect(byId.get(internalId)).toMatchObject({ isInternal: true, isOnSite: false });
      expect(byId.get(siteId)).toMatchObject({ isInternal: true, isOnSite: true });
    });

    it('keeps their hours apart in the report, and adds them up together', async () => {
      await request(app.getHttpServer())
        .post('/timesheets')
        .set(authHeader(employee2Cookie))
        .send({
          projectId: siteId,
          activityId: FIXTURES.activities.active.id,
          workDate: localTodayWorkDate(),
          durationMinutes: 45,
        })
        .expect(201);

      const { body } = await request(app.getHttpServer())
        .get('/reports/no-project-hours')
        .query({ months: '1' })
        .set(authHeader(adminCookie))
        .expect(200);

      expect(body.internalProjectCount).toBe(2);
      expect(body.projects).toMatchObject([
        { projectId: internalId, projectName: 'E2E Internal', minutesByMonth: [90] },
        { projectId: siteId, projectName: 'E2E Service', minutesByMonth: [45] },
      ]);
      expect(body.projects[1].activities).toMatchObject([
        { activityId: FIXTURES.activities.active.id, totalMinutes: 45 },
      ]);
      // The same activity on both projects is one row in the combined figures.
      expect(body.activities).toHaveLength(1);
      expect(body.totalMinutes).toBe(135);
    });
  });

  it('opens its assembly list to the employee, as it does its pontaj', async () => {
    await request(app.getHttpServer())
      .get(`/projects/${internalId}/assemblies`)
      .set(authHeader(employee2Cookie))
      .expect(200);

    await request(app.getHttpServer())
      .get(`/projects/${FIXTURES.projects.notReady.id}/assemblies`)
      .set(authHeader(employee2Cookie))
      .expect(400);
  });

  it('is left out of the active projects report', async () => {
    await request(app.getHttpServer())
      .patch(`/projects/${internalId}`)
      .set(authHeader(adminCookie))
      .send({ status: 'IN_PRODUCTIE' })
      .expect(200);

    const report = await request(app.getHttpServer())
      .get('/reports/active-projects')
      .set(authHeader(adminCookie))
      .expect(200);

    expect(JSON.stringify(report.body)).not.toContain(internalId);
  });

  it('keeps where an activity is offered, workshop only by default', async () => {
    const created = await request(app.getHttpServer())
      .post('/activities')
      .set(authHeader(adminCookie))
      .send({ name: 'E2E Transit' })
      .expect(201);

    expect(created.body).toMatchObject({
      showInWorkshop: true,
      showOnSite: false,
      showWithoutProject: false,
    });

    const updated = await request(app.getHttpServer())
      .patch(`/activities/${created.body.id}`)
      .set(authHeader(adminCookie))
      .send({ showInWorkshop: false, showOnSite: true, showWithoutProject: true })
      .expect(200);

    expect(updated.body).toMatchObject({
      showInWorkshop: false,
      showOnSite: true,
      showWithoutProject: true,
    });

    // The employee's list carries the flags the phone filters by.
    const listed = await request(app.getHttpServer())
      .get('/activities')
      .set(authHeader(employee2Cookie))
      .expect(200);
    const transit = listed.body.find((activity: { id: string }) => activity.id === created.body.id);
    expect(transit.showOnSite).toBe(true);
  });
});
