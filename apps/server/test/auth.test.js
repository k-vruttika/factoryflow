import request from 'supertest';
import jwt from 'jsonwebtoken';
import { authResponseSchema, errorResponseSchema, sessionSchema } from '@factoryflow/shared';
import { AuditLog, RefreshToken, User } from '../src/models/index.js';
import { REFRESH_COOKIE } from '../src/services/sessions.js';
import {
  TEST_PASSWORD,
  bearer,
  buildTestContext,
  connectTestDb,
  cookieHeader,
  createUser,
  disconnectTestDb,
  login,
  refreshCookieFrom,
} from './helpers.js';

const { app, config } = buildTestContext();

beforeAll(connectTestDb);
afterAll(disconnectTestDb);

const refresh = (cookie) =>
  request(app).post('/api/v1/auth/refresh').set('Cookie', cookieHeader(cookie));

describe('login', () => {
  test('returns an access token and user, and sets an httpOnly SameSite refresh cookie', async () => {
    const user = await createUser({ role: 'plantManager' });
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: user.email.toUpperCase(), password: TEST_PASSWORD });

    expect(res.status).toBe(200);
    const body = authResponseSchema.parse(res.body);
    expect(body.user).toMatchObject({ email: user.email, role: 'plantManager', status: 'active' });
    expect(body.user).not.toHaveProperty('passwordHash');
    expect(body.expiresIn).toBe(15 * 60);

    const claims = jwt.verify(body.accessToken, config.JWT_ACCESS_SECRET);
    expect(claims).toMatchObject({ sub: String(user._id), role: 'plantManager' });
    expect(claims.exp - claims.iat).toBe(15 * 60);

    const cookie = res.headers['set-cookie'].find((c) => c.startsWith(`${REFRESH_COOKIE}=`));
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);

    const stored = await RefreshToken.findOne({ userId: user._id }).lean();
    expect(stored.hash).not.toBe(refreshCookieFrom(res)); // only the hash is stored
    expect((await User.findById(user._id)).lastLoginAt).toBeInstanceOf(Date);
  });

  test('wrong password and unknown email give the same 401', async () => {
    const user = await createUser();
    const wrong = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: 'nope-nope-1' });
    const unknown = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ghost@test.local', password: 'nope-nope-1' });
    for (const res of [wrong, unknown]) {
      expect(res.status).toBe(401);
      expect(errorResponseSchema.parse(res.body).error.code).toBe('INVALID_CREDENTIALS');
    }
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  test('an invited user without a password cannot sign in', async () => {
    const user = await createUser({ status: 'invited', password: null });
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD });
    expect(res.status).toBe(401);
  });

  test('a deactivated user is refused with 403', async () => {
    const user = await createUser({ status: 'deactivated' });
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: TEST_PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  test('validates the body with the shared schema', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'not-an-email' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d) => d.path[0]).sort()).toEqual(['email', 'password']);
  });
});

describe('access token', () => {
  test('GET /auth/me works with a valid token and fails without one', async () => {
    const user = await createUser();
    const { token } = await login(app, user);
    const ok = await request(app).get('/api/v1/auth/me').set(bearer(token));
    expect(ok.status).toBe(200);
    expect(ok.body.user.id).toBe(String(user._id));

    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
    const bad = await request(app).get('/api/v1/auth/me').set(bearer('garbage'));
    expect(bad.status).toBe(401);
  });

  test('an expired access token returns TOKEN_EXPIRED', async () => {
    const user = await createUser();
    const { res } = await login(app, user);
    const claims = jwt.decode(res.body.accessToken);
    const expired = jwt.sign(
      { role: claims.role, plantId: claims.plantId, sid: claims.sid, exp: claims.iat - 10 },
      config.JWT_ACCESS_SECRET,
      { subject: claims.sub, issuer: claims.iss, audience: claims.aud },
    );
    const me = await request(app).get('/api/v1/auth/me').set(bearer(expired));
    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe('TOKEN_EXPIRED');
  });

  test('a token signed with another secret is rejected', async () => {
    const user = await createUser();
    const forged = jwt.sign({ role: 'admin', sid: 'x' }, 'another-secret-another-secret-123', {
      subject: String(user._id),
      issuer: config.JWT_ISSUER,
      audience: 'factoryflow-api',
    });
    expect((await request(app).get('/api/v1/auth/me').set(bearer(forged))).status).toBe(401);
  });

  test('PATCH /auth/me saves the theme preference', async () => {
    const user = await createUser();
    const { token } = await login(app, user);
    const res = await request(app)
      .patch('/api/v1/auth/me')
      .set(bearer(token))
      .send({ themePreference: 'light' });
    expect(res.status).toBe(200);
    expect(res.body.user.themePreference).toBe('light');
    expect((await User.findById(user._id)).themePreference).toBe('light');

    const sneaky = await request(app).patch('/api/v1/auth/me').set(bearer(token)).send({
      role: 'admin',
    });
    expect(sneaky.status).toBe(400);
  });
});

