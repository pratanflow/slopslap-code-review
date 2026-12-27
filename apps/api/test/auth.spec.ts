import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CONFIG, PrismaService } from '@slopslap/backend';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { Auth } from '../src/auth/auth.js';
import { AUTH } from '../src/auth/auth.token.js';
import { loadConfig } from '../src/config/config.js';
import { configureApp } from '../src/configure-app.js';
import { alice, readCookies, returnFromGitHub, signIn, startSignIn, WEB_URL } from './sign-in.js';

let app: INestApplication;
let prisma: PrismaService;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  prisma = app.get(PrismaService);
});

beforeEach(async () => {
  await prisma.user.deleteMany();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await app.close();
});

/** Request a protected resource with the given session cookie. */
function getMe(cookies: string): request.Test {
  return request(app.getHttpServer()).get('/me').set('Cookie', cookies);
}

/** Sign out with the given session cookie. */
function signOut(cookies: string, origin = WEB_URL): request.Test {
  return request(app.getHttpServer())
    .post('/api/auth/sign-out')
    .set('Origin', origin)
    .set('Cookie', cookies);
}

describe('FR-AUTH-001: sign in with GitHub', () => {
  it('starts a session for the GitHub account', async () => {
    const response = await signIn(app, alice);

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe(WEB_URL);
    const me = await getMe(readCookies(response));
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ name: 'alice' });
    expect(await prisma.account.findFirst()).toMatchObject({ providerId: 'github', accountId: '101' });
  });

  it('keeps the same user after a GitHub rename', async () => {
    const before = await getMe(readCookies(await signIn(app, alice)));
    const after = await getMe(readCookies(await signIn(app, { ...alice, login: 'alice-new' })));

    expect(after.body.id).toBe(before.body.id);
  });

  it('leaves the user signed out when they cancel', async () => {
    const { state, cookies } = await startSignIn(app);
    const response = await returnFromGitHub(app, cookies, { error: 'access_denied', state });

    expect(response.headers.location).toBe(`${WEB_URL}/?error=access_denied`);
    expect((await getMe(readCookies(response))).status).toBe(401);
    expect(await prisma.session.count()).toBe(0);
  });

  it('rejects a callback with a forged state', async () => {
    const { cookies } = await startSignIn(app);
    const response = await returnFromGitHub(app, cookies, { code: 'test-code', state: 'forged' });

    expect(response.headers.location).toBe(`${WEB_URL}/?error=state_mismatch`);
    expect(await prisma.session.count()).toBe(0);
  });

  it('does not sign a different GitHub account in to an existing user with the same email', async () => {
    await signIn(app, alice);
    const response = await signIn(app, { ...alice, id: 202, login: 'mallory' });

    expect((await getMe(readCookies(response))).status).toBe(401);
    expect(await prisma.account.count()).toBe(1);
  });
});

describe('FR-AUTH-003: sign out', () => {
  it('rejects a copied session cookie after sign-out', async () => {
    expect.hasAssertions();
    const cookies = readCookies(await signIn(app, alice));
    expect((await getMe(cookies)).status).toBe(200);
    await signOut(cookies);
    expect((await getMe(cookies)).status).toBe(401);
  });

  it('succeeds again when the user is already signed out', async () => {
    const cookies = readCookies(await signIn(app, alice));
    await signOut(cookies);

    expect((await signOut(cookies)).status).toBe(200);
  });
});

describe('NFR-SEC-001: protect authenticated sessions', () => {
  it('rejects a request without a session', async () => {
    expect((await request(app.getHttpServer()).get('/me')).status).toBe(401);
  });

  it('rejects an expired session', async () => {
    const cookies = readCookies(await signIn(app, alice));
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

    expect((await getMe(cookies)).status).toBe(401);
  });

  it('rejects a session token without a valid signature', async () => {
    await signIn(app, alice);
    const { token } = await prisma.session.findFirstOrThrow();

    expect((await getMe(`better-auth.session_token=${token}`)).status).toBe(401);
    expect((await getMe(`better-auth.session_token=${token}.forged`)).status).toBe(401);
  });

  it('rejects a session from before the secret was changed', async () => {
    const cookies = readCookies(await signIn(app, alice));
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(loadConfig({ ...process.env, BETTER_AUTH_SECRET: 'the-new-secret-is-also-long-enough' }))
      .compile();
    const rotated = moduleRef.createNestApplication();
    configureApp(rotated);
    await rotated.init();
    try {
      expect((await request(rotated.getHttpServer()).get('/me').set('Cookie', cookies)).status).toBe(401);
      const renewed = readCookies(await signIn(rotated, alice));
      expect((await request(rotated.getHttpServer()).get('/me').set('Cookie', renewed)).status).toBe(200);
      // The new sign-in stored the tokens again, so the new secret can read them.
      const { id: accountId, userId } = await prisma.account.findFirstOrThrow();
      const { accessToken } = await rotated.get<Auth>(AUTH).api.getAccessToken({ body: { accountId, userId } });
      expect(accessToken).toBe('ghu_test-access-token');
    } finally {
      await rotated.close();
    }
  });

  it('issues a new session token at each sign-in', async () => {
    const first = readCookies(await signIn(app, alice));
    const second = readCookies(await signIn(app, alice));

    expect(second).not.toBe(first);
  });

  it('rejects a forged sign-out from another site', async () => {
    const cookies = readCookies(await signIn(app, alice));

    expect((await signOut(cookies, 'https://evil.example')).status).toBe(403);
    expect((await getMe(cookies)).status).toBe(200);
  });

  it('allows only the dashboard to read responses from a browser', async () => {
    const response = await request(app.getHttpServer()).get('/me').set('Origin', 'https://evil.example');

    expect(response.headers['access-control-allow-origin']).toBe(WEB_URL);
  });
});

describe('NFR-SEC-004: protect integration credentials', () => {
  it('encrypts GitHub tokens in the database', async () => {
    await signIn(app, alice);
    const account = await prisma.account.findFirstOrThrow();

    expect(account.accessToken).toBeTruthy();
    expect(JSON.stringify(account)).not.toMatch(/gh[ur]_test/);
  });

  it.each(['get-access-token', 'refresh-token', 'sign-up/email'])('does not expose %s', async (path) => {
    const cookies = readCookies(await signIn(app, alice));
    const response = await request(app.getHttpServer())
      .post(`/api/auth/${path}`)
      .set('Origin', WEB_URL)
      .set('Cookie', cookies)
      .send({ providerId: 'github' });

    expect(response.status).toBe(404);
  });
});
