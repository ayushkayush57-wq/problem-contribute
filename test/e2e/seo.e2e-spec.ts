import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { createServer, Server } from 'node:http';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { SeoService } from '../../src/modules/seo/seo.service';
import { auth, bootApp, login, makeCategory, makePartner, makeStaff, resetData } from './helpers';

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const page = (o: {
  title?: string;
  meta?: string;
  h1?: string | null;
  body?: string;
  links?: string[];
  robots?: string;
}) =>
  `<!doctype html><html><head>${o.title === undefined ? '' : `<title>${o.title}</title>`}${o.meta ? `<meta name="description" content="${o.meta}">` : ''}${o.robots ? `<meta name="robots" content="${o.robots}">` : ''}<link rel="canonical" href="https://site.example/x"></head><body>${o.h1 === null ? '' : `<h1>${o.h1 ?? 'Heading'}</h1>`}<p>${o.body ?? words(220)}</p>${(o.links ?? []).map((l) => `<a href="${l}">l</a>`).join('')}</body></html>`;

const T = 'Personal loans compared across lenders | Fincaploan';
const M =
  'Compare personal loan rates, fees and eligibility from several lenders in one place, with the date each figure was checked.';

describe('SEO tool (e2e, real Postgres, local fixture site)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let site: Server;
  const srv = () => app.getHttpServer();
  // what the fixture site serves right now; tests change it to simulate edits and regressions
  const served: Record<string, { status?: number; html?: string }> = {};

  beforeAll(async () => {
    site = createServer((req, res) => {
      const r = served[req.url ?? ''];
      if (!r) {
        res.writeHead(404, { 'content-type': 'text/html' });
        return res.end('<h1>Not found</h1>');
      }
      res.writeHead(r.status ?? 200, { 'content-type': 'text/html' });
      res.end(r.html ?? '');
    });
    await new Promise<void>((ok) => site.listen(0, '127.0.0.1', ok));
    const port = (site.address() as { port: number }).port;
    process.env.SEO_CRAWL_BASE_URL = `http://127.0.0.1:${port}`;
    ({ app, prisma } = await bootApp());
  });
  beforeEach(async () => {
    await resetData(prisma);
    for (const k of Object.keys(served)) delete served[k];
  });
  afterAll(async () => {
    await app.close();
    await new Promise<void>((ok) => site.close(() => ok()));
    delete process.env.SEO_CRAWL_BASE_URL;
  });

  const admin = async (role = 'super_admin') => {
    const u = await makeStaff(prisma, [role]);
    return { id: u.id, token: (await login(app, u.email)).accessToken };
  };
  const call = (m: 'get' | 'post' | 'delete', path: string, token: string, body?: object) => {
    const r = request(srv())[m](`/api/v1${path}`).set(auth(token));
    return body ? r.send(body) : r;
  };
  const addPages = async (a: { token: string }, urls: string[]) => {
    for (const u of urls) await call('post', '/admin/seo/pages', a.token, { url: u }).expect(201);
  };
  const crawl = async (a: { token: string }, urls: string[]) =>
    (await call('post', '/admin/seo/crawl', a.token, { urls }).expect(200)).body.data;
  const issues = async (a: { token: string }, q = '') =>
    (await call('get', `/admin/seo/issues?pageSize=200${q}`, a.token).expect(200)).body.data as {
      url: string;
      code: string;
      severity: string;
    }[];

  it('crawls the raw server response and reports what a crawler would see, once per root cause', async () => {
    const a = await admin();
    served['/'] = { html: page({ title: T, meta: M, links: ['/products/x', '/missing'] }) };
    served['/products/x'] = {
      html: page({
        title: T,
        meta: 'Another description that is long enough to pass the minimum length rule for descriptions.',
      }),
    };
    served['/shell'] = {
      html: '<!doctype html><html><head><title>App</title></head><body><div id="root"></div></body></html>',
    };
    served['/nohead'] = { html: page({ title: 'Hi', h1: null, body: 'few words' }) };
    await addPages(a, ['/', '/products/x', '/shell', '/gone', '/nohead']);
    const sum = await crawl(a, ['/', '/products/x', '/shell', '/gone', '/nohead']);
    expect(sum).toMatchObject({ pages: 5, failed: 0 });

    const all = await issues(a);
    const codes = (u: string) =>
      all
        .filter((i) => i.url === u)
        .map((i) => i.code)
        .sort();
    expect(codes('/shell')).toEqual(['empty_shell']); // not four copies of the same root cause
    expect(all.find((i) => i.url === '/shell')!.severity).toBe('critical');
    expect(codes('/gone')).toEqual(['http_error']);
    expect(codes('/nohead')).toEqual(
      expect.arrayContaining(['no_h1', 'title_short', 'no_meta_description', 'thin_content']),
    );
    expect(codes('/')).toEqual(expect.arrayContaining(['broken_link', 'title_duplicate'])); // /missing is a 404; same title as /products/x
    expect(codes('/products/x')).toContain('title_duplicate');
  });

  it('an unreachable page is a warning about the crawl, never a missing-H1 verdict', async () => {
    const a = await admin();
    const seo = app.get(SeoService);
    const real = seo.fetchPage.bind(seo);
    jest.spyOn(seo, 'fetchPage').mockImplementation(async (p) =>
      p === '/down'
        ? {
            url: p,
            statusCode: null,
            error: 'timed out after 10s',
            ms: 10_000,
            redirectHops: 0,
            parsed: null,
            redirectTo: null,
          }
        : real(p),
    );
    await addPages(a, ['/down']);
    await crawl(a, ['/down']);
    const mine = (await issues(a)).filter((i) => i.url === '/down');
    expect(mine.map((i) => i.code)).toEqual(['fetch_failed']);
    expect(mine[0]!.severity).toBe('warning');
    jest.restoreAllMocks();
  });

  it('resolves an issue when the page is fixed, and keeps a dismissed issue dismissed', async () => {
    const a = await admin();
    served['/p'] = { html: page({ title: T, meta: M, h1: null }) };
    await addPages(a, ['/p']);
    await crawl(a, ['/p']);
    const noH1 = (await issues(a)).find((i) => i.code === 'no_h1')!;
    expect(noH1).toBeTruthy();
    await call(
      'post',
      `/admin/seo/issues/${(noH1 as unknown as { id: string }).id}/dismiss`,
      a.token,
      { reason: 'intentional: landing hero has no H1' },
    ).expect(200);
    await crawl(a, ['/p']);
    expect((await issues(a, '&state=open')).some((i) => i.code === 'no_h1')).toBe(false); // still dismissed, not re-raised
    expect((await issues(a, '&state=dismissed')).some((i) => i.code === 'no_h1')).toBe(true);

    served['/p'] = { html: page({ title: T, meta: M, h1: 'Fixed', robots: 'noindex' }) };
    await crawl(a, ['/p']);
    const open = (await issues(a, '&state=open')).map((i) => i.code);
    expect(open).toContain('noindex'); // the new problem is reported
    expect(open).not.toContain('no_h1'); // the fixed one is resolved
    expect((await issues(a, '&state=resolved')).some((i) => i.code === 'no_h1')).toBe(true); // the cause is gone, so it is resolved too
  });

  it('lists a broken link, creates the redirect in one call, and refuses a duplicate or a loop', async () => {
    const a = await admin();
    served['/'] = { html: page({ title: T, meta: M, links: ['/old-page'] }) };
    await addPages(a, ['/']);
    await crawl(a, ['/']);
    const bl = (await call('get', '/admin/seo/broken-links', a.token).expect(200)).body.data;
    expect(bl).toEqual([
      expect.objectContaining({ url: '/old-page', status: 404, linkedFrom: ['/'] }),
    ]);
    await call('post', '/admin/seo/broken-links/redirect', a.token, {
      from: '/old-page',
      to: '/new-page',
    }).expect(201);
    expect(await prisma.redirect.findUnique({ where: { fromPath: '/old-page' } })).toMatchObject({
      toPath: '/new-page',
      statusCode: 301,
    });
    await call('post', '/admin/seo/broken-links/redirect', a.token, {
      from: '/old-page',
      to: '/elsewhere',
    }).expect(400);
    await call('post', '/admin/seo/broken-links/redirect', a.token, {
      from: '/x',
      to: '/x',
    }).expect(400);
  });

  it('raises an alert when a page loses its H1 between crawls', async () => {
    const a = await admin();
    served['/p'] = { html: page({ title: T, meta: M }) };
    await addPages(a, ['/p']);
    await crawl(a, ['/p']);
    served['/p'] = { html: page({ title: T, meta: M, h1: null }) };
    await crawl(a, ['/p']);
    await call('post', '/admin/seo/jobs/alerts/run', a.token).expect(200);
    const alerts = (await call('get', '/admin/seo/alerts', a.token).expect(200)).body.data;
    expect(alerts.map((x: { code: string }) => x.code)).toContain('lost_h1');
    // running it again does not raise the same alert twice
    await call('post', '/admin/seo/jobs/alerts/run', a.token).expect(200);
    expect(
      (await call('get', '/admin/seo/alerts', a.token)).body.data.filter(
        (x: { code: string }) => x.code === 'lost_h1',
      ),
    ).toHaveLength(1);
  });

  describe('quoted figures', () => {
    async function content(slug: string, over: Record<string, unknown> = {}) {
      const u = await makeStaff(prisma, ['super_admin']);
      return prisma.contentPage.create({
        data: {
          publicId: `cnt_${slug}`,
          type: 'PAGE',
          slug,
          title: `Guide ${slug}`,
          bodyMarkdown:
            'We list [[fig:products.total=999]] products. Unknown: [[fig:ghost.count=5]].',
          metaDescription: 'Over [[fig:products.total=999]] products compared',
          status: 'PUBLISHED',
          createdBy: u.id,
          updatedBy: u.id,
          ...over,
        },
      });
    }
    async function visibleProduct() {
      const owner = await makeStaff(prisma, ['super_admin']);
      const cat = await makeCategory(prisma, 'personal_loan', 'LOAN');
      const partner = await makePartner(prisma, 'LENDER');
      return prisma.product.create({
        data: {
          publicId: 'prd_fig',
          slug: 'fig-product',
          categoryId: cat.id,
          partnerId: partner.id,
          name: 'Fig product',
          status: 'PUBLISHED',
          enabled: true,
          createdBy: owner.id,
          updatedBy: owner.id,
        },
      });
    }

    it('shows the live value to readers, corrects BOTH body and meta stores idempotently, and reports unknown figures', async () => {
      const a = await admin();
      await visibleProduct();
      await content('guide');
      // readers see the live number even though the stored text says 999
      const pub = await request(srv()).get('/api/v1/content/guide').expect(200);
      expect(pub.body.data.html).toContain('We list 1 products.');
      expect(pub.body.data.seo.description).toBe('Over 1 products compared');
      expect(pub.body.data.html).toContain('Unknown: 5.'); // an unknown figure falls back to the stored value, never a raw token

      const stats = (await call('get', '/admin/seo/figures', a.token).expect(200)).body.data;
      expect(stats).toMatchObject({ stale: 2, unknown: 1 });

      const dry = (await call('post', '/admin/seo/figures/correct', a.token, {}).expect(200)).body
        .data;
      expect(dry).toMatchObject({ applied: false, changed: 2 });
      expect(
        (await prisma.contentPage.findUniqueOrThrow({ where: { slug: 'guide' } })).bodyMarkdown,
      ).toContain('=999'); // dry run wrote nothing

      const first = (
        await call('post', '/admin/seo/figures/correct', a.token, { apply: true }).expect(200)
      ).body.data;
      expect(first).toMatchObject({
        applied: true,
        changed: 2,
        unknown: [expect.objectContaining({ name: 'ghost.count', field: 'bodyMarkdown' })],
      });
      const row = await prisma.contentPage.findUniqueOrThrow({ where: { slug: 'guide' } });
      expect(row.bodyMarkdown).toContain('[[fig:products.total=1]]');
      expect(row.metaDescription).toBe('Over [[fig:products.total=1]] products compared'); // the meta store was corrected too

      const second = (
        await call('post', '/admin/seo/figures/correct', a.token, { apply: true }).expect(200)
      ).body.data;
      expect(second).toMatchObject({ changed: 0, records: 0 }); // idempotent
    });

    it('updates a quoted figure when a product is added', async () => {
      await visibleProduct();
      await content('guide');
      expect((await request(srv()).get('/api/v1/content/guide')).body.data.html).toContain(
        'We list 1 products.',
      );
      const owner = await makeStaff(prisma, ['super_admin']);
      const cat = await makeCategory(prisma, 'personal_loan', 'LOAN');
      const partner = await makePartner(prisma, 'LENDER');
      await prisma.product.create({
        data: {
          publicId: 'prd_fig2',
          slug: 'fig-product-2',
          categoryId: cat.id,
          partnerId: partner.id,
          name: 'Fig two',
          status: 'PUBLISHED',
          enabled: true,
          createdBy: owner.id,
          updatedBy: owner.id,
        },
      });
      app
        .get(await import('../../src/modules/products/figure.service').then((m) => m.FigureService))
        .bust();
      expect((await request(srv()).get('/api/v1/content/guide')).body.data.html).toContain(
        'We list 2 products.',
      );
    });
  });

  describe('suggestions need a human, and use only text already on the page', () => {
    it('proposes meta from the entity itself, applies on accept, and refuses a stale proposal', async () => {
      const a = await admin();
      const owner = await makeStaff(prisma, ['super_admin']);
      const cat = await makeCategory(prisma, 'personal_loan', 'LOAN');
      const partner = await makePartner(prisma, 'LENDER');
      const p = await prisma.product.create({
        data: {
          publicId: 'prd_m',
          slug: 'meta-product',
          categoryId: cat.id,
          partnerId: partner.id,
          name: 'Meta Product',
          summary: 'An unsecured personal loan for salaried borrowers.',
          status: 'PUBLISHED',
          enabled: true,
          createdBy: owner.id,
          updatedBy: owner.id,
        },
      });
      const r = (await call('post', '/admin/seo/suggestions/meta', a.token).expect(200)).body.data;
      expect(r.created).toBe(2);
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).metaTitle,
      ).toBeNull(); // nothing applied yet
      const list = (await call('get', '/admin/seo/suggestions', a.token).expect(200)).body.data as {
        id: string;
        kind: string;
        proposed: string;
      }[];
      const title = list.find((s) => s.kind === 'meta_title')!;
      expect(title.proposed).toBe('Meta Product | Fincaploan');
      expect(list.find((s) => s.kind === 'meta_description')!.proposed).toBe(
        'An unsecured personal loan for salaried borrowers.',
      );
      await call('post', `/admin/seo/suggestions/${title.id}/decision`, a.token, {
        decision: 'apply',
      }).expect(200);
      expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).metaTitle).toBe(
        'Meta Product | Fincaploan',
      );
      await call('post', `/admin/seo/suggestions/${title.id}/decision`, a.token, {
        decision: 'apply',
      }).expect(409); // already decided

      // a proposal made against text that has since changed is refused
      const desc = list.find((s) => s.kind === 'meta_description')!;
      await prisma.product.update({
        where: { id: p.id },
        data: { metaDescription: 'Someone wrote this meanwhile.' },
      });
      await call('post', `/admin/seo/suggestions/${desc.id}/decision`, a.token, {
        decision: 'apply',
      }).expect(409);
      await call('post', `/admin/seo/suggestions/${desc.id}/decision`, a.token, {
        decision: 'reject',
      }).expect(200);
    });

    it('does not invent a description for a product that has no summary', async () => {
      const a = await admin();
      const owner = await makeStaff(prisma, ['super_admin']);
      const cat = await makeCategory(prisma, 'personal_loan', 'LOAN');
      const partner = await makePartner(prisma, 'LENDER');
      await prisma.product.create({
        data: {
          publicId: 'prd_n',
          slug: 'no-summary',
          categoryId: cat.id,
          partnerId: partner.id,
          name: 'No Summary',
          status: 'PUBLISHED',
          enabled: true,
          createdBy: owner.id,
          updatedBy: owner.id,
        },
      });
      await call('post', '/admin/seo/suggestions/meta', a.token).expect(200);
      const kinds = (
        (await call('get', '/admin/seo/suggestions', a.token)).body.data as { kind: string }[]
      ).map((s) => s.kind);
      expect(kinds).toEqual(['meta_title']);
    });

    it('suggests an internal link for a product named in an article, and inserts it only on accept', async () => {
      const a = await admin();
      const owner = await makeStaff(prisma, ['super_admin']);
      const cat = await makeCategory(prisma, 'personal_loan', 'LOAN');
      const partner = await makePartner(prisma, 'LENDER');
      await prisma.product.create({
        data: {
          publicId: 'prd_l',
          slug: 'flex-loan-plus',
          categoryId: cat.id,
          partnerId: partner.id,
          name: 'Flex Loan Plus',
          status: 'PUBLISHED',
          enabled: true,
          createdBy: owner.id,
          updatedBy: owner.id,
        },
      });
      const c = await prisma.contentPage.create({
        data: {
          publicId: 'cnt_l',
          type: 'ARTICLE',
          slug: 'borrow-guide',
          title: 'Borrow guide',
          bodyMarkdown: 'Many people ask about Flex Loan Plus before applying.',
          status: 'PUBLISHED',
          createdBy: owner.id,
          updatedBy: owner.id,
        },
      });
      const r = (await call('post', '/admin/seo/suggestions/links', a.token).expect(200)).body.data;
      expect(r.created).toBeGreaterThanOrEqual(1);
      expect(
        (await prisma.contentPage.findUniqueOrThrow({ where: { id: c.id } })).bodyMarkdown,
      ).not.toContain('](');
      const sug = (
        (await call('get', '/admin/seo/suggestions', a.token)).body.data as {
          id: string;
          kind: string;
          destination: string;
        }[]
      ).find((s) => s.destination === '/products/flex-loan-plus')!;
      await call('post', `/admin/seo/suggestions/${sug.id}/decision`, a.token, {
        decision: 'apply',
      }).expect(200);
      expect(
        (await prisma.contentPage.findUniqueOrThrow({ where: { id: c.id } })).bodyMarkdown,
      ).toContain('[Flex Loan Plus](/products/flex-loan-plus)');
    });
  });

  it('recrawls only the pages edited since their last crawl', async () => {
    const a = await admin();
    const owner = await makeStaff(prisma, ['super_admin']);
    const cat = await makeCategory(prisma, 'personal_loan', 'LOAN');
    const partner = await makePartner(prisma, 'LENDER');
    const mk = (slug: string) =>
      prisma.product.create({
        data: {
          publicId: `prd_${slug}`,
          slug,
          categoryId: cat.id,
          partnerId: partner.id,
          name: slug,
          status: 'PUBLISHED',
          enabled: true,
          createdBy: owner.id,
          updatedBy: owner.id,
        },
      });
    const edited = await mk('edited-product');
    await mk('untouched-product');
    served['/products/edited-product'] = { html: page({ title: T, meta: M }) };
    served['/products/untouched-product'] = {
      html: page({ title: `${T} two`, meta: `${M} Different.` }),
    };
    for (const slug of ['edited-product', 'untouched-product'])
      await prisma.seoPage.create({
        data: { url: `/products/${slug}`, entityType: 'product', entityKey: slug },
      });
    await crawl(a, ['/products/edited-product', '/products/untouched-product']);
    expect(
      (await call('post', '/admin/seo/jobs/recrawl_edited/run', a.token).expect(200)).body.data
        .status,
    ).toBe('SKIPPED'); // nothing edited yet

    await new Promise((r) => setTimeout(r, 20));
    await prisma.product.update({ where: { id: edited.id }, data: { name: 'renamed' } }); // bumps updatedAt past the last crawl
    served['/products/edited-product'] = { html: page({ title: T, meta: M, h1: null }) };
    const before = await prisma.seoCrawl.count();
    const run = (await call('post', '/admin/seo/jobs/recrawl_edited/run', a.token).expect(200)).body
      .data;
    expect(run.status).toBe('OK');
    expect(run.result.pages).toBe(1); // only the edited page, not the other
    expect(await prisma.seoCrawl.count()).toBe(before + 1);
    expect(
      (await issues(a)).some((i) => i.url === '/products/edited-product' && i.code === 'no_h1'),
    ).toBe(true);
  });

  it('records job runs, never overlaps a running job, and marks an orphaned run INTERRUPTED', async () => {
    const a = await admin();
    const ok = (await call('post', '/admin/seo/jobs/gsc_ingest/run', a.token).expect(200)).body
      .data;
    expect(ok.status).toBe('SKIPPED'); // honest: Search Console is not configured
    expect(JSON.stringify(ok.result)).toContain('not configured');
    await prisma.seoJobRun.create({ data: { job: 'alerts', trigger: 'cron', status: 'RUNNING' } });
    expect(
      (await call('post', '/admin/seo/jobs/alerts/run', a.token).expect(200)).body.data,
    ).toMatchObject({ status: 'SKIPPED', result: { reason: 'already running' } });
    expect(await app.get(SeoService).markInterrupted()).toBe(1);
    expect(
      (await call('post', '/admin/seo/jobs/alerts/run', a.token).expect(200)).body.data.status,
    ).toBe('OK');
    await call('post', '/admin/seo/jobs/nope/run', a.token).expect(404);
    const jobs = (await call('get', '/admin/seo/jobs', a.token).expect(200)).body.data as {
      key: string;
      cron: string;
    }[];
    expect(jobs.map((j) => j.key)).toEqual(
      expect.arrayContaining([
        'site_crawl',
        'gsc_ingest',
        'figures_check',
        'alerts',
        'keyword_research',
        'competitor_refresh',
        'pagespeed',
        'weekly_report',
        'recrawl_edited',
      ]),
    );
  });

  it('exports the content sheet, shows a diff, and applies only the accepted rows (body only on drafts)', async () => {
    const a = await admin();
    const owner = await makeStaff(prisma, ['super_admin']);
    await prisma.contentPage.create({
      data: {
        publicId: 'cnt_a',
        type: 'PAGE',
        slug: 'draft-page',
        title: 'Draft page',
        bodyMarkdown: 'old body',
        status: 'DRAFT',
        createdBy: owner.id,
        updatedBy: owner.id,
      },
    });
    await prisma.contentPage.create({
      data: {
        publicId: 'cnt_b',
        type: 'PAGE',
        slug: 'live-page',
        title: 'Live page',
        bodyMarkdown: 'live body',
        status: 'PUBLISHED',
        createdBy: owner.id,
        updatedBy: owner.id,
      },
    });
    const exp = await call('get', '/admin/seo/content-sheet', a.token)
      .buffer(true)
      .parse((res, cb) => {
        const c: Buffer[] = [];
        res.on('data', (d: Buffer) => c.push(d));
        res.on('end', () => cb(null, Buffer.concat(c)));
      })
      .expect(200);
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(exp.body as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Content')!;
    ws.eachRow((row, n) => {
      if (n === 1) return;
      if (row.getCell(1).value === 'draft-page') row.getCell(7).value = 'new body';
      if (row.getCell(1).value === 'live-page') {
        row.getCell(7).value = 'sneaky body edit';
        row.getCell(6).value =
          'A better meta description for the live page that is long enough to be useful in results.';
      }
    });
    const file = Buffer.from(await wb.xlsx.writeBuffer());
    const dry = (
      await request(srv())
        .post('/api/v1/admin/seo/content-sheet/import')
        .set(auth(a.token))
        .attach('file', file, 'c.xlsx')
        .expect(200)
    ).body.data;
    expect(dry.applied).toBe(0);
    expect(
      dry.diffs.find(
        (d: { slug: string; field: string }) =>
          d.slug === 'live-page' && d.field === 'bodyMarkdown',
      ),
    ).toMatchObject({ allowed: false });
    expect(
      dry.diffs.find(
        (d: { slug: string; field: string }) =>
          d.slug === 'live-page' && d.field === 'metaDescription',
      ),
    ).toMatchObject({ allowed: true });
    expect(
      (await prisma.contentPage.findUniqueOrThrow({ where: { slug: 'draft-page' } })).bodyMarkdown,
    ).toBe('old body'); // nothing written yet

    const done = (
      await request(srv())
        .post('/api/v1/admin/seo/content-sheet/import')
        .set(auth(a.token))
        .field('accept', 'draft-page,live-page')
        .attach('file', file, 'c.xlsx')
        .expect(200)
    ).body.data;
    expect(done.applied).toBe(2);
    expect(
      (await prisma.contentPage.findUniqueOrThrow({ where: { slug: 'draft-page' } })).bodyMarkdown,
    ).toBe('new body');
    const live = await prisma.contentPage.findUniqueOrThrow({ where: { slug: 'live-page' } });
    expect(live.bodyMarkdown).toBe('live body'); // refused: a published page's body does not change through the sheet
    expect(live.metaDescription).toContain('A better meta description');
  });

  it('needs seo permissions, and the Today/overview reflect only what exists', async () => {
    const lm = await admin('lead_manager');
    await call('get', '/admin/seo/overview', lm.token).expect(403);
    const a = await admin();
    const ov = (await call('get', '/admin/seo/overview', a.token).expect(200)).body.data;
    expect(ov.integrations.searchConsole.configured).toBe(false); // never a fabricated "connected"
    expect(ov.scheduler).toBe('off');
  });
});
