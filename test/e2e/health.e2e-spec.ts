import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { configureApp } from '../../src/setup';

describe('health (e2e)', () => {
  let app: INestApplication;
  const prisma = { ping: jest.fn(), $disconnect: jest.fn() };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = mod.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('live returns ok and a request id', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(res.headers['x-request-id']).toBeDefined();
  });

  it('ready ok when DB reachable', async () => {
    prisma.ping.mockResolvedValueOnce(undefined);
    await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
  });

  it('ready 503 without leaking detail when DB down', async () => {
    prisma.ping.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.5:5432'));
    const res = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(503);
    expect(JSON.stringify(res.body)).not.toContain('ECONNREFUSED');
    expect(res.body.status).toBe(503);
  });

  it('unknown route gives problem body', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/nope').expect(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });
});
