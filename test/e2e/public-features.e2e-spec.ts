import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { auth, bootApp, login, makeStaff, resetData } from './helpers';

describe('public features (e2e, real Postgres)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
  });
  const srv = () => app.getHttpServer();
  const admin = async (role = 'super_admin') =>
    (await login(app, (await makeStaff(prisma, [role])).email)).accessToken;

  it('serves the disabled list publicly, changes with the setting, and ignores unknown keys', async () => {
    const t = await admin();
    expect(
      (await request(srv()).get('/api/v1/config/features').expect(200)).body.data.disabled,
    ).toEqual([]);
    await request(srv())
      .put('/api/v1/admin/settings/features.disabled')
      .set(auth(t))
      .send({ value: ['calculators', 'compare'] })
      .expect(200);
    expect(
      (await request(srv()).get('/api/v1/config/features').expect(200)).body.data.disabled,
    ).toEqual(['calculators', 'compare']);
    await request(srv())
      .put('/api/v1/admin/settings/features.disabled')
      .set(auth(t))
      .send({ value: ['not-a-feature'] })
      .expect(400);
  });

  it('lists every feature with its switch, SEO pages and analytics, and shows a gap as a gap', async () => {
    const t = await admin();
    await prisma.seoPage.create({ data: { url: '/calculators/emi', entityType: 'other' } });
    await prisma.analyticsEvent.create({ data: { name: 'calculator_use', props: {} } });
    const inv = (await request(srv()).get('/api/v1/admin/public-features').set(auth(t)).expect(200))
      .body.data as {
      key: string;
      enabled: boolean;
      seoPages: number;
      uses30d: number | null;
      event: string | null;
      copy: unknown;
    }[];
    expect(inv.map((f) => f.key)).toEqual(
      expect.arrayContaining([
        'calculators',
        'eligibility',
        'enquiry',
        'compare',
        'search',
        'credit_score',
        'insurance_quote',
        'glossary',
        'rates',
        'lender_pages',
        'city_pages',
        'complaints',
      ]),
    );
    expect(inv.find((f) => f.key === 'calculators')).toMatchObject({
      enabled: true,
      seoPages: 1,
      uses30d: 1,
      event: 'calculator_use',
    });
    expect(inv.find((f) => f.key === 'glossary')).toMatchObject({
      seoPages: 0,
      uses30d: null,
      event: null,
    }); // no event exists: a gap, not a zero
    expect(inv.find((f) => f.key === 'compare')!.copy).toBeNull();
    const agent = await admin('support_agent'); // resolved first: two supertest calls must not share the server at once
    await request(srv()).get('/api/v1/admin/public-features').set(auth(agent)).expect(403);
  });
});
