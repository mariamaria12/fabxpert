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

type OfferedProject = {
  id: string;
  isInternal: boolean;
  readyForExecution: boolean;
  isOnSite: boolean;
};

describe('Site projects and the hours category of an activity (e2e)', () => {
  let app: INestApplication;
  let adminCookie: string;
  let employee2Cookie: string;
  let siteProjectId: string;
  let internalId: string;
  let driverActivityId: string;
  let driverCategoryId: string;
  let passengerCategoryId: string;

  const offeredTo = async (cookie: string): Promise<OfferedProject[]> =>
    (
      await request(app.getHttpServer())
        .get('/projects/available')
        .set(authHeader(cookie))
        .expect(200)
    ).body;

  beforeAll(async () => {
    app = await createTestApp();
    adminCookie = (await login(app, FIXTURES.users.admin.email, E2E_PASSWORD)).cookieHeader;
    employee2Cookie = (
      await login(app, FIXTURES.users.employee2.email, E2E_PASSWORD)
    ).cookieHeader;

    // Being mounted, and no longer in the workshop.
    const site = await request(app.getHttpServer())
      .post('/projects')
      .set(authHeader(adminCookie))
      .send({
        name: 'E2E On Site',
        code: 'E2E-ONSITE',
        companyId: FIXTURES.companies.c1.id,
        readyForExecution: false,
        isOnSite: true,
      })
      .expect(201);
    siteProjectId = site.body.id;

    const internal = await request(app.getHttpServer())
      .post('/projects')
      .set(authHeader(adminCookie))
      .send({
        name: 'E2E Internal For Sites',
        code: 'E2E-SITE-INTERNAL',
        companyId: FIXTURES.companies.c1.id,
        isInternal: true,
      })
      .expect(201);
    internalId = internal.body.id;

    // The two categories the migration starts every installation with.
    const categories = (
      await request(app.getHttpServer())
        .get('/hours-categories')
        .set(authHeader(adminCookie))
        .expect(200)
    ).body as { id: string; name: string }[];
    const idOf = (name: string) => {
      const category = categories.find((entry) => entry.name === name);
      if (!category) {
        throw new Error(`Hours category "${name}" is missing`);
      }
      return category.id;
    };
    driverCategoryId = idOf('Tranzit șofer');
    passengerCategoryId = idOf('Tranzit pasager');
  });

  afterAll(async () => {
    await app.close();
  });

  describe('the hours category of an activity', () => {
    it('is ordinary work unless the activity says otherwise', async () => {
      const created = await request(app.getHttpServer())
        .post('/activities')
        .set(authHeader(adminCookie))
        .send({ name: 'E2E Mounting', showOnSite: true })
        .expect(201);

      expect(created.body.hoursCategoryId).toBeNull();
    });

    it('keeps a category and lets it be changed', async () => {
      const created = await request(app.getHttpServer())
        .post('/activities')
        .set(authHeader(adminCookie))
        .send({
          name: 'E2E Driver In Transit',
          showInWorkshop: false,
          showOnSite: true,
          hoursCategoryId: driverCategoryId,
        })
        .expect(201);
      driverActivityId = created.body.id;
      expect(created.body.hoursCategoryId).toBe(driverCategoryId);

      const updated = await request(app.getHttpServer())
        .patch(`/activities/${driverActivityId}`)
        .set(authHeader(adminCookie))
        .send({ hoursCategoryId: passengerCategoryId })
        .expect(200);
      expect(updated.body.hoursCategoryId).toBe(passengerCategoryId);

      // An edit that says nothing about the category leaves it alone.
      const renamed = await request(app.getHttpServer())
        .patch(`/activities/${driverActivityId}`)
        .set(authHeader(adminCookie))
        .send({ name: 'E2E Passenger In Transit' })
        .expect(200);
      expect(renamed.body.hoursCategoryId).toBe(passengerCategoryId);

      const listed = await request(app.getHttpServer())
        .get('/activities')
        .set(authHeader(employee2Cookie))
        .expect(200);
      const row = (listed.body as { id: string; hoursCategoryId: string | null }[]).find(
        (activity) => activity.id === driverActivityId,
      );
      expect(row?.hoursCategoryId).toBe(passengerCategoryId);
    });

    it('goes back to ordinary work when the category is cleared', async () => {
      const created = await request(app.getHttpServer())
        .post('/activities')
        .set(authHeader(adminCookie))
        .send({ name: 'E2E Once In Transit', hoursCategoryId: driverCategoryId })
        .expect(201);

      const cleared = await request(app.getHttpServer())
        .patch(`/activities/${created.body.id}`)
        .set(authHeader(adminCookie))
        .send({ hoursCategoryId: null })
        .expect(200);
      expect(cleared.body.hoursCategoryId).toBeNull();
    });

    it('refuses a category that does not exist', async () => {
      await request(app.getHttpServer())
        .post('/activities')
        .set(authHeader(adminCookie))
        .send({
          name: 'E2E Unknown Category',
          hoursCategoryId: '00000000-0000-4000-8000-00000000dead',
        })
        .expect(400);
    });
  });

  describe('a project on site', () => {
    it('is offered to employees though it is not ready for execution', async () => {
      const offered = await offeredTo(employee2Cookie);

      const site = offered.find((project) => project.id === siteProjectId);
      expect(site).toMatchObject({ isOnSite: true, readyForExecution: false, isInternal: false });

      // The workshop project says which list it belongs to as well.
      const ready = offered.find((project) => project.id === FIXTURES.projects.ready.id);
      expect(ready).toMatchObject({ isOnSite: false, readyForExecution: true });

      // Neither in the workshop nor on site: still hidden.
      expect(offered.some((project) => project.id === FIXTURES.projects.notReady.id)).toBe(false);
    });

    it('keeps the roles it is visible for', async () => {
      // A role employee2 does not have.
      await request(app.getHttpServer())
        .patch(`/projects/${siteProjectId}`)
        .set(authHeader(adminCookie))
        .send({ visibleForRoleIds: [FIXTURES.employeeRole.id] })
        .expect(200);

      try {
        const offered = await offeredTo(employee2Cookie);
        expect(offered.some((project) => project.id === siteProjectId)).toBe(false);

        await request(app.getHttpServer())
          .post('/timesheets')
          .set(authHeader(employee2Cookie))
          .send({
            projectId: siteProjectId,
            activityId: FIXTURES.activities.active.id,
            workDate: localTodayWorkDate(),
            durationMinutes: 30,
          })
          .expect(400);
      } finally {
        await request(app.getHttpServer())
          .patch(`/projects/${siteProjectId}`)
          .set(authHeader(adminCookie))
          .send({ visibleForRoleIds: [] })
          .expect(200);
      }
    });

    it('takes an employee pontaj', async () => {
      const created = await request(app.getHttpServer())
        .post('/timesheets')
        .set(authHeader(employee2Cookie))
        .send({
          projectId: siteProjectId,
          activityId: driverActivityId,
          workDate: localTodayWorkDate(),
          durationMinutes: 120,
        })
        .expect(201);

      expect(created.body.project.id).toBe(siteProjectId);
      expect(created.body.activity.id).toBe(driverActivityId);
    });

    it('opens its assembly list to the employee, as it does its pontaj', async () => {
      await request(app.getHttpServer())
        .get(`/projects/${siteProjectId}/assemblies`)
        .set(authHeader(employee2Cookie))
        .expect(200);
    });

    it('is what the project list narrows to with onSite', async () => {
      const list = (onSite: string) =>
        request(app.getHttpServer())
          .get('/projects')
          .query({ pageSize: 100, onSite })
          .set(authHeader(adminCookie));

      const onSite: { id: string; isOnSite: boolean }[] = (await list('true').expect(200)).body
        .data;
      expect(onSite.map((project) => project.id)).toEqual([siteProjectId]);
      expect(onSite[0].isOnSite).toBe(true);

      const elsewhere: { id: string }[] = (await list('false').expect(200)).body.data;
      expect(elsewhere.some((project) => project.id === siteProjectId)).toBe(false);
      expect(elsewhere.some((project) => project.id === FIXTURES.projects.ready.id)).toBe(true);

      await list('maybe').expect(400);
    });

    it('leaves the phones once it is taken off the site', async () => {
      const updated = await request(app.getHttpServer())
        .patch(`/projects/${siteProjectId}`)
        .set(authHeader(adminCookie))
        .send({ isOnSite: false })
        .expect(200);
      expect(updated.body.isOnSite).toBe(false);

      const offered = await offeredTo(employee2Cookie);
      expect(offered.some((project) => project.id === siteProjectId)).toBe(false);

      await request(app.getHttpServer())
        .post('/timesheets')
        .set(authHeader(employee2Cookie))
        .send({
          projectId: siteProjectId,
          activityId: driverActivityId,
          workDate: localTodayWorkDate(),
          durationMinutes: 30,
        })
        .expect(400);
    });

    it('is not put on site or taken off it by pinning or a status change', async () => {
      await request(app.getHttpServer())
        .patch(`/projects/${siteProjectId}`)
        .set(authHeader(adminCookie))
        .send({ isOnSite: true })
        .expect(200);

      // Closing the job clears "gata de execuție"; the mounting goes on.
      const closed = await request(app.getHttpServer())
        .patch(`/projects/${siteProjectId}`)
        .set(authHeader(adminCookie))
        .send({ status: 'FINALIZAT' })
        .expect(200);
      expect(closed.body.isOnSite).toBe(true);
      expect(closed.body.readyForExecution).toBe(false);

      const offered = await offeredTo(employee2Cookie);
      expect(offered.some((project) => project.id === siteProjectId)).toBe(true);
    });
  });

  describe('"Alt șantier"', () => {
    it('takes a site activity on the internal project', async () => {
      const created = await request(app.getHttpServer())
        .post('/timesheets')
        .set(authHeader(employee2Cookie))
        .send({
          projectId: internalId,
          activityId: driverActivityId,
          workDate: localTodayWorkDate(),
          durationMinutes: 60,
          notes: 'Hala veche, Cluj',
        })
        .expect(201);

      expect(created.body.project.id).toBe(internalId);
      expect(created.body.notes).toBe('Hala veche, Cluj');
    });

    it('shows on the hours-without-a-project report, under its activity', async () => {
      const report = await request(app.getHttpServer())
        .get('/reports/no-project-hours')
        .query({ months: '1' })
        .set(authHeader(adminCookie))
        .expect(200);

      const row = (
        report.body.activities as { activityId: string; totalMinutes: number }[]
      ).find((activity) => activity.activityId === driverActivityId);
      // The two hours logged on the site's own project are not part of it.
      expect(row?.totalMinutes).toBe(60);
    });

    it('lets an admin move the pontaj to the project once it exists', async () => {
      const mine = await request(app.getHttpServer())
        .get('/timesheets')
        .query({ projectId: internalId, pageSize: 10 })
        .set(authHeader(adminCookie))
        .expect(200);
      const pontaj = (mine.body.data as { id: string; project: { id: string } }[]).find(
        (entry) => entry.project.id === internalId,
      );
      expect(pontaj).toBeDefined();

      const moved = await request(app.getHttpServer())
        .patch(`/timesheets/${pontaj?.id}`)
        .set(authHeader(adminCookie))
        .send({ projectId: siteProjectId })
        .expect(200);

      expect(moved.body.project.id).toBe(siteProjectId);
      expect(moved.body.durationMinutes).toBe(60);
      expect(moved.body.notes).toBe('Hala veche, Cluj');
    });
  });
});
