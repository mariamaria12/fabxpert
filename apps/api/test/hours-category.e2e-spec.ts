import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './helpers/app';
import { authHeader, login } from './helpers/auth';
import { E2E_PASSWORD, FIXTURES } from './helpers/fixtures';

type Category = {
  id: string;
  name: string;
  isActive: boolean;
  fillsDailyNorm: boolean;
  sortOrder: number;
};

/** The admin's list of hours counted apart from ordinary work. */
describe('Hours categories (e2e)', () => {
  let app: INestApplication;
  let adminCookie: string;
  let employeeCookie: string;
  let startingOrder: string[];
  const stamp = Date.now();

  const api = () => request(app.getHttpServer());

  const list = async (includeInactive = false): Promise<Category[]> =>
    (
      await api()
        .get(`/hours-categories${includeInactive ? '?includeInactive=true' : ''}`)
        .set(authHeader(adminCookie))
        .expect(200)
    ).body;

  const create = async (name: string, extra: Record<string, unknown> = {}): Promise<Category> =>
    (
      await api()
        .post('/hours-categories')
        .set(authHeader(adminCookie))
        .send({ name, ...extra })
        .expect(201)
    ).body;

  const remove = (id: string) =>
    api().delete(`/hours-categories/${id}`).set(authHeader(adminCookie));

  beforeAll(async () => {
    app = await createTestApp();
    adminCookie = (await login(app, FIXTURES.users.admin.email, E2E_PASSWORD)).cookieHeader;
    employeeCookie = (
      await login(app, FIXTURES.users.employee2.email, E2E_PASSWORD)
    ).cookieHeader;
    startingOrder = (await list(true)).map((category) => category.id);
  });

  afterAll(async () => {
    // Other files read the two starting categories by name, in their order.
    const left = new Set((await list(true)).map((category) => category.id));
    if (startingOrder.every((id) => left.has(id)) && left.size === startingOrder.length) {
      await api()
        .put('/hours-categories/order')
        .set(authHeader(adminCookie))
        .send({ ids: startingOrder })
        .expect(200);
    }
    await app.close();
  });

  it('starts with the driver and the passenger, both filling the norm, the driver first', async () => {
    const categories = await list();
    const names = categories.map((category) => category.name);

    expect(names.indexOf('Tranzit șofer')).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('Tranzit șofer')).toBeLessThan(names.indexOf('Tranzit pasager'));
    for (const name of ['Tranzit șofer', 'Tranzit pasager']) {
      expect(categories.find((category) => category.name === name)).toMatchObject({
        fillsDailyNorm: true,
        isActive: true,
      });
    }
  });

  it('is the admin\'s alone', async () => {
    await api().get('/hours-categories').set(authHeader(employeeCookie)).expect(403);
    await api()
      .post('/hours-categories')
      .set(authHeader(employeeCookie))
      .send({ name: `E2E not allowed ${stamp}` })
      .expect(403);
    await api()
      .put('/hours-categories/order')
      .set(authHeader(employeeCookie))
      .send({ ids: startingOrder })
      .expect(403);
    await api().get('/hours-categories').expect(401);
  });

  it('adds a category at the end, outside the norm unless told otherwise', async () => {
    const before = await list(true);
    const created = await create(`E2E night ${stamp}`);

    expect(created.fillsDailyNorm).toBe(false);
    expect(created.isActive).toBe(true);
    expect(created.sortOrder).toBeGreaterThan(Math.max(...before.map((c) => c.sortOrder)));

    const after = await list();
    expect(after[after.length - 1].id).toBe(created.id);

    await api()
      .post('/hours-categories')
      .set(authHeader(adminCookie))
      .send({ name: `E2E night ${stamp}` })
      .expect(409);
    await api().post('/hours-categories').set(authHeader(adminCookie)).send({ name: ' ' }).expect(400);

    await remove(created.id).expect(204);
  });

  it('changes a category, and hides an inactive one from the usual list', async () => {
    const created = await create(`E2E crane ${stamp}`);

    const updated = (
      await api()
        .patch(`/hours-categories/${created.id}`)
        .set(authHeader(adminCookie))
        .send({ name: `E2E crane renamed ${stamp}`, fillsDailyNorm: true, isActive: false })
        .expect(200)
    ).body as Category;
    expect(updated).toMatchObject({
      name: `E2E crane renamed ${stamp}`,
      fillsDailyNorm: true,
      isActive: false,
      sortOrder: created.sortOrder,
    });

    expect((await list()).some((category) => category.id === created.id)).toBe(false);
    expect((await list(true)).some((category) => category.id === created.id)).toBe(true);

    await remove(created.id).expect(204);
    await api()
      .patch(`/hours-categories/${created.id}`)
      .set(authHeader(adminCookie))
      .send({ name: 'E2E gone' })
      .expect(404);
  });

  it('saves the order of the whole list, and nothing less', async () => {
    const extra = await create(`E2E first ${stamp}`, { fillsDailyNorm: true });
    const ids = [extra.id, ...startingOrder];

    const reordered = (
      await api()
        .put('/hours-categories/order')
        .set(authHeader(adminCookie))
        .send({ ids })
        .expect(200)
    ).body as Category[];
    expect(reordered.map((category) => category.id)).toEqual(ids);
    expect((await list(true)).map((category) => category.id)).toEqual(ids);

    const put = (body: unknown) =>
      api().put('/hours-categories/order').set(authHeader(adminCookie)).send(body as object);
    // One missing, one named twice, one that does not exist, none at all.
    await put({ ids: startingOrder }).expect(400);
    await put({ ids: [...ids, extra.id] }).expect(400);
    await put({ ids: [...startingOrder, '00000000-0000-4000-8000-00000000dead'] }).expect(400);
    await put({ ids: [] }).expect(400);
    expect((await list(true)).map((category) => category.id)).toEqual(ids);

    await remove(extra.id).expect(204);
    expect((await list(true)).map((category) => category.id)).toEqual(startingOrder);
  });

  it('cannot be deleted while an activity is counted under it', async () => {
    const category = await create(`E2E in use ${stamp}`);
    const activity = (
      await api()
        .post('/activities')
        .set(authHeader(adminCookie))
        .send({ name: `E2E counted apart ${stamp}`, hoursCategoryId: category.id })
        .expect(201)
    ).body as { id: string; name: string };

    const refused = await remove(category.id).expect(409);
    expect(refused.body.message).toContain(activity.name);
    expect((await list()).some((entry) => entry.id === category.id)).toBe(true);

    // Making it inactive is always allowed: the activity keeps its category.
    await api()
      .patch(`/hours-categories/${category.id}`)
      .set(authHeader(adminCookie))
      .send({ isActive: false })
      .expect(200);
    const kept = (
      await api().get(`/activities/${activity.id}`).set(authHeader(adminCookie)).expect(200)
    ).body as { hoursCategoryId: string | null };
    expect(kept.hoursCategoryId).toBe(category.id);

    await api()
      .patch(`/activities/${activity.id}`)
      .set(authHeader(adminCookie))
      .send({ hoursCategoryId: null })
      .expect(200);
    await remove(category.id).expect(204);
    expect((await list(true)).some((entry) => entry.id === category.id)).toBe(false);

    // A deleted activity does not hold a category either.
    const second = await create(`E2E held by deleted ${stamp}`);
    await api()
      .patch(`/activities/${activity.id}`)
      .set(authHeader(adminCookie))
      .send({ hoursCategoryId: second.id })
      .expect(200);
    await api().delete(`/activities/${activity.id}`).set(authHeader(adminCookie)).expect(204);
    await remove(second.id).expect(204);
  });

  it('gives a deleted category\'s name to whoever asks for it next', async () => {
    const name = `E2E reused ${stamp}`;
    const gone = await create(name, { fillsDailyNorm: true });
    await remove(gone.id).expect(204);

    // Created again: the same row comes back, as the form says and at the end.
    const revived = await create(name);
    expect(revived.id).toBe(gone.id);
    expect(revived.fillsDailyNorm).toBe(false);
    const all = await list(true);
    expect(all[all.length - 1].id).toBe(revived.id);
    await remove(revived.id).expect(204);

    // Renamed onto: the live row takes the name and the deleted one steps aside.
    const live = await create(`${name} nou`);
    const renamed = await api()
      .patch(`/hours-categories/${live.id}`)
      .set(authHeader(adminCookie))
      .send({ name })
      .expect(200);
    expect(renamed.body.name).toBe(name);
    await remove(live.id).expect(204);
  });
});
