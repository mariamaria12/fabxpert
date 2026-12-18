import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './helpers/app';
import { authHeader, login } from './helpers/auth';
import { getTestPrisma } from './helpers/database';
import { FIXTURES, E2E_PASSWORD } from './helpers/fixtures';

describe('Leave calendar poll preview (e2e)', () => {
  const personId = FIXTURES.persons.employee1.id;
  let app: INestApplication;
  let adminCookie: string;
  let employeeCookie: string;
  let pollId: string;

  const preview = async (extra = '') => {
    const response = await request(app.getHttpServer())
      .get(
        `/polls/leave-calendar-preview?personId=${personId}&from=2031-03-03&to=2031-03-21${extra}`,
      )
      .set(authHeader(adminCookie));
    expect(response.status).toBe(200);
    return response.body.requests as { startDate: string; fromThisPoll: boolean }[];
  };

  beforeAll(async () => {
    app = await createTestApp();
    adminCookie = (await login(app, FIXTURES.users.admin.email, E2E_PASSWORD)).cookieHeader;
    employeeCookie = (await login(app, FIXTURES.users.employee1.email, E2E_PASSWORD))
      .cookieHeader;

    const prisma = getTestPrisma();
    await prisma.leaveRequest.deleteMany({
      where: { personId, startDate: { gte: new Date(2031, 2, 1), lte: new Date(2031, 2, 31) } },
    });

    const created = await request(app.getHttpServer())
      .post('/polls')
      .set(authHeader(adminCookie))
      .send({
        kind: 'LEAVE_CALENDAR',
        title: 'E2E preview calendar',
        calendarStartsOn: '2031-03-03',
        calendarEndsOn: '2031-03-21',
      });
    expect(created.status).toBe(201);
    pollId = created.body.id;

    const published = await request(app.getHttpServer())
      .post(`/polls/${pollId}/publish`)
      .set(authHeader(adminCookie));
    expect(published.status).toBe(200);

    const answered = await request(app.getHttpServer())
      .put(`/polls/${pollId}/leave-days`)
      .set(authHeader(employeeCookie))
      .send({ days: ['2031-03-10', '2031-03-11'] });
    expect(answered.status).toBe(200);
  });

  afterAll(async () => {
    const prisma = getTestPrisma();
    await prisma.leaveRequest.deleteMany({ where: { pollId } });
    await prisma.notification.deleteMany({ where: { pollId } });
    await prisma.poll.deleteMany({ where: { id: pollId } });
    await app.close();
  });

  it("shows the person's answer as theirs when the saved poll is named", async () => {
    const requests = await preview(`&pollId=${pollId}`);
    expect(requests).toHaveLength(1);
    expect(requests[0].fromThisPoll).toBe(true);
  });

  it('shows the same days as other leave for a poll not saved yet', async () => {
    const requests = await preview();
    expect(requests).toHaveLength(1);
    expect(requests[0].fromThisPoll).toBe(false);
  });
});
