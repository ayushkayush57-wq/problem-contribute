import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { bootApp } from './helpers';

// Own file (own app, fresh throttle counters): once a client is blocked the throttler keeps it blocked for the window.
describe('E4 eligibility rate limits (e2e)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    process.env.THROTTLE_ELIGIBILITY_PER_MINUTE = '3';
    process.env.THROTTLE_ELIGIBILITY_READ_PER_MINUTE = '4';
    ({ app } = await bootApp());
  });
  afterAll(async () => {
    process.env.THROTTLE_ELIGIBILITY_PER_MINUTE = '100000';
    process.env.THROTTLE_ELIGIBILITY_READ_PER_MINUTE = '100000';
    await app.close();
  });

  it('POST /eligibility allows the configured number of calls per minute, then answers 429', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 5; i++)
      codes.push((await request(app.getHttpServer()).post('/api/v1/eligibility').send({})).status);
    expect(codes.slice(0, 3)).toEqual([400, 400, 400]); // counted even when the body is invalid
    expect(codes.slice(3)).toEqual([429, 429]);
  });

  it('GET /eligibility/:id is limited too, so ids cannot be probed', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 6; i++)
      codes.push(
        (await request(app.getHttpServer()).get('/api/v1/eligibility/elg_aaaaaaaaaaaaaa')).status,
      );
    expect(codes.slice(0, 4)).toEqual([404, 404, 404, 404]);
    expect(codes.slice(4)).toEqual([429, 429]);
  });
});
