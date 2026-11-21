import { ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { APPLY_CONSENT_VERSION } from '../../src/modules/apply/consent';
import {
  ApplyService,
  deviceClass,
  maskEmail,
  maskName,
  withClickParam,
} from '../../src/modules/apply/apply.service';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const env = {
  PUBLIC_BASE_URL: 'https://site.example',
  SITE_NAME: 'Fincaploan',
  PUBLIC_INCLUDE_SAMPLES: true,
} as never;
const pii = {
  // reversible but unreadable, like the real thing: lets a test prove no plaintext reaches the database
  encrypt: (v: string) => `enc:${Buffer.from(v).toString('base64')}`,
  decrypt: (v: string) => Buffer.from(v.replace(/^enc:/, ''), 'base64').toString(),
  blindIndex: (v: string) => `idx(${v.trim().toLowerCase()})`,
};
const audit = { record: jest.fn() };
const PRODUCT = {
  id: 'prod-1',
  slug: 'p1',
  partnerId: 'partner-1',
  partnerApplyUrl: 'https://lender.example/apply?src=fin',
  category: { vertical: 'LOAN' },
};

function make(over: Record<string, unknown> = {}) {
  const prisma = {
    product: {
      findFirst: jest.fn().mockResolvedValue(PRODUCT),
      findUnique: jest.fn().mockResolvedValue({
        partnerApplyUrl: PRODUCT.partnerApplyUrl,
        slug: 'p1',
        category: { vertical: 'LOAN' },
      }),
    },
    applyIdentity: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'id-1' }),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
    },
    applyIntent: { create: jest.fn(), findUnique: jest.fn(), deleteMany: jest.fn() },
    applyClick: { create: jest.fn().mockResolvedValue({}) },
    clickEvent: { findUnique: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn(),
    ...over,
  };
  prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(prisma));
  return { svc: new ApplyService(prisma as never, pii as never, audit as never, env), prisma };
}
const DEV = 'd'.repeat(20);
const ctx = { ip: '1.2.3.4', userAgent: 'Mozilla/5.0 (iPhone) Mobile' };

