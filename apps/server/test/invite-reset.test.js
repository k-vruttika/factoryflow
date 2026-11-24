import request from 'supertest';
import { authResponseSchema, inviteInfoSchema } from '@factoryflow/shared';
import { AuditLog, Invite, PasswordReset, User } from '../src/models/index.js';
import {
  TEST_PASSWORD,
  bearer,
  buildTestContext,
  connectTestDb,
  cookieHeader,
  createPlant,
  createUser,
  disconnectTestDb,
  login,
  refreshCookieFrom,
} from './helpers.js';

const { app, mailer } = buildTestContext();
const NEW_PASSWORD = 'Brand-new-pass-7';

beforeAll(connectTestDb);
afterAll(disconnectTestDb);

const tokenFrom = (link) => new URL(link).searchParams.get('token');

async function adminToken() {
  const plant = await createPlant();
  const admin = await createUser({ role: 'admin', plant });
  return { plant, admin, token: (await login(app, admin)).token };
}

async function invite(token, body) {
  return request(app).post('/api/v1/auth/invite').set(bearer(token)).send(body);
}

describe('invite by email', () => {
  test('admin invites, the invitee opens the link, sets a password and is signed in', async () => {
    const { plant, token } = await adminToken();
    const res = await invite(token, {
      email: 'New.Person@Test.local',
      name: 'New Person',
      role: 'qcInspector',
      plantId: String(plant._id),
    });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: 'new.person@test.local', status: 'invited' });
    expect(res.body.emailSent).toBe(true);

    const mail = mailer.last('invite');
    expect(mail.to).toBe('new.person@test.local');
    expect(mail.link).toMatch(/^http:\/\/localhost:5173\/accept-invite\?token=/);
    expect(mail.text).toContain(mail.link);
    const inviteToken = tokenFrom(mail.link);

    // Only the hash is stored
    const stored = await Invite.findOne({ email: 'new.person@test.local' }).lean();
    expect(stored.tokenHash).not.toBe(inviteToken);

    const info = await request(app).get(`/api/v1/auth/invites/${inviteToken}`);
    expect(info.status).toBe(200);
    expect(inviteInfoSchema.parse(info.body)).toMatchObject({
      name: 'New Person',
      role: 'qcInspector',
      plantName: plant.name,
    });

    const accept = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: inviteToken, password: NEW_PASSWORD });
    expect(accept.status).toBe(201);
    expect(authResponseSchema.parse(accept.body).user.status).toBe('active');
    expect(refreshCookieFrom(accept)).toBeTruthy();

    await login(app, { email: 'new.person@test.local' }, NEW_PASSWORD);

    const actions = await AuditLog.find({ entityId: res.body.user.id }).distinct('action');
    expect(actions.sort()).toEqual(['user.activate', 'user.invite']);
  });

  test('an invite link works only once', async () => {
    const { plant, token } = await adminToken();
    await invite(token, {
      email: 'once@test.local',
      name: 'Once',
      role: 'operator',
      plantId: String(plant._id),
    });
    const inviteToken = tokenFrom(mailer.last('invite').link);
    const body = { token: inviteToken, password: NEW_PASSWORD };
    expect((await request(app).post('/api/v1/auth/accept-invite').send(body)).status).toBe(201);
    const again = await request(app).post('/api/v1/auth/accept-invite').send(body);
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('INVALID_TOKEN');
    expect((await request(app).get(`/api/v1/auth/invites/${inviteToken}`)).status).toBe(400);
  });

  test('an expired invite is rejected', async () => {
    const { plant, token } = await adminToken();
    await invite(token, {
      email: 'late@test.local',
      name: 'Late',
      role: 'operator',
      plantId: String(plant._id),
    });
    const inviteToken = tokenFrom(mailer.last('invite').link);
    await Invite.updateMany({ email: 'late@test.local' }, { expiresAt: new Date(Date.now() - 1) });
    const res = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: inviteToken, password: NEW_PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  test('re-inviting a pending user replaces the old link', async () => {
    const { plant, token } = await adminToken();
    const body = {
      email: 'again@test.local',
      name: 'Again',
      role: 'operator',
      plantId: String(plant._id),
    };
    await invite(token, body);
    const oldToken = tokenFrom(mailer.last('invite').link);
    const second = await invite(token, { ...body, role: 'maintenanceTech' });
    expect(second.status).toBe(201);
    expect(second.body.user.role).toBe('maintenanceTech');
    const newToken = tokenFrom(mailer.last('invite').link);

    expect((await request(app).get(`/api/v1/auth/invites/${oldToken}`)).status).toBe(400);
    expect((await request(app).get(`/api/v1/auth/invites/${newToken}`)).status).toBe(200);
    expect(await User.countDocuments({ email: 'again@test.local' })).toBe(1);
  });

  test('inviting an existing active user is a 409', async () => {
    const { plant, token } = await adminToken();
    const existing = await createUser({ plant });
    const res = await invite(token, {
      email: existing.email,
      name: 'Dup',
      role: 'operator',
      plantId: String(plant._id),
    });
    expect(res.status).toBe(409);
  });

  test('only admins can invite', async () => {
    const manager = await createUser({ role: 'plantManager' });
    const { token } = await login(app, manager);
    const res = await invite(token, {
      email: 'x@test.local',
      name: 'X',
      role: 'operator',
      plantId: String(manager.plantId),
    });
    expect(res.status).toBe(403);
  });

  test('accepting validates the password policy', async () => {
    const { plant, token } = await adminToken();
    await invite(token, {
      email: 'weak@test.local',
      name: 'Weak',
      role: 'operator',
      plantId: String(plant._id),
    });
    const res = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: tokenFrom(mailer.last('invite').link), password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('forgot and reset password', () => {
  test('full flow: email link, new password works, old one does not, all sessions end', async () => {
    const user = await createUser();
    const session = await login(app, user);

    const forgot = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: user.email });
    expect(forgot.status).toBe(202);
    const mail = mailer.last('reset');
    expect(mail.to).toBe(user.email);
    expect(mail.link).toMatch(/\/reset-password\?token=/);

    const reset = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: tokenFrom(mail.link), password: NEW_PASSWORD });
    expect(reset.status).toBe(204);

    await expect(login(app, user)).rejects.toThrow(/401/);
    await login(app, user, NEW_PASSWORD);
    // The session that existed before the reset is gone
    expect((await request(app).get('/api/v1/auth/me').set(bearer(session.token))).status).toBe(401);
    const refreshed = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookieHeader(session.cookie));
    expect(refreshed.status).toBe(401);
    expect(
      await AuditLog.exists({ action: 'user.passwordReset', entityId: user._id }),
    ).toBeTruthy();
  });

  test('unknown emails get the same 202 and no email is sent', async () => {
    const before = mailer.sent.length;
    const res = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'nobody@test.local' });
    expect(res.status).toBe(202);
    expect(mailer.sent.length).toBe(before);
  });

  test('a reset token works only once', async () => {
    const user = await createUser();
    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    const resetToken = tokenFrom(mailer.last('reset').link);
    const body = { token: resetToken, password: NEW_PASSWORD };
    expect((await request(app).post('/api/v1/auth/reset-password').send(body)).status).toBe(204);
    const again = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ ...body, password: 'Another-pass-99' });
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('INVALID_TOKEN');
  });

  test('an expired reset token is rejected', async () => {
    const user = await createUser();
    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    const resetToken = tokenFrom(mailer.last('reset').link);
    await PasswordReset.updateMany({ userId: user._id }, { expiresAt: new Date(Date.now() - 1) });
    const res = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: resetToken, password: NEW_PASSWORD });
    expect(res.status).toBe(400);
    await login(app, user, TEST_PASSWORD); // password unchanged
  });

  test('a newer reset request invalidates the older link', async () => {
    const user = await createUser();
    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    const first = tokenFrom(mailer.last('reset').link);
    await request(app).post('/api/v1/auth/forgot-password').send({ email: user.email });
    const res = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: first, password: NEW_PASSWORD });
    expect(res.status).toBe(400);
  });
});