describe('refresh rotation', () => {
  test('each refresh returns a new token and a new cookie, and the old cookie stops working', async () => {
    const user = await createUser();
    const { cookie: first } = await login(app, user);

    const r1 = await refresh(first);
    expect(r1.status).toBe(200);
    authResponseSchema.parse(r1.body);
    const second = refreshCookieFrom(r1);
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);

    const r2 = await refresh(second);
    expect(r2.status).toBe(200);
    const third = refreshCookieFrom(r2);
    expect(third).not.toBe(second);

    // All three tokens are one family (one session)
    const families = await RefreshToken.distinct('family', { userId: user._id });
    expect(families).toHaveLength(1);
    const live = await RefreshToken.countDocuments({ userId: user._id, revokedAt: null });
    expect(live).toBe(1);
  });

  test('refresh without a cookie is 401', async () => {
    const res = await request(app).post('/api/v1/auth/refresh');
    expect(res.status).toBe(401);
  });

  test('an unknown cookie is 401 and the cookie is cleared', async () => {
    const res = await refresh('x'.repeat(43));
    expect(res.status).toBe(401);
    expect(res.headers['set-cookie'].join(';')).toMatch(new RegExp(`${REFRESH_COOKIE}=;`));
  });

  test('an expired refresh token is 401', async () => {
    const user = await createUser();
    const { cookie } = await login(app, user);
    await RefreshToken.updateMany({ userId: user._id }, { expiresAt: new Date(Date.now() - 1) });
    expect((await refresh(cookie)).status).toBe(401);
  });
});

describe('reuse detection', () => {
  test('replaying a rotated token revokes the whole family, including the newest token', async () => {
    const user = await createUser();
    const { cookie: stolen } = await login(app, user);
    const rotated = await refresh(stolen);
    const current = refreshCookieFrom(rotated);
    const currentAccess = rotated.body.accessToken;
    expect((await request(app).get('/api/v1/auth/me').set(bearer(currentAccess))).status).toBe(200);

    // The attacker replays the old token
    const replay = await refresh(stolen);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('TOKEN_REUSED');

    // The legitimate user's newest refresh token is dead too...
    const legit = await refresh(current);
    expect(legit.status).toBe(401);
    // ...and so is their access token, because its session is revoked.
    expect((await request(app).get('/api/v1/auth/me').set(bearer(currentAccess))).status).toBe(401);

    const tokens = await RefreshToken.find({ userId: user._id }).lean();
    expect(tokens.every((t) => t.revokedAt)).toBe(true);
    expect(tokens.some((t) => t.revokedReason === 'reuse')).toBe(true);

    const audit = await AuditLog.findOne({ action: 'auth.refreshTokenReuse', userId: user._id });
    expect(audit).not.toBeNull();
  });

  test('reuse in one session does not touch the user’s other sessions', async () => {
    const user = await createUser();
    const a = await login(app, user);
    const b = await login(app, user);
    await refresh(a.cookie);
    expect((await refresh(a.cookie)).body.error.code).toBe('TOKEN_REUSED');
    expect((await refresh(b.cookie)).status).toBe(200);
  });

  test('two concurrent refreshes with the same token: one wins, the replay kills the family', async () => {
    const user = await createUser();
    const { cookie } = await login(app, user);
    const results = await Promise.all([refresh(cookie), refresh(cookie)]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 401]);
    expect(await RefreshToken.countDocuments({ userId: user._id, revokedAt: null })).toBe(0);
  });
});

