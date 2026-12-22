import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DELETED_PROJECT_CODE_MESSAGE } from '@fabxpert/shared';
import { createTestApp } from './helpers/app';
import { authHeader, login } from './helpers/auth';
import { getTestPrisma } from './helpers/database';
import { FIXTURES, E2E_PASSWORD } from './helpers/fixtures';

/** What happens to the names, codes and e-mails a deleted row still holds. */
describe('Names held by deleted rows (e2e)', () => {
  let app: INestApplication;
  let adminCookie: string;
  const stamp = Date.now();
  const cleanup: (() => Promise<unknown>)[] = [];

  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    adminCookie = (await login(app, FIXTURES.users.admin.email, E2E_PASSWORD)).cookieHeader;
  });

  afterAll(async () => {
    for (const step of cleanup.reverse()) {
      await step();
    }
    await app.close();
  });

  async function createPerson(lastName: string): Promise<string> {
    const prisma = getTestPrisma();
    const person = await prisma.person.create({ data: { firstName: 'Nume', lastName } });
    cleanup.push(async () => {
      await prisma.user.deleteMany({ where: { personId: person.id } });
      await prisma.person.deleteMany({ where: { id: person.id } });
    });
    return person.id;
  }

  function createUser(personId: string, email: string) {
    return api()
      .post('/users')
      .set(authHeader(adminCookie))
      .send({ email, password: 'Parola-noua-1', role: 'EMPLOYEE', personId });
  }

  it('gives a person their deleted account back when an account is made for them', async () => {
    const personId = await createPerson('Revenit');
    const first = await createUser(personId, `vechi-${stamp}@e2e.test`);
    expect(first.status).toBe(201);
    const removed = await api().delete(`/users/${first.body.id}`).set(authHeader(adminCookie));
    expect(removed.status).toBe(204);

    const again = await createUser(personId, `nou-${stamp}@e2e.test`);
    expect(again.status).toBe(201);
    expect(again.body.id).toBe(first.body.id);
    expect(again.body.email).toBe(`nou-${stamp}@e2e.test`);

    const fresh = await login(app, `nou-${stamp}@e2e.test`, 'Parola-noua-1');
    expect(fresh.cookieHeader).toBeTruthy();
  });

  it('refuses login tokens from before the deletion once the account is back', async () => {
    const personId = await createPerson('Sesiune');
    const email = `sesiune-${stamp}@e2e.test`;
    const first = await createUser(personId, email);
    expect(first.status).toBe(201);
    const before = await login(app, email, 'Parola-noua-1');
    await api().get('/auth/me').set(authHeader(before.cookieHeader)).expect(200);

    await api().delete(`/users/${first.body.id}`).set(authHeader(adminCookie)).expect(204);
    // Token times have whole seconds: the account comes back in a later one.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const again = await createUser(personId, email);
    expect(again.body.id).toBe(first.body.id);

    await api().get('/auth/me').set(authHeader(before.cookieHeader)).expect(401);
    const after = await login(app, email, 'Parola-noua-1');
    await api().get('/auth/me').set(authHeader(after.cookieHeader)).expect(200);
  });

  it("lets a new account use the e-mail of someone else's deleted account", async () => {
    const email = `refolosit-${stamp}@e2e.test`;
    const oldOwner = await createPerson('Plecat');
    const first = await createUser(oldOwner, email);
    expect(first.status).toBe(201);
    await api().delete(`/users/${first.body.id}`).set(authHeader(adminCookie)).expect(204);

    const newOwner = await createPerson('Venit');
    const second = await createUser(newOwner, email);
    expect(second.status).toBe(201);
    expect(second.body.id).not.toBe(first.body.id);
  });

  it('names the deleted project when its code is used again', async () => {
    const prisma = getTestPrisma();
    const code = `E2E-DEL-${stamp}`;
    const created = await api()
      .post('/projects')
      .set(authHeader(adminCookie))
      .send({ name: 'Hala veche', code, companyId: FIXTURES.companies.c1.id });
    expect(created.status).toBe(201);
    cleanup.push(() => prisma.project.deleteMany({ where: { id: created.body.id } }));
    await api().delete(`/projects/${created.body.id}`).set(authHeader(adminCookie)).expect(204);

    const again = await api()
      .post('/projects')
      .set(authHeader(adminCookie))
      .send({ name: 'Hala nouă', code, companyId: FIXTURES.companies.c1.id });
    expect(again.status).toBe(409);
    expect(again.body.message).toBe(`${DELETED_PROJECT_CODE_MESSAGE}Hala veche`);
  });

  it('renames a mark onto a deleted one, which steps aside with its history', async () => {
    const prisma = getTestPrisma();
    const project = await api()
      .post('/projects')
      .set(authHeader(adminCookie))
      .send({ name: 'Marcaje', code: `E2E-MARK-${stamp}`, companyId: FIXTURES.companies.c1.id });
    expect(project.status).toBe(201);
    const projectId: string = project.body.id;
    cleanup.push(async () => {
      await prisma.projectAssembly.deleteMany({ where: { projectId } });
      await prisma.project.deleteMany({ where: { id: projectId } });
    });

    const addMark = (name: string) =>
      api()
        .post(`/projects/${projectId}/assemblies`)
        .set(authHeader(adminCookie))
        .send({ name, quantity: 1 });
    const a1 = await addMark('A1');
    const a2 = await addMark('A2');
    expect(a1.status).toBe(201);
    expect(a2.status).toBe(201);
    await api().delete(`/assemblies/${a1.body.id}`).set(authHeader(adminCookie)).expect(204);

    const renamed = await api()
      .patch(`/assemblies/${a2.body.id}`)
      .set(authHeader(adminCookie))
      .send({ name: 'A1' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.name).toBe('A1');

    const old = await prisma.projectAssembly.findUniqueOrThrow({ where: { id: a1.body.id } });
    expect(old.name).toBe('A1 (șters)');
    expect(old.deletedAt).not.toBeNull();
  });

  it.each([
    ['activities', 'activity'],
    ['employee-roles', 'employeeRole'],
  ] as const)('renames a live %s row onto a deleted name', async (route, model) => {
    const prisma = getTestPrisma();
    const name = `E2E nume ${route} ${stamp}`;
    const gone = await api().post(`/${route}`).set(authHeader(adminCookie)).send({ name });
    const live = await api()
      .post(`/${route}`)
      .set(authHeader(adminCookie))
      .send({ name: `${name} nou` });
    expect(gone.status).toBe(201);
    expect(live.status).toBe(201);
    const ids = [gone.body.id, live.body.id];
    cleanup.push(() =>
      model === 'activity'
        ? prisma.activity.deleteMany({ where: { id: { in: ids } } })
        : prisma.employeeRole.deleteMany({ where: { id: { in: ids } } }),
    );
    await api().delete(`/${route}/${gone.body.id}`).set(authHeader(adminCookie)).expect(204);

    const renamed = await api()
      .patch(`/${route}/${live.body.id}`)
      .set(authHeader(adminCookie))
      .send({ name });
    expect(renamed.status).toBe(200);
    expect(renamed.body.name).toBe(name);

    const old =
      model === 'activity'
        ? await prisma.activity.findUniqueOrThrow({ where: { id: gone.body.id } })
        : await prisma.employeeRole.findUniqueOrThrow({ where: { id: gone.body.id } });
    expect(old.name).toBe(`${name} (ștearsă)`);
  });
});
