import 'reflect-metadata';
import { createHmac } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CONFIG, PrismaService } from '@slopslap/backend';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { isSignedByGitHub } from '../src/webhooks/verify-signature.js';

const SECRET = process.env.GITHUB_WEBHOOK_SECRET!;
// The spacing matters: parsing and rewriting this JSON would change its bytes.
const BODY = '{ "action": "removed",  "installation": {"id": 555} }';

function sign(body: string, secret = SECRET): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

describe('NFR-SEC-005: signature', () => {
  const body = Buffer.from(BODY);

  it('accepts the example from the GitHub documentation', () => {
    const signature = 'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17';
    expect(isSignedByGitHub(Buffer.from('Hello, World!'), signature, "It's a Secret to Everybody")).toBe(true);
  });

  it('accepts a body signed with our secret', () => {
    expect(isSignedByGitHub(body, sign(BODY), SECRET)).toBe(true);
  });

  it.each([
    ['a body that changed after signing', sign(BODY.replace('555', '556'))],
    ['a signature made with another secret', sign(BODY, 'another-secret')],
    ['a missing signature', undefined],
    ['an empty signature', ''],
    ['a signature that is too short', 'sha256=abc'],
    ['a signature with characters of more than one byte', 'é'.repeat(sign(BODY).length)],
    ['a signature without its prefix', sign(BODY).slice('sha256='.length)],
  ])('rejects %s', (_name, signature) => {
    expect(isSignedByGitHub(body, signature, SECRET)).toBe(false);
  });
});

describe('POST /webhooks/github', () => {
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
    await prisma.webhookDelivery.deleteMany();
  });

  afterAll(async () => {
    await app.close();
  });

  function deliver(headers: Record<string, string> = {}, body = BODY): request.Test {
    return request(app.getHttpServer())
      .post('/webhooks/github')
      .set({
        'Content-Type': 'application/json',
        'X-GitHub-Delivery': 'delivery-1',
        'X-GitHub-Event': 'ping',
        'X-Hub-Signature-256': sign(BODY),
        ...headers,
      })
      .send(body);
  }

  it('accepts a signed delivery without a session or an origin', async () => {
    const response = await deliver();

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'accepted' });
    expect(await prisma.webhookDelivery.findMany()).toMatchObject([
      { id: 'delivery-1', event: 'ping' },
    ]);
  });

  it('accepts the same delivery only once, even when copies arrive together', async () => {
    const responses = [...(await Promise.all([deliver(), deliver(), deliver()])), await deliver()];

    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    expect(responses.filter(({ body }) => body.status === 'accepted')).toHaveLength(1);
    expect(await prisma.webhookDelivery.count()).toBe(1);
  });

  it('accepts different deliveries of the same content', async () => {
    await deliver();
    await deliver({ 'X-GitHub-Delivery': 'delivery-2' });

    expect(await prisma.webhookDelivery.count()).toBe(2);
  });

  it('NFR-SEC-004: rejects a signature with the previous secret after a rotation', async () => {
    const config = app.get<{ githubWebhookSecret: string }>(CONFIG);
    const previous = config.githubWebhookSecret;
    config.githubWebhookSecret = 'the-new-webhook-secret-is-long-enough';
    try {
      expect((await deliver()).status).toBe(401);
      expect(await prisma.webhookDelivery.count()).toBe(0);
    } finally {
      config.githubWebhookSecret = previous;
    }
    expect((await deliver()).status).toBe(200);
  });

  it('accepts a body larger than the usual 100 kB limit', async () => {
    const large = JSON.stringify({ text: 'x'.repeat(300_000) });

    expect((await deliver({ 'X-Hub-Signature-256': sign(large) }, large)).status).toBe(200);
  });

  it.each<[string, Record<string, string>, string, number]>([
    ['an altered body', {}, BODY.replace('555', '556'), 401],
    ['an invalid signature', { 'X-Hub-Signature-256': 'sha256=abc' }, BODY, 401],
    ['an empty body', {}, '', 401],
    ['a delivery without an ID', { 'X-GitHub-Delivery': '' }, BODY, 400],
    ['a delivery without an event', { 'X-GitHub-Event': '' }, BODY, 400],
    ['a body that is not JSON', { 'X-Hub-Signature-256': sign('payload=1') }, 'payload=1', 400],
    ['a body that is not an object', { 'X-Hub-Signature-256': sign('null') }, 'null', 400],
  ])('records nothing for %s', async (_name, headers, body, status) => {
    expect((await deliver(headers, body)).status).toBe(status);
    expect(await prisma.webhookDelivery.count()).toBe(0);
  });
});