describe('logout and sessions', () => {
  test('logout revokes the session and clears the cookie', async () => {
    const user = await createUser();
    const { token, cookie } = await login(app, user);
    const res = await request(app).post('/api/v1/auth/logout').set('Cookie', cookieHeader(cookie));
    expect(res.status).toBe(204);
    expect(res.headers['set-cookie'].join(';')).toMatch(new RegExp(`${REFRESH_COOKIE}=;`));
    expect((await refresh(cookie)).status).toBe(401);
    expect((await request(app).get('/api/v1/auth/me').set(bearer(token))).status).toBe(401);
  });

  test('logout without a cookie still succeeds', async () => {
    expect((await request(app).post('/api/v1/auth/logout')).status).toBe(204);
  });

  test('GET /auth/sessions lists active sessions and marks the current one', async () => {
    const user = await createUser();
    await request(app)
      .post('/api/v1/auth/login')
      .set('User-Agent', 'Phone browser')
      .send({ email: user.email, password: TEST_PASSWORD });
    const { token } = await login(app, user);

    const res = await request(app).get('/api/v1/auth/sessions').set(bearer(token));
    expect(res.status).toBe(200);
    const sessions = res.body.data.map((s) => sessionSchema.parse(s));
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    expect(sessions.map((s) => s.userAgent)).toContain('Phone browser');
  });

  test('DELETE /auth/sessions/:id logs out that device remotely', async () => {
    const user = await createUser();
    const phone = await login(app, user);
    const laptop = await login(app, user);
    const list = await request(app).get('/api/v1/auth/sessions').set(bearer(laptop.token));
    const phoneSession = list.body.data.find((s) => !s.current);

    const del = await request(app)
      .delete(`/api/v1/auth/sessions/${phoneSession.id}`)
      .set(bearer(laptop.token));
    expect(del.status).toBe(204);

    expect((await request(app).get('/api/v1/auth/me').set(bearer(phone.token))).status).toBe(401);
    expect((await refresh(phone.cookie)).status).toBe(401);
    expect((await request(app).get('/api/v1/auth/me').set(bearer(laptop.token))).status).toBe(200);
  });

  test('you cannot end another user’s session', async () => {
    const alice = await createUser();
    const bob = await createUser();
    const a = await login(app, alice);
    const b = await login(app, bob);
    const bobs = await request(app).get('/api/v1/auth/sessions').set(bearer(b.token));
    const res = await request(app)
      .delete(`/api/v1/auth/sessions/${bobs.body.data[0].id}`)
      .set(bearer(a.token));
    expect(res.status).toBe(404);
    expect((await refresh(b.cookie)).status).toBe(200);
  });

  test('DELETE /auth/sessions ends every other session but keeps this one', async () => {
    const user = await createUser();
    const other1 = await login(app, user);
    const other2 = await login(app, user);
    const me = await login(app, user);
    const res = await request(app).delete('/api/v1/auth/sessions').set(bearer(me.token));
    expect(res.status).toBe(204);
    expect((await refresh(other1.cookie)).status).toBe(401);
    expect((await refresh(other2.cookie)).status).toBe(401);
    expect((await request(app).get('/api/v1/auth/me').set(bearer(me.token))).status).toBe(200);
  });
});

describe('rate limiting', () => {
  test('auth routes are limited more strictly than the rest of the API', async () => {
    const { app: strict } = buildTestContext({ AUTH_RATE_LIMIT_MAX: '3' });
    const attempt = () =>
      request(strict).post('/api/v1/auth/login').send({ email: 'x@test.local', password: 'y' });
    for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
    const limited = await attempt();
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(limited.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    // Non-auth routes are not affected by the auth limiter
    expect((await request(strict).get('/api/v1/health')).status).toBe(200);
  });
});