describe('apply gate', () => {
  it('asks a guest for name and email when the device is unknown', async () => {
    const { svc } = make();
    await expect(svc.createIntent({ slug: 'p1', deviceId: DEV }, null, ctx)).rejects.toMatchObject({
      response: { code: 'GATE_REQUIRED' },
    });
  });

  it('refuses a form submitted against stale consent wording', async () => {
    const { svc } = make();
    await expect(
      svc.createIntent(
        {
          slug: 'p1',
          deviceId: DEV,
          gate: { name: 'A B', email: 'a@b.co' },
          consentVersion: APPLY_CONSENT_VERSION + 1,
        },
        null,
        ctx,
      ),
    ).rejects.toMatchObject({ response: { code: 'CONSENT_CHANGED' } });
  });

  it('stores the exact consent text, version, ip, user agent and product context with the encrypted identity', async () => {
    const { svc, prisma } = make();
    await svc.createIntent(
      {
        slug: 'p1',
        deviceId: DEV,
        gate: { name: ' Asha Verma ', email: 'Asha@Example.com' },
        consentVersion: APPLY_CONSENT_VERSION,
      },
      null,
      ctx,
    );
    const data = prisma.applyIdentity.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      deviceId: DEV,
      nameEncrypted: pii.encrypt('Asha Verma'),
      emailEncrypted: pii.encrypt('asha@example.com'),
      emailHash: 'idx(asha@example.com)',
      consentVersion: APPLY_CONSENT_VERSION,
      consentIp: '1.2.3.4',
      consentUserAgent: 'Mozilla/5.0 (iPhone) Mobile',
      productId: 'prod-1',
      partnerId: 'partner-1',
    });
    expect(data.consentText).toContain('use your name and email to progress this enquiry');
    expect(JSON.stringify(data)).not.toContain('Asha Verma'); // nothing readable at rest
  });

  it('does not ask again on a known device', async () => {
    const { svc, prisma } = make();
    prisma.applyIdentity.findFirst.mockResolvedValue({ id: 'id-9' });
    const r = await svc.createIntent({ slug: 'p1', deviceId: DEV }, null, ctx);
    expect(prisma.applyIdentity.create).not.toHaveBeenCalled();
    expect(prisma.applyIntent.create.mock.calls[0][0].data.identityId).toBe('id-9');
    expect(r.url).toMatch(/^\/api\/v1\/go\/[A-Za-z0-9_-]{40,}$/);
  });

  it('never asks a signed-in customer, and stores only a hash of the token', async () => {
    const { svc, prisma } = make();
    const r = await svc.createIntent({ slug: 'p1' }, 'cust-1', ctx);
    const row = prisma.applyIntent.create.mock.calls[0][0].data;
    expect(row.customerId).toBe('cust-1');
    expect(row.identityId).toBeNull();
    expect(row.tokenHash).toBe(sha(r.token));
    expect(JSON.stringify(row)).not.toContain(r.token);
  });

  it('refuses a product with no provider hand-off', async () => {
    const { svc, prisma } = make();
    prisma.product.findFirst.mockResolvedValue({ ...PRODUCT, partnerApplyUrl: null });
    await expect(svc.createIntent({ slug: 'p1' }, 'cust-1', ctx)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});

describe('the redirect is never blocked by tracking', () => {
  const live = {
    identityId: 'id-1',
    customerId: null,
    productId: 'prod-1',
    partnerId: 'partner-1',
    deviceId: DEV,
    clickRef: null,
    expiresAt: new Date(Date.now() + 60_000),
    identity: { withdrawnAt: null },
  };

  it('redirects with a click id appended even when saving the click fails', async () => {
    const { svc, prisma } = make();
    prisma.applyIntent.findUnique.mockResolvedValue(live);
    prisma.applyClick.create.mockRejectedValue(new Error('db down'));
    const r = await svc.recordClick('tok', ctx);
    expect(r.destination).toMatch(/^https:\/\/lender\.example\/apply\?src=fin&fin_click=apc_/);
  });

  it('sends an expired or unknown token to the site rather than failing', async () => {
    const { svc, prisma } = make();
    prisma.applyIntent.findUnique.mockResolvedValue({
      ...live,
      expiresAt: new Date(Date.now() - 1),
    });
    expect((await svc.recordClick('tok', ctx)).destination).toBeNull();
    prisma.applyIntent.findUnique.mockResolvedValue(null);
    const r = await svc.recordClick('tok', ctx);
    expect(r).toEqual({ destination: null, fallback: 'https://site.example' });
  });

  it('stamps publisher and campaign onto the click at click time', async () => {
    const { svc, prisma } = make();
    prisma.applyIntent.findUnique.mockResolvedValue({ ...live, clickRef: 'pubclick123' });
    prisma.clickEvent.findUnique.mockResolvedValue({
      publisherId: 'pub-1',
      campaignId: 'camp-1',
      linkId: 'link-1',
    });
    await svc.recordClick('tok', ctx);
    expect(prisma.applyClick.create.mock.calls[0][0].data).toMatchObject({
      publisherId: 'pub-1',
      campaignId: 'camp-1',
      trackingLinkId: 'link-1',
      identityId: 'id-1',
      outcome: 'REDIRECTED',
    });
  });

  it('detaches a withdrawn identity from the click but still redirects', async () => {
    const { svc, prisma } = make();
    prisma.applyIntent.findUnique.mockResolvedValue({
      ...live,
      identity: { withdrawnAt: new Date() },
    });
    const r = await svc.recordClick('tok', ctx);
    expect(r.destination).toContain('fin_click=');
    expect(prisma.applyClick.create.mock.calls[0][0].data.identityId).toBeNull();
  });

  it('takes the destination from the stored product, never from the request', async () => {
    const { svc, prisma } = make();
    prisma.applyIntent.findUnique.mockResolvedValue(live);
    const r = await svc.recordClick('tok?next=https://evil.example', ctx);
    expect(new URL(r.destination!).host).toBe('lender.example');
  });
});

describe('withdrawal', () => {
  it('erases name and email, keeps the consent record, and deletes pending tokens', async () => {
    const { svc, prisma } = make();
    prisma.applyIdentity.findMany.mockResolvedValue([{ id: 'id-1' }]);
    const r = await svc.withdraw('Asha@Example.com', ctx);
    expect(r.withdrawn).toBe(1);
    expect(prisma.applyIntent.deleteMany).toHaveBeenCalledWith({
      where: { identityId: { in: ['id-1'] } },
    });
    const upd = prisma.applyIdentity.updateMany.mock.calls[0][0];
    expect(upd.data).toMatchObject({ nameEncrypted: null, emailEncrypted: null, emailHash: null });
    expect(upd.data.withdrawnAt).toBeInstanceOf(Date);
    expect(upd.data).not.toHaveProperty('consentText'); // the proof of what was agreed is kept
  });

  it('answers 0 for an unknown address without error', async () => {
    const { svc } = make();
    expect(await svc.withdraw('nobody@example.com', ctx)).toEqual({ withdrawn: 0 });
  });
});

describe('helpers', () => {
  it('masks emails and names', () => {
    expect(maskEmail('asha.verma@example.com')).toBe('a***@example.com');
    expect(maskName('Asha Kumari Verma')).toBe('A. K*** V***');
    expect(maskEmail(null)).toBeNull();
  });
  it('classifies devices', () => {
    expect(deviceClass('Mozilla/5.0 (iPhone; CPU) Mobile')).toBe('MOBILE');
    expect(deviceClass('Googlebot/2.1')).toBe('BOT');
    expect(deviceClass('Mozilla/5.0 (Macintosh) Chrome')).toBe('DESKTOP');
    expect(deviceClass(undefined)).toBe('UNKNOWN');
  });
  it('appends the click id without disturbing the existing query', () => {
    expect(withClickParam('https://l.example/a?x=1', 'apc_1')).toBe(
      'https://l.example/a?x=1&fin_click=apc_1',
    );
  });
});
