import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { JobsService } from '../../src/infrastructure/jobs/jobs.service';
import { EMAIL_PROVIDERS, WHATSAPP_PROVIDERS } from '../../src/integrations/ports';
import { SimulatorEmail, SimulatorSms } from '../../src/integrations/simulators';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { renderMarkdown } from '../../src/modules/cms/content.service';
import {
  auth,
  bootApp,
  customerLogin,
  makeStaff,
  newPhone,
  resetData,
  seedConsent,
} from './helpers';
import { Fixtures } from './fixtures';

describe('CMS/SEO, notifications, support, imports, exports (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let f: Fixtures;
  let jobs: JobsService;
  const api = (
    m: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token?: string,
    body?: object,
  ) => f.api(m, path, token, body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    f = new Fixtures(app, prisma);
    jobs = app.get(JobsService);
  });
  beforeEach(async () => {
    await resetData(prisma);
    await app.get(NotificationsService).ensureDefaults();
    const { LeadsService } = await import('../../src/modules/leads/leads.service');
    await app.get(LeadsService).onModuleInit();
    const email = app.get<SimulatorEmail[]>(EMAIL_PROVIDERS);
    email.forEach((e) => {
      e.mode = 'ok';
      e.outbox.length = 0;
    });
    app.get<{ mode: string; outbox: unknown[] }[]>(WHATSAPP_PROVIDERS).forEach((w) => {
      w.mode = 'ok';
      w.outbox.length = 0;
    });
    app.get(SimulatorSms).outbox.length = 0;
  });
  afterAll(async () => {
    await app.close();
  });

  // ───────────────────────── CMS ─────────────────────────
  describe('CMS & SEO', () => {
    const page = (extra: object = {}) => ({
      type: 'ARTICLE',
      slug: `guide-${Math.random().toString(36).slice(2, 8)}`,
      title: 'How EMIs work',
      bodyMarkdown: '## EMI\n\nAn EMI is a fixed monthly payment.',
      metaTitle: 'How EMIs work',
      metaDescription: 'A plain-language guide to EMIs.',
      ...extra,
    });

    async function reviewedPage(extra: object = {}) {
      const ed = await f.staff(['content_editor']);
      const mgr = await f.staff(['content_manager']);
      const pub = await f.staff(['content_manager']);
      const p = (await api('post', '/admin/content', ed.token, page(extra)).expect(201)).body.data;
      await api('post', `/admin/content/${p.id}/submit`, ed.token).expect(200);
      await api('post', `/admin/content/${p.id}/review`, mgr.token, { verdict: 'APPROVED' }).expect(
        200,
      );
      return { p, ed, mgr, pub };
    }

    it('editorial workflow: authors cannot review; reviewers cannot publish; edits invalidate review; only published pages are public', async () => {
      const ed = await f.staff(['content_editor']);
      const mgr = await f.staff(['content_manager']);
      const p = (await api('post', '/admin/content', ed.token, page()).expect(201)).body.data;
      await api('get', `/content/${p.slug}`).expect(404);
      await api('post', `/admin/content/${p.id}/review`, mgr.token, { verdict: 'APPROVED' }).expect(
        409,
      ); // not submitted
      await api('post', `/admin/content/${p.id}/submit`, ed.token).expect(200);
      const authorReviewer = await f.staff(['content_editor', 'content_manager']);
      await prisma.contentPage.update({
        where: { id: p.id },
        data: { createdBy: authorReviewer.id },
      });
      await api('post', `/admin/content/${p.id}/review`, authorReviewer.token, {
        verdict: 'APPROVED',
      }).expect(403);
      await prisma.contentPage.update({ where: { id: p.id }, data: { createdBy: ed.id } });
      await api('post', `/admin/content/${p.id}/publish`, mgr.token, {}).expect(400); // not reviewed yet
      await api('post', `/admin/content/${p.id}/review`, mgr.token, { verdict: 'APPROVED' }).expect(
        200,
      );
      await api('post', `/admin/content/${p.id}/publish`, mgr.token, {}).expect(403); // the reviewer cannot also publish
      const pub = await f.staff(['content_manager']);
      await api('post', `/admin/content/${p.id}/publish`, pub.token, {}).expect(200);
      const pubView = await api('get', `/content/${p.slug}`).expect(200);
      expect(pubView.body.data.html).toContain('<h2>EMI</h2>');
      expect(pubView.body.data.seo).toMatchObject({
        robots: 'index, follow',
        canonical: `/${p.slug}`,
      });
      expect(pubView.body.data.structuredData.map((s: { '@type': string }) => s['@type'])).toEqual([
        'BreadcrumbList',
        'Article',
      ]);
      await api('patch', `/admin/content/${p.id}`, ed.token, { title: 'x edit title' }).expect(409); // live pages are frozen
      await api('post', `/admin/content/${p.id}/unpublish`, pub.token).expect(200);
      await api('get', `/content/${p.slug}`).expect(404);
      await api('patch', `/admin/content/${p.id}`, ed.token, { title: 'Edited title' }).expect(200);
      expect(
        (await prisma.contentPage.findUniqueOrThrow({ where: { id: p.id } })).reviewedBy,
      ).toBeNull(); // review voided by the edit
    });

    it('financial claims need sources; SEO fields are required to publish; slugs are validated and unique', async () => {
      const ed = await f.staff(['content_editor']);
      const claim = (
        await api(
          'post',
          '/admin/content',
          ed.token,
          page({ containsFinancialClaims: true }),
        ).expect(201)
      ).body.data;
      await api('post', `/admin/content/${claim.id}/submit`, ed.token).expect(400);
      await api('patch', `/admin/content/${claim.id}`, ed.token, {
        sources: ['https://www.rbi.org.in/'],
      }).expect(200);
      await api('post', `/admin/content/${claim.id}/submit`, ed.token).expect(200);
      const noSeo = (
        await api(
          'post',
          '/admin/content',
          ed.token,
          page({ metaTitle: undefined, metaDescription: undefined }),
        ).expect(201)
      ).body.data;
      const mgr = await f.staff(['content_manager']);
      const pub = await f.staff(['content_manager']);
      await api('post', `/admin/content/${noSeo.id}/submit`, ed.token).expect(200);
      await api('post', `/admin/content/${noSeo.id}/review`, mgr.token, {
        verdict: 'APPROVED',
      }).expect(200);
      await api('post', `/admin/content/${noSeo.id}/publish`, pub.token, {}).expect(400);
      for (const bad of ['Has Caps', 'admin/secret', 'api', 'a//b', '-x', 'portal/x'])
        await api('post', '/admin/content', ed.token, page({ slug: bad })).expect(400);
      await api('post', '/admin/content', ed.token, page({ slug: claim.slug })).expect(409);
      await api(
        'post',
        '/admin/content',
        ed.token,
        page({ canonicalPath: 'https://evil.com' }),
      ).expect(400);
    });

    it('scheduled publishing goes live via the job queue and re-checks rules', async () => {
      const { p, pub } = await reviewedPage();
      const at = new Date(Date.now() + 2500).toISOString();
      const r = await api('post', `/admin/content/${p.id}/publish`, pub.token, {
        publishAt: at,
      }).expect(200);
      expect(r.body.data.status).toBe('SCHEDULED');
      await f.drain();
      await api('get', `/content/${p.slug}`).expect(404);
      await new Promise((res) => setTimeout(res, 2700));
      await f.drain();
      await api('get', `/content/${p.slug}`).expect(200);
    });

    it('rendered HTML is sanitised: no scripts, handlers, javascript: links, or raw iframes', () => {
      const html = renderMarkdown(
        '# t\n\n<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n<img src=x onerror=alert(1)>\n\n<iframe src="https://evil.test"></iframe>\n\n![i](http://insecure.test/a.png)\n\n[ok](https://example.com)',
      );
      // raw HTML is escaped to inert text; no live element, handler, javascript: link or insecure image survives
      expect(html).not.toMatch(/<(script|iframe)|<img[^>]*onerror|href="javascript|src="http:/i);
      expect(html).toContain('href="https://example.com"');
      expect(html).toContain('rel="noopener noreferrer nofollow"');
    });

    it('sitemap lists only public, indexable content; robots.txt blocks private areas', async () => {
      const { p, pub } = await reviewedPage({ slug: 'emi-guide' });
      await api('post', `/admin/content/${p.id}/publish`, pub.token, {}).expect(200);
      const hidden = await reviewedPage({ slug: 'hidden-page', noindex: true });
      await api('post', `/admin/content/${hidden.p.id}/publish`, hidden.pub.token, {}).expect(200);
      await reviewedPage({ slug: 'draft-only' });
      const sm = await request(app.getHttpServer()).get('/sitemap.xml').expect(200);
      expect(sm.headers['content-type']).toContain('xml');
      expect(sm.text).toContain('/emi-guide');
      expect(sm.text).not.toMatch(/hidden-page|draft-only|admin|portal|\/me|\/r\//);
      const robots = await request(app.getHttpServer()).get('/robots.txt').expect(200);
      for (const d of ['/admin', '/portal', '/me', '/api/', '/r/'])
        expect(robots.text).toContain(`Disallow: ${d}`);
      expect(robots.text).toContain('Sitemap:');
    });

    it('redirects: internal only, no loops, no shadowing of live pages, reserved paths protected', async () => {
      const seo = await f.staff(['seo_manager']);
      const post = (b: object) => api('post', '/admin/redirects', seo.token, b);
      await post({ fromPath: '/old', toPath: 'https://evil.com' }).expect(400);
      await post({ fromPath: '/old', toPath: '//evil.com' }).expect(400);
      await post({ fromPath: '/admin/x', toPath: '/new' }).expect(400);
      await post({ fromPath: '/a', toPath: '/a' }).expect(400);
      await post({ fromPath: '/a', toPath: '/b' }).expect(201);
      await post({ fromPath: '/b', toPath: '/c' }).expect(201);
      await post({ fromPath: '/c', toPath: '/a' }).expect(409); // a -> b -> c -> a
      await post({ fromPath: '/a', toPath: '/z' }).expect(409); // duplicate source
      const r = await api('get', '/redirects/resolve?path=/a').expect(200);
      expect(r.body.data).toEqual({ to: '/b', status: 301 });
      expect(
        (await api('get', '/redirects/resolve?path=//evil.com').expect(200)).body.data,
      ).toBeNull();
      const { p, pub } = await reviewedPage({ slug: 'live-page' });
      await api('post', `/admin/content/${p.id}/publish`, pub.token, {}).expect(200);
      await post({ fromPath: '/live-page', toPath: '/elsewhere' }).expect(409);
      const ed = await f.staff(['content_editor']);
      await api('get', '/admin/redirects', ed.token).expect(403);
    });

    it('media: images only by content, alt text mandatory, SVG refused, served with safe headers', async () => {
      const ed = await f.staff(['content_editor']);
      const png = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(32),
      ]);
      const up = (buf: Buffer, name: string, alt?: string) =>
        request(app.getHttpServer())
          .post('/api/v1/admin/media')
          .set(auth(ed.token))
          .field('altText', alt ?? '')
          .attach('file', buf, { filename: name });
      await up(png, 'a.png', '').expect(400);
      await up(
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
        'a.svg',
        'logo',
      ).expect(400);
      await up(Buffer.from('MZ not an image'), 'a.png', 'logo').expect(400);
      const ok = await up(png, '../../evil.png', 'Company logo').expect(201);
      const res = await request(app.getHttpServer()).get(ok.body.data.url).expect(200);
      expect(res.headers['content-type']).toBe('image/png');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['cache-control']).toContain('immutable');
    });
  });

  // ───────────────────────── notifications ─────────────────────────
  describe('notifications', () => {
    const tpl = (extra: object = {}) => ({
      category: 'TRANSACTIONAL',
      subject: 'Hi {{name}}',
      body: 'Hello {{name}}, ref {{reference}}',
      allowedVariables: ['name', 'reference'],
      active: true,
      ...extra,
    });

    it('templates reject undeclared variables, markup in SMS, missing subjects; changes are versioned and audited', async () => {
      const nm = await f.staff(['super_admin']);
      const put = (key: string, ch: string, b: object) =>
        api('put', `/admin/notification-templates/${key}/${ch}`, nm.token, b);
      await put('welcome.msg', 'EMAIL', tpl({ body: 'Hi {{name}} {{secret}}' })).expect(400);
      await put(
        'welcome.msg',
        'SMS',
        tpl({ body: 'Hi <b>{{name}}</b>', subject: undefined }),
      ).expect(400);
      await put('welcome.msg', 'EMAIL', tpl({ subject: undefined })).expect(400);
      await put('welcome.msg', 'FAX', tpl()).expect(400);
      await put('welcome.msg', 'EMAIL', tpl()).expect(200);
      const v2 = await put('welcome.msg', 'EMAIL', tpl({ body: 'Hello {{name}}' })).expect(200);
      expect(v2.body.data.version).toBe(2);
      expect(
        await prisma.auditLog.count({ where: { action: 'notification_template.changed' } }),
      ).toBe(2);
      const weak = await f.staff(['support_agent']);
      await api('put', '/admin/notification-templates/welcome.msg/EMAIL', weak.token, tpl()).expect(
        403,
      );
    });

    it('sends through the queue, stores no message body, masks the recipient, and is idempotent', async () => {
      const svc = app.get(NotificationsService);
      const input = {
        templateKey: 'payout.paid',
        channel: 'EMAIL' as const,
        to: { email: 'rahul.sharma@example.test' },
        vars: { name: 'Rahul', reference: 'pay_abc123' },
        idempotencyKey: 'idem-1',
      };
      const id1 = await svc.send(input);
      const id2 = await svc.send(input);
      expect(id1).toBe(id2);
      await f.drain();
      const log = await prisma.notificationLog.findFirstOrThrow();
      expect(log).toMatchObject({
        status: 'SENT',
        provider: 'sim-email-primary',
        toMasked: 'r***@example.test',
      });
      expect(JSON.stringify(log)).not.toMatch(/rahul|pay_abc123|Hello/i);
      const outbox = app.get<SimulatorEmail[]>(EMAIL_PROVIDERS)[0]!.outbox;
      expect(outbox).toHaveLength(1);
      expect(outbox[0]!.text).toContain('pay_abc123');
    });

    it('falls back to the second provider; retries on total outage; dead-letters with an alert', async () => {
      const [primary, backup] = app.get<SimulatorEmail[]>(EMAIL_PROVIDERS);
      const svc = app.get(NotificationsService);
      primary!.mode = 'fail';
      await svc.send({
        templateKey: 'payout.paid',
        channel: 'EMAIL',
        to: { email: 'a@example.test' },
        vars: { name: 'A', reference: 'r1' },
        idempotencyKey: 'fb-1',
      });
      await f.drain();
      expect(await prisma.notificationLog.findFirstOrThrow()).toMatchObject({
        status: 'SENT',
        provider: 'sim-email-backup',
      });
      expect(backup!.outbox).toHaveLength(1);

      primary!.mode = 'fail';
      backup!.mode = 'fail';
      await svc.send({
        templateKey: 'payout.paid',
        channel: 'EMAIL',
        to: { email: 'b@example.test' },
        vars: { name: 'B', reference: 'r2' },
        idempotencyKey: 'fb-2',
      });
      await jobs.runDue();
      expect(
        (await prisma.notificationLog.findFirstOrThrow({ where: { idempotencyKey: 'fb-2' } }))
          .status,
      ).toBe('FAILED');
      await prisma.job.updateMany({
        where: { queue: 'notification.send' },
        data: { maxAttempts: 2, runAt: new Date() },
      });
      await jobs.runDue();
      expect(
        (await prisma.notificationLog.findFirstOrThrow({ where: { idempotencyKey: 'fb-2' } }))
          .status,
      ).toBe('DEAD');
      expect(await prisma.auditLog.count({ where: { action: 'notification.dead_lettered' } })).toBe(
        1,
      );
      backup!.mode = 'ok';
      primary!.mode = 'ok';
    });

    it('respects opt-outs, requires marketing consent, always delivers security messages, and rate limits', async () => {
      const svc = app.get(NotificationsService);
      await seedConsent(app);
      const cust = await customerLogin(app, newPhone());
      const userId = (await prisma.customer.findFirstOrThrow()).userId;
      await prisma.notificationTemplate.create({
        data: {
          key: 'promo.offer',
          channel: 'SMS',
          category: 'MARKETING',
          body: 'Offer {{code}}',
          allowedVariables: ['code'],
        },
      });
      await prisma.notificationTemplate.create({
        data: {
          key: 'sec.alert',
          channel: 'SMS',
          category: 'SECURITY',
          body: 'Security alert {{code}}',
          allowedVariables: ['code'],
        },
      });
      const phone = '9876543210';
      const send = (key: string, idem: string, to: object = { userId, phone }) =>
        svc.send({
          templateKey: key,
          channel: 'SMS',
          to,
          vars: { code: 'X1', reference: 'R1' },
          idempotencyKey: idem,
        });
      const skipReason = async (id: string | null) =>
        (await prisma.notificationLog.findUniqueOrThrow({ where: { id: id! } })).skipReason;

      expect(await skipReason(await send('promo.offer', 'p1'))).toBe('no marketing consent');
      await api('post', '/me/consents', cust.token, {
        purpose: 'MARKETING_COMMS',
        granted: true,
        version: 1,
      }).expect(201);
      const okId = await send('promo.offer', 'p2');
      expect(
        (await prisma.notificationLog.findUniqueOrThrow({ where: { id: okId! } })).status,
      ).toBe('QUEUED');
      await api('put', '/account/notification-preferences', cust.token, {
        channel: 'SMS',
        category: 'MARKETING',
        enabled: false,
      }).expect(200);
      expect(await skipReason(await send('promo.offer', 'p3'))).toBe('recipient opted out');
      await api('put', '/account/notification-preferences', cust.token, {
        channel: 'SMS',
        category: 'SECURITY',
        enabled: false,
      }).expect(400); // not switchable
      expect(
        (
          await prisma.notificationLog.findUniqueOrThrow({
            where: { id: (await send('sec.alert', 's1'))! },
          })
        ).status,
      ).toBe('QUEUED');
      // rate limit: 2 marketing/hour per recipient; security allows more
      await prisma.notificationPreference.deleteMany();
      await send('promo.offer', 'p4');
      expect(await skipReason(await send('promo.offer', 'p5'))).toBe('rate limited');
    });

    it('wires real events: a lead confirmation SMS goes out, carries only the reference, and duplicates stay silent', async () => {
      const w = await f.world();
      const phone = newPhone();
      const body = {
        productSlug: w.product.slug,
        name: 'Asha Verma',
        phone,
        consents: [{ purpose: 'LEAD_SUBMISSION', version: 1, granted: true }],
      };
      const r = await request(app.getHttpServer()).post('/api/v1/leads').send(body).expect(202);
      await request(app.getHttpServer()).post('/api/v1/leads').send(body).expect(202); // duplicate
      await f.drain();
      const sms = app.get(SimulatorSms).outbox;
      expect(sms).toHaveLength(1);
      expect(sms[0]!.text).toContain(r.body.data.reference);
      expect(sms[0]!.text).not.toMatch(/Asha|loan amount|\d{10}/);
    });

    it('notification logs are visible to staff with masked recipients only', async () => {
      await app.get(NotificationsService).send({
        templateKey: 'lead.received',
        channel: 'SMS',
        to: { phone: '9812345678' },
        vars: { reference: 'lead_x' },
        idempotencyKey: 'v1',
      });
      const mgr = await f.staff(['support_manager']);
      const r = await api('get', '/admin/notification-logs', mgr.token).expect(200);
      expect(JSON.stringify(r.body)).not.toContain('9812345678');
      expect(r.body.data[0].toMasked).toBe('******5678');
      const agent = await f.staff(['sales_agent']);
      await api('get', '/admin/notification-logs', agent.token).expect(403);
    });
  });

  // ───────────────────────── support ─────────────────────────
  describe('support tickets', () => {
    it('customers and publishers see only their own tickets; internal notes stay internal; replies notify without content', async () => {
      await seedConsent(app);
      const c1 = await customerLogin(app, newPhone());
      const c2 = await customerLogin(app, newPhone());
      const pub = await f.publisher();
      const t = (
        await api('post', '/me/tickets', c1.token, {
          subject: 'Loan status question',
          body: 'My phone is 9876500000, please call',
          category: 'APPLICATION',
        }).expect(201)
      ).body.data;
      const pt = (
        await api('post', '/portal/tickets', pub.token, {
          subject: 'Payout delayed',
          body: 'Where is my payout?',
          category: 'PAYOUT',
        }).expect(201)
      ).body.data;
      await api('get', `/me/tickets/${t.id}`, c2.token).expect(404);
      await api('post', `/me/tickets/${t.id}/messages`, c2.token, { body: 'hijack' }).expect(404);
      await api('get', `/portal/tickets/${t.id}`, pub.token).expect(404);
      expect((await api('get', '/me/tickets', c2.token).expect(200)).body.data).toEqual([]);
      await api('get', '/portal/tickets', c1.token).expect(403);

      const agent = await f.staff(['support_agent']);
      const tid = (await prisma.supportTicket.findUniqueOrThrow({ where: { publicId: t.id } })).id;
      await api('post', `/admin/tickets/${tid}/messages`, agent.token, {
        body: 'Customer sounds upset, escalate',
        internal: true,
      }).expect(201);
      await api('post', `/admin/tickets/${tid}/messages`, agent.token, {
        body: 'Your application is with the lender.',
      }).expect(201);
      const mine = await api('get', `/me/tickets/${t.id}`, c1.token).expect(200);
      expect(mine.body.data.messages.map((m: { body: string }) => m.body)).toEqual([
        'My phone is 9876500000, please call',
        'Your application is with the lender.',
      ]);
      expect(JSON.stringify(mine.body)).not.toMatch(/escalate|internal/i);
      expect(mine.body.data.status).toBe('PENDING_REQUESTER');
      await f.drain();
      const sms = app.get(SimulatorSms).outbox;
      expect(sms.at(-1)!.text).toContain(t.id);
      expect(sms.at(-1)!.text).not.toContain('lender');
      await api('post', `/me/tickets/${t.id}/messages`, c1.token, {
        body: 'thanks, one more question',
      }).expect(201);
      expect((await prisma.supportTicket.findUniqueOrThrow({ where: { id: tid } })).status).toBe(
        'IN_PROGRESS',
      );
      expect(pt.id).toMatch(/^tkt_/);
      expect(await prisma.auditLog.count({ where: { action: 'support.internal_note' } })).toBe(1);
    });

    it('staff permissions, assignment rules, SLA breach filter, closed tickets and daily limits', async () => {
      const c = await customerLogin(app, newPhone());
      const t = (
        await api('post', '/me/tickets', c.token, {
          subject: 'Need help please',
          body: 'Hello there help',
        }).expect(201)
      ).body.data;
      const tid = (await prisma.supportTicket.findUniqueOrThrow({ where: { publicId: t.id } })).id;
      const agent = await f.staff(['support_agent']);
      const mgr = await f.staff(['support_manager']);
      const noSupport = await f.staff(['security_admin']);
      await api('get', '/admin/tickets', noSupport.token).expect(403);
      await api('post', `/admin/tickets/${tid}/assign`, agent.token, { userId: agent.id }).expect(
        403,
      ); // agents cannot assign
      await api('post', `/admin/tickets/${tid}/assign`, mgr.token, { userId: noSupport.id }).expect(
        400,
      );
      await api('post', `/admin/tickets/${tid}/assign`, mgr.token, { userId: agent.id }).expect(
        200,
      );
      await prisma.supportTicket.update({
        where: { id: tid },
        data: { slaDueAt: new Date(Date.now() - 1000) },
      });
      expect(
        (await api('get', '/admin/tickets?breached=true', mgr.token).expect(200)).body.meta.total,
      ).toBe(1);
      await api('post', `/admin/tickets/${tid}/status`, mgr.token, { status: 'CLOSED' }).expect(
        200,
      );
      await api('post', `/me/tickets/${t.id}/messages`, c.token, { body: 'reopen please' }).expect(
        409,
      );
      await api('post', `/admin/tickets/${tid}/messages`, agent.token, {
        body: 'late reply',
      }).expect(409);
      for (let i = 0; i < 9; i++)
        await api('post', '/me/tickets', c.token, {
          subject: `Ticket number ${i}`,
          body: 'content here ok',
        }).expect(201);
      await api('post', '/me/tickets', c.token, {
        subject: 'one too many',
        body: 'content here ok',
      }).expect(429);
      expect(await prisma.auditLog.count({ where: { action: 'support.ticket_viewed' } })).toBe(0);
      await api('get', `/admin/tickets/${tid}`, mgr.token).expect(200);
      expect(await prisma.auditLog.count({ where: { action: 'support.ticket_viewed' } })).toBe(1);
    });
  });

  // ───────────────────────── imports ─────────────────────────
  describe('bulk imports', () => {
    const upload = (token: string, kind: string, csv: string | Buffer, name = 'data.csv') =>
      request(app.getHttpServer())
        .post('/api/v1/admin/imports')
        .set(auth(token))
        .field('kind', kind)
        .attach('file', Buffer.isBuffer(csv) ? csv : Buffer.from(csv), { filename: name });
    const PH = 'legalName,displayName,type,contactEmail,contactPhone,coverage,internalNotes\n';

    it('dry-run first: validates headers and rows, reports row-level errors, and creates nothing until a different person commits', async () => {
      const up = await f.staff(['data_steward']);
      const ok = await f.staff(['data_steward']);
      await prisma.partner.create({
        data: {
          publicId: 'prt_existing',
          legalName: 'Existing Bank',
          displayName: 'EB',
          type: 'LENDER',
        },
      });
      const csv =
        PH +
        [
          'Alpha Finance Ltd,Alpha,LENDER,ops@alpha.test,+911234567890,IN;MH,note',
          'B,Bad,LENDER,not-an-email,,,',
          'Existing Bank,EB,LENDER,,,,',
          'Alpha Finance Ltd,Alpha,LENDER,,,,',
          'Beta Cover Ltd,Beta,INSURER,,,IN,',
        ].join('\n');
      const job = (await upload(up.token, 'PARTNERS', csv).expect(201)).body.data;
      await f.drain();
      const j = (await api('get', `/admin/imports/${job.id}`, up.token).expect(200)).body.data;
      expect(j).toMatchObject({
        status: 'PREVIEW_READY',
        totalRows: 5,
        validRows: 2,
        invalidRows: 3,
      });
      expect(await prisma.partner.count()).toBe(1); // nothing created yet
      const all = (await api('get', `/admin/imports/${job.id}/rows`, up.token).expect(200)).body
        .data;
      const rows = all.filter((r: { status: string }) => r.status !== 'VALID');
      expect(all.map((r: { status: string }) => r.status)).toEqual([
        'VALID',
        'INVALID',
        'INVALID',
        'DUPLICATE',
        'VALID',
      ]);
      expect(rows.map((r: { rowNumber: number }) => r.rowNumber)).toEqual([3, 4, 5]);
      expect(JSON.stringify(rows)).toMatch(/already exists/);
      expect(JSON.stringify(rows)).toMatch(/duplicate of an earlier row/);
      await api('post', `/admin/imports/${job.id}/commit`, up.token, { skipInvalid: true }).expect(
        403,
      ); // uploader cannot commit
      await api('post', `/admin/imports/${job.id}/commit`, ok.token, {}).expect(400); // invalid rows present, no skipInvalid
      await api('post', `/admin/imports/${job.id}/commit`, ok.token, { skipInvalid: true }).expect(
        200,
      );
      await f.drain();
      const done = (await api('get', `/admin/imports/${job.id}`, ok.token).expect(200)).body.data;
      expect(done).toMatchObject({ status: 'COMPLETED', appliedRows: 2, failedRows: 0 });
      const created = await prisma.partner.findMany({
        where: { legalName: { in: ['Alpha Finance Ltd', 'Beta Cover Ltd'] } },
      });
      expect(created.map((p) => p.status)).toEqual(['DRAFT', 'DRAFT']); // imports never grant approval
      await api('post', `/admin/imports/${job.id}/commit`, ok.token, { skipInvalid: true }).expect(
        409,
      ); // not repeatable
      const errs = await request(app.getHttpServer())
        .get(`/api/v1/admin/imports/${job.id}/errors.csv`)
        .set(auth(ok.token))
        .expect(200);
      expect(errs.text.split('\n')[0]).toBe(
        'row,status,errors,legalName,displayName,type,contactEmail,contactPhone,coverage,internalNotes',
      ); // summary columns first, then the original cells
      expect(errs.text).toContain('Existing Bank');
    });

    it('rejects wrong headers, binary files, non-csv names, oversized files; templates are downloadable', async () => {
      const up = await f.staff(['data_steward']);
      const bad = (await upload(up.token, 'PARTNERS', 'legalName,hacker\nX,Y\n').expect(201)).body
        .data;
      await f.drain();
      const j = (await api('get', `/admin/imports/${bad.id}`, up.token).expect(200)).body.data;
      expect(j.status).toBe('FAILED');
      expect(j.error).toMatch(/Header mismatch/);
      await upload(up.token, 'PARTNERS', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0])).expect(
        400,
      ); // xlsx/zip magic with NUL
      await upload(up.token, 'PARTNERS', PH, 'data.xlsx').expect(400);
      await upload(up.token, 'WIDGETS', PH).expect(400);
      await upload(up.token, 'PARTNERS', Buffer.alloc(6 * 1024 * 1024, 97)).expect(413);
      const t = await request(app.getHttpServer())
        .get('/api/v1/admin/imports/templates/products')
        .set(auth(up.token))
        .expect(200);
      expect(t.text.split('\n')[0]).toContain('categoryKey,partnerPublicId,name');
      const agent = await f.staff(['sales_agent']);
      await upload(agent.token, 'PARTNERS', PH).expect(403);
    });

    it('products import through the normal service (always DRAFT), reports apply failures, retries, and rolls back only untouched drafts', async () => {
      const w = await f.world();
      const up = await f.staff(['data_steward']);
      const ok = await f.staff(['data_steward']);
      const hdr =
        'categoryKey,partnerPublicId,name,slug,summary,dataSource,lastVerifiedAt,disclaimers,documentsRequired,loanType,minAmountMinor,maxAmountMinor,minRateBps,maxRateBps,minTenureMonths,maxTenureMonths,policyType,minCoverMinor,maxCoverMinor,waitingPeriodDays,exclusions\n';
      const line = (name: string, partner = w.partner.publicId, extra = '') =>
        `personal_loan,${partner},${name},,Unsecured,Rate card 2026,2026-01-15,Indicative;Subject to approval,pan;salary_slip,PERSONAL,5000000,500000000,1050,2400,12,60,,,,,${extra}`;
      const csv =
        hdr +
        [
          line('Imported Loan One'),
          line('Imported Loan Two'),
          line('Bad Partner Loan', 'prt_nonexistent'),
          ['"=HYPERLINK(""http://evil"")"', 'x', 'x', ...Array(18).fill('')].join(','),
        ].join('\n');
      const job = (await upload(up.token, 'PRODUCTS', csv).expect(201)).body.data;
      await f.drain();
      expect((await api('get', `/admin/imports/${job.id}`, up.token)).body.data).toMatchObject({
        validRows: 2,
        invalidRows: 2,
      });
      await api('post', `/admin/imports/${job.id}/commit`, ok.token, { skipInvalid: true }).expect(
        200,
      );
      await f.drain();
      const products = await prisma.product.findMany({
        where: { name: { startsWith: 'Imported Loan' } },
        include: { loan: true },
      });
      expect(products).toHaveLength(2);
      expect(
        products.every((p) => p.status === 'DRAFT' && p.loan?.maxAmountMinor === 500_000_000n),
      ).toBe(true);
      expect(products[0]!.disclaimers).toEqual(['Indicative', 'Subject to approval']);
      // a formula in the data must not survive into the error report
      const errs = await request(app.getHttpServer())
        .get(`/api/v1/admin/imports/${job.id}/errors.csv`)
        .set(auth(ok.token))
        .expect(200);
      expect(errs.text).not.toMatch(/(^|,|\n)=HYPERLINK/);
      // rollback leaves a product alone once someone has moved it past DRAFT
      await prisma.product.update({
        where: { id: products[0]!.id },
        data: { status: 'IN_REVIEW' },
      });
      const rb = await api('post', `/admin/imports/${job.id}/rollback`, ok.token).expect(200);
      expect(rb.body.data).toEqual({ archived: 1, keptBecauseProgressed: 1 });
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: products[1]!.id } })).status,
      ).toBe('ARCHIVED');
      expect((await api('get', `/admin/imports/${job.id}`, ok.token)).body.data.status).toBe(
        'ROLLED_BACK',
      );
    });
  });

  // ───────────────────────── exports ─────────────────────────
  describe('exports', () => {
    async function seedLeads(n = 3) {
      const w = await f.world();
      const refs: string[] = [];
      for (let i = 0; i < n; i++) {
        const r = await request(app.getHttpServer())
          .post('/api/v1/leads')
          .send({
            productSlug: w.product.slug,
            name: `Test Person${i}`,
            phone: newPhone(),
            email: `p${i}@example.test`,
            city: 'Pune',
            consents: [{ purpose: 'LEAD_SUBMISSION', version: 1, granted: true }],
          })
          .expect(202);
        refs.push(r.body.data.reference);
      }
      return refs;
    }
    const exportor = async (roles: string[], perms: string[] = []) => {
      const u = await makeStaff(prisma, roles);
      if (perms.length) {
        const role = await prisma.role.create({
          data: { key: `x${Math.random().toString(36).slice(2, 8)}`, name: 'x' },
        });
        const rows = await prisma.permission.findMany({ where: { key: { in: perms } } });
        await prisma.rolePermission.createMany({
          data: rows.map((p) => ({ roleId: role.id, permissionId: p.id })),
        });
        await prisma.userRole.create({ data: { userId: u.id, roleId: role.id } });
      }
      const { login } = await import('./helpers');
      const s = await login(app, u.email);
      return { id: u.id, token: s.accessToken };
    };
    const csvOf = async (token: string, id: string) => {
      const jb = await prisma.exportJob.findUniqueOrThrow({ where: { id } });
      if (jb.status !== 'COMPLETED') throw new Error(`export ${jb.kind} ${jb.status}: ${jb.error}`);
      const u = (await api('get', `/admin/exports/${id}/download-url`, token).expect(200)).body.data
        .url as string;
      return request(app.getHttpServer()).get(new URL(u).pathname).expect(200);
    };

    it('needs data:export plus the dataset permission and a stated purpose; PII columns only with sensitive:view', async () => {
      await seedLeads(3);
      const noPerm = await exportor(['sales_agent']);
      await api('post', '/admin/exports', noPerm.token, {
        kind: 'LEADS',
        purpose: 'monthly review of leads',
      }).expect(403);
      const mgr = await exportor(['sales_manager']); // has data:export + leads:view_all, no sensitive:view
      await api('post', '/admin/exports', mgr.token, { kind: 'LEADS', purpose: 'short' }).expect(
        400,
      );
      await api('post', '/admin/exports', mgr.token, {
        kind: 'PAYOUTS',
        purpose: 'finance reconciliation check',
      }).expect(403); // no payouts:view
      const masked = (
        await api('post', '/admin/exports', mgr.token, {
          kind: 'LEADS',
          purpose: 'monthly review of lead quality',
        }).expect(201)
      ).body.data;
      expect(masked.containsPii).toBe(false);
      await f.drain();
      const csv1 = await csvOf(mgr.token, masked.id);
      expect(csv1.text.split('\n')[0]).toBe(
        'lead_ref,created_at,status,vertical,source,category,name,phone,email,city',
      );
      expect(csv1.text).toMatch(/\*{6}\d{4}/);
      expect(csv1.text).not.toMatch(/@example\.test|Test Person|\b[6-9]\d{9}\b/);
      expect(csv1.headers['content-disposition']).toContain('attachment');

      const sa = await exportor(['super_admin']);
      const full = (
        await api('post', '/admin/exports', sa.token, {
          kind: 'LEADS',
          purpose: 'DSAR fulfilment for legal team',
        }).expect(201)
      ).body.data;
      expect(full.containsPii).toBe(true);
      await f.drain();
      const csv2 = await csvOf(sa.token, full.id);
      expect(csv2.text).toMatch(/Test Person0/);
      expect(csv2.text).toMatch(/p0@example\.test/);
      expect(await prisma.auditLog.count({ where: { action: 'export.requested' } })).toBe(2);
      expect(await prisma.auditLog.count({ where: { action: 'export.download_url_issued' } })).toBe(
        2,
      );
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'export.requested', actorId: sa.id },
      });
      expect((audit.metadata as { purpose: string; containsPii: boolean }).containsPii).toBe(true);
    });

    it("others' exports are invisible without exports:view_all; PII exports need sensitive:view again at download", async () => {
      await seedLeads(1);
      const sa = await exportor(['super_admin']);
      const e = (
        await api('post', '/admin/exports', sa.token, {
          kind: 'LEADS',
          purpose: 'regulator information request',
        }).expect(201)
      ).body.data;
      await f.drain();
      const other = await exportor(['sales_manager']);
      await api('get', `/admin/exports/${e.id}/download-url`, other.token).expect(404);
      expect((await api('get', '/admin/exports', other.token).expect(200)).body.data).toEqual([]);
      const downgraded = await exportor([], ['data:export', 'leads:view_all', 'exports:view_all']);
      await api('get', `/admin/exports/${e.id}/download-url`, downgraded.token).expect(403); // PII export, no sensitive:view
    });

    it('CSV is formula-injection safe; financial exports work; filters apply; expired exports are removed', async () => {
      const w = await f.world();
      const c = await f.campaign(w);
      const pub = await f.publisher();
      await f.join(c, pub);
      await prisma.commission.create({
        data: {
          publisherId: pub.p.id,
          campaignId: c.id,
          conversionId: (
            await prisma.conversionEvent.create({
              data: {
                leadId: (
                  await prisma.lead.create({
                    data: {
                      publicId: 'lead_e1',
                      categoryId: w.cat.id,
                      vertical: 'LOAN',
                      source: 'WEB',
                      name: '=cmd|calc',
                      phoneEncrypted: 'e',
                      phoneHash: 'h',
                      phoneLast4: '1234',
                      consentRecordId: (
                        await prisma.consentRecord.create({
                          data: {
                            subjectType: 'LEAD',
                            subjectId: 'x',
                            consentVersionId: (await prisma.consentVersion.findFirstOrThrow()).id,
                            granted: true,
                            channel: 'WEB',
                          },
                        })
                      ).id,
                    },
                  })
                ).id,
                publisherId: pub.p.id,
                campaignId: c.id,
                type: 'LEAD',
                source: 'SYSTEM',
                externalRef: 'e1',
              },
            })
          ).id,
          amountMinor: 12345n,
          calc: {},
          status: 'CONFIRMED',
        },
      });
      const fin = await exportor(['finance_manager', 'sales_manager'], ['commissions:view']);
      const e = (
        await api('post', '/admin/exports', fin.token, {
          kind: 'COMMISSIONS',
          purpose: 'monthly finance close',
          filters: { status: 'CONFIRMED' },
        }).expect(201)
      ).body.data;
      await f.drain();
      const csv = await csvOf(fin.token, e.id);
      expect(csv.text).toContain('12345');
      expect(csv.text.trim().split('\n')).toHaveLength(2);
      const none = (
        await api('post', '/admin/exports', fin.token, {
          kind: 'COMMISSIONS',
          purpose: 'monthly finance close',
          filters: { status: 'PAID' },
        }).expect(201)
      ).body.data;
      await f.drain();
      expect((await csvOf(fin.token, none.id)).text.trim().split('\n')).toHaveLength(1); // header only
      // a lead whose name starts with '=' is neutralised in the leads export
      const sa = await exportor(['super_admin']);
      const le = (
        await api('post', '/admin/exports', sa.token, {
          kind: 'LEADS',
          purpose: 'check formula handling',
        }).expect(201)
      ).body.data;
      await f.drain();
      expect((await csvOf(sa.token, le.id)).text).toContain("'=cmd|calc");
      // expiry
      await prisma.exportJob.update({
        where: { id: e.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await api('get', `/admin/exports/${e.id}/download-url`, fin.token).expect(409);
      await jobs.enqueue('export.cleanup', {}, { dedupeKey: 'cl' });
      await f.drain();
      expect((await prisma.exportJob.findUniqueOrThrow({ where: { id: e.id } })).status).toBe(
        'EXPIRED',
      );
    });
  });
});
