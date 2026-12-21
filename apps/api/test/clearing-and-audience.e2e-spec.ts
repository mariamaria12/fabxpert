import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './helpers/app';
import { authHeader, login } from './helpers/auth';
import { getTestPrisma } from './helpers/database';
import { FIXTURES, E2E_PASSWORD } from './helpers/fixtures';

/** Edits that empty a field, a revived activity, and who is shown a running poll. */
describe('Clearing fields, reviving activities, poll audience (e2e)', () => {
  let app: INestApplication;
  let adminCookie: string;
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

  it('clears a company tax code and e-mail emptied on edit', async () => {
    const created = await api()
      .post('/companies')
      .set(authHeader(adminCookie))
      .send({ name: `E2E clear ${Date.now()}`, taxCode: 'RO123', email: 'firma@e2e.test' });
    expect(created.status).toBe(201);
    cleanup.push(() => getTestPrisma().company.deleteMany({ where: { id: created.body.id } }));

    const updated = await api()
      .patch(`/companies/${created.body.id}`)
      .set(authHeader(adminCookie))
      .send({ taxCode: '', email: '' });
    expect(updated.status).toBe(200);
    expect(updated.body.taxCode).toBeNull();
    expect(updated.body.email).toBeNull();
  });

  it('takes a person\'s role away and clears their e-mail on edit', async () => {
    const created = await api()
      .post('/persons')
      .set(authHeader(adminCookie))
      .send({
        firstName: 'Clear',
        lastName: 'E2E',
        email: 'persoana@e2e.test',
        employeeRoleId: FIXTURES.employeeRole.id,
      });
    expect(created.status).toBe(201);
    cleanup.push(() => getTestPrisma().person.deleteMany({ where: { id: created.body.id } }));

    const updated = await api()
      .patch(`/persons/${created.body.id}`)
      .set(authHeader(adminCookie))
      .send({ email: '', employeeRoleId: null });
    expect(updated.status).toBe(200);
    expect(updated.body.email).toBeNull();
    expect(updated.body.employeeRoleId).toBeNull();
  });

  it('revives a deleted activity with the assembly step as chosen now', async () => {
    const name = `E2E revive ${Date.now()}`;
    const created = await api()
      .post('/activities')
      .set(authHeader(adminCookie))
      .send({ name, tracksAssemblies: false });
    expect(created.status).toBe(201);
    cleanup.push(() => getTestPrisma().activity.deleteMany({ where: { id: created.body.id } }));

    const removed = await api()
      .delete(`/activities/${created.body.id}`)
      .set(authHeader(adminCookie));
    expect(removed.status).toBe(204);

    const revived = await api()
      .post('/activities')
      .set(authHeader(adminCookie))
      .send({ name, tracksAssemblies: true });
    expect(revived.status).toBe(201);
    expect(revived.body.id).toBe(created.body.id);
    expect(revived.body.tracksAssemblies).toBe(true);
  });

  it('removes an activity colour set to none on edit', async () => {
    const created = await api()
      .post('/activities')
      .set(authHeader(adminCookie))
      .send({ name: `E2E colour ${Date.now()}`, color: '#112233' });
    expect(created.status).toBe(201);
    cleanup.push(() => getTestPrisma().activity.deleteMany({ where: { id: created.body.id } }));

    const updated = await api()
      .patch(`/activities/${created.body.id}`)
      .set(authHeader(adminCookie))
      .send({ color: null });
    expect(updated.status).toBe(200);
    expect(updated.body.color).toBeNull();
  });

  it('saves a person whose role was deleted since, keeping that role', async () => {
    const prisma = getTestPrisma();
    const role = await prisma.employeeRole.create({ data: { name: `E2E gone ${Date.now()}` } });
    cleanup.push(() => prisma.employeeRole.deleteMany({ where: { id: role.id } }));
    const person = await prisma.person.create({
      data: { firstName: 'Rol', lastName: 'Șters', employeeRoleId: role.id },
    });
    cleanup.push(() => prisma.person.deleteMany({ where: { id: person.id } }));
    await prisma.employeeRole.update({ where: { id: role.id }, data: { deletedAt: new Date() } });

    const updated = await api()
      .patch(`/persons/${person.id}`)
      .set(authHeader(adminCookie))
      .send({ phone: '0700000000', employeeRoleId: role.id });
    expect(updated.status).toBe(200);
    expect(updated.body.employeeRoleId).toBe(role.id);
  });

  it('shows a running poll to the audience but not to an external collaborator', async () => {
    const prisma = getTestPrisma();
    const created = await api()
      .post('/polls')
      .set(authHeader(adminCookie))
      .send({ title: 'E2E audience', options: ['Da', 'Nu'] });
    expect(created.status).toBe(201);
    const pollId: string = created.body.id;
    cleanup.push(async () => {
      await prisma.notification.deleteMany({ where: { pollId } });
      await prisma.pollOption.deleteMany({ where: { pollId } });
      await prisma.poll.deleteMany({ where: { id: pollId } });
    });

    const published = await api().post(`/polls/${pollId}/publish`).set(authHeader(adminCookie));
    expect(published.status).toBe(200);

    const externalId = FIXTURES.users.employee2.id;
    await prisma.user.update({ where: { id: externalId }, data: { angajatExtern: true } });
    cleanup.push(() =>
      prisma.user.update({ where: { id: externalId }, data: { angajatExtern: false } }),
    );

    const activeFor = async (email: string) => {
      const cookie = (await login(app, email, E2E_PASSWORD)).cookieHeader;
      const response = await api().get('/polls/active').set(authHeader(cookie));
      expect(response.status).toBe(200);
      return (response.body as { id: string }[]).map((poll) => poll.id);
    };

    expect(await activeFor(FIXTURES.users.employee1.email)).toContain(pollId);
    expect(await activeFor(FIXTURES.users.employee2.email)).not.toContain(pollId);
  });
});
