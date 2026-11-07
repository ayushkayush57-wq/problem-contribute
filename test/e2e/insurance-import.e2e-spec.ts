import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { INSURANCE_EXAMPLE, INSURANCE_HEADERS } from '../../src/modules/imports/insurance-import';
import { csvRow } from '../../src/common/utils/csv';
import { auth, bootApp, resetData } from './helpers';
import { Fixtures } from './fixtures';

describe('INSURANCE_PRODUCTS import (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let f: Fixtures;
  const api = (m: 'get' | 'post', path: string, token?: string, body?: object) =>
    f.api(m, path, token, body);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    f = new Fixtures(app, prisma);
  });
  beforeEach(async () => {
    await resetData(prisma);
  });
  afterAll(async () => {
    await app.close();
  });

  const upload = (token: string, kind: string, csv: string | Buffer, name = 'ins.csv') =>
    request(app.getHttpServer())
      .post('/api/v1/admin/imports')
      .set(auth(token))
      .field('kind', kind)
      .attach('file', Buffer.isBuffer(csv) ? csv : Buffer.from(csv), { filename: name });

  const base = (over: Record<string, string> = {}): Record<string, string> => ({
    ...Object.fromEntries(INSURANCE_HEADERS.map((h, i) => [h, INSURANCE_EXAMPLE[i]!])),
    categoryKey: 'health_insurance',
    partnerPublicId: 'prt_insurer',
    ...over,
  });
  const csv = (rows: Record<string, string>[], extra: string[] = []) =>
    csvRow([...INSURANCE_HEADERS, ...extra]) +
    rows.map((r) => csvRow([...INSURANCE_HEADERS, ...extra].map((h) => r[h] ?? ''))).join('');

  async function seed() {
    await prisma.productCategory.create({
      data: {
        key: 'health_insurance',
        name: 'Health',
        vertical: 'INSURANCE',
        attributeSchema: [{ key: 'network_hospitals', label: 'Network hospitals', type: 'number' }],
      },
    });
    await prisma.productCategory.create({
      data: { key: 'personal_loan', name: 'PL', vertical: 'LOAN' },
    });
    const mk = (publicId: string, type: 'INSURER' | 'DISTRIBUTOR' | 'LENDER') =>
      prisma.partner.create({
        data: { publicId, legalName: publicId, displayName: publicId, type },
      });
    await mk('prt_insurer', 'INSURER');
    await mk('prt_distrib', 'DISTRIBUTOR');
    await mk('prt_lender', 'LENDER');
  }

  const job = async (token: string, id: string) =>
    (await api('get', `/admin/imports/${id}`, token).expect(200)).body.data;
  const rowsOf = async (token: string, id: string) =>
    (await api('get', `/admin/imports/${id}/rows`, token).expect(200)).body.data as {
      rowNumber: number;
      status: string;
      errors: string[];
    }[];

  it('serves a template matching the real columns and validates headers', async () => {
    const up = await f.staff(['data_steward']);
    const t = await request(app.getHttpServer())
      .get('/api/v1/admin/imports/templates/insurance_products')
      .set(auth(up.token))
      .expect(200);
    expect(t.headers['content-disposition']).toContain('insurance-products-import-template.csv');
    const lines = t.text.trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(INSURANCE_HEADERS.join(','));
    expect(lines[0]).toContain('policyType,minCoverMinor');
    await api('get', '/admin/imports/templates/nope', up.token).expect(404);

    // wrong header: missing required + unknown
    const bad = (
      await upload(up.token, 'INSURANCE_PRODUCTS', 'categoryKey,name,hax\nx,y,z\n').expect(201)
    ).body.data;
    // header-only wrong file also fails
    const bad2 = (await upload(up.token, 'INSURANCE_PRODUCTS', 'categoryKey,name\n').expect(201))
      .body.data;
    // PRODUCTS header is not accepted for the insurance kind
    const bad3 = (
      await upload(
        up.token,
        'INSURANCE_PRODUCTS',
        'categoryKey,partnerPublicId,name,dataSource,lastVerifiedAt\n',
      ).expect(201)
    ).body.data;
    await f.drain();
    for (const b of [bad, bad2, bad3]) {
      const j = await job(up.token, b.id);
      expect(j.status).toBe('FAILED');
      expect(j.error).toMatch(/Header mismatch/);
    }
    expect((await job(up.token, bad.id)).error).toMatch(/Unexpected: \[hax\]/);
    // an Excel file renamed to .csv is refused with a CSV hint
    const x = await upload(
      up.token,
      'INSURANCE_PRODUCTS',
      Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14]),
    ).expect(400);
    expect(JSON.stringify(x.body)).toMatch(/CSV/);
  });

  it('validates rows, detects duplicates, hardens formulas, commits as DRAFT through the product service, retries and exposes original values in errors.csv', async () => {
    await seed();
    await prisma.product.count();
    const up = await f.staff(['data_steward']);
    const ok = await f.staff(['data_steward']);
    // existing product in DB for DB-duplicate detection
    const admin = await prisma.user.findFirstOrThrow();
    const cat = await prisma.productCategory.findUniqueOrThrow({
      where: { key: 'health_insurance' },
    });
    const insurer = await prisma.partner.findUniqueOrThrow({ where: { publicId: 'prt_insurer' } });
    await prisma.product.create({
      data: {
        publicId: 'prd_existing',
        slug: 'taken-slug',
        name: 'Already There',
        categoryId: cat.id,
        partnerId: insurer.id,
        createdBy: admin.id,
        updatedBy: admin.id,
        insurance: { create: { policyType: 'HEALTH' } },
      },
    });
    const rows = [
      /* 2 */ base({
        name: 'Imported Health Alpha',
        slug: 'imported-health-alpha',
        attr_network_hospitals: '5000',
      }),
      /* 3 */ base({ name: 'Imported Health Beta', partnerPublicId: 'prt_distrib' }),
      /* 4 */ base({ name: 'Bad Cover', minCoverMinor: '900', maxCoverMinor: '100' }),
      /* 5 */ base({ name: 'Bad Ages', minEntryAge: '70', maxEntryAge: '60' }),
      /* 6 */ base({ name: 'Bad Age Range', maxEntryAge: '101' }),
      /* 7 */ base({ name: 'Bad Term', minTermYears: '5', maxTermYears: '2' }),
      /* 8 */ base({ name: 'Bad Copay', copayPercent: '101' }),
      /* 9 */ base({ name: 'Decimal Money', minCoverMinor: '100.50' }),
      /* 10 */ base({ name: 'Wrong Vertical', categoryKey: 'personal_loan' }),
      /* 11 */ base({ name: 'Wrong Partner', partnerPublicId: 'prt_lender' }),
      /* 12 */ base({ name: 'Imported Health Alpha' }), // in-file duplicate name
      /* 13 */ base({ name: 'Slug Dup', slug: 'imported-health-alpha' }), // in-file duplicate slug
      /* 14 */ base({ name: 'Already There' }), // DB duplicate name for the partner
      /* 15 */ base({ name: 'Slug In DB', slug: 'taken-slug' }),
      /* 16 */ base({ name: '=HYPERLINK("http://evil","x")' }),
      /* 17 */ base({ name: 'Semicolon Formula', exclusions: 'Fine;=cmd|calc' }),
      /* 18 */ base({ name: 'Http Link', partnerApplyUrl: 'http://insecure.example.test' }),
      /* 19 */ base({ name: 'JS Link', partnerApplyUrl: 'javascript:alert(1)' }),
      /* 20 */ base({ name: 'No Verified', lastVerifiedAt: '' }),
      /* 21 */ base({ name: 'Future Verified', lastVerifiedAt: '2999-01-01' }),
      /* 22 */ base({ name: 'Unknown Attr', attr_not_declared: '1' }),
      /* 23 */ base({ name: 'Unknown Category', categoryKey: 'nope_cat' }),
    ];
    // the CSV writer would neutralise a leading '=', so restore the raw formula cell the way a hostile file has it
    const file = csv(rows, ['attr_network_hospitals', 'attr_not_declared']).replace(
      '"\'=HYPERLINK',
      '"=HYPERLINK',
    );
    expect(file).toContain('"=HYPERLINK');
    const created = (await upload(up.token, 'INSURANCE_PRODUCTS', file).expect(201)).body.data;
    await f.drain();
    const j = await job(up.token, created.id);
    expect(j).toMatchObject({
      status: 'PREVIEW_READY',
      totalRows: 22,
      validRows: 2,
      invalidRows: 20,
    });
    expect(j.storageKey).toBeUndefined();
    expect(j.createdByEmail).toMatch(/@example\.test$/);
    expect(await prisma.product.count()).toBe(1); // dry run creates nothing

    const rr = await rowsOf(up.token, created.id);
    const by = (n: number) => rr.find((r) => r.rowNumber === n)!;
    expect(by(2).status).toBe('VALID');
    expect(by(3).status).toBe('VALID');
    expect(by(4).errors.join()).toMatch(/minCoverMinor must be <= maxCoverMinor/);
    expect(by(5).errors.join()).toMatch(/minEntryAge must be <= maxEntryAge/);
    expect(by(6).errors.join()).toMatch(/maxEntryAge/);
    expect(by(7).errors.join()).toMatch(/minTermYears must be <= maxTermYears/);
    expect(by(8).errors.join()).toMatch(/copayPercent/);
    expect(by(9).errors.join()).toMatch(/minCoverMinor: must be a whole number/);
    expect(by(10).errors.join()).toMatch(/LOAN category, not INSURANCE/);
    expect(by(11).errors.join()).toMatch(/LENDER cannot offer insurance/);
    expect(by(12).status).toBe('DUPLICATE');
    expect(by(13).status).toBe('DUPLICATE');
    expect(by(14).status).toBe('INVALID');
    expect(by(14).errors.join()).toMatch(/already has a product with this name/);
    expect(by(15).errors.join()).toMatch(/slug: already in use/);
    expect(by(16).errors.join()).toMatch(/must not start with =/);
    expect(by(17).errors.join()).toMatch(/exclusions: must not start with/);
    expect(by(18).errors.join()).toMatch(/partnerApplyUrl/);
    expect(by(19).errors.join()).toMatch(/partnerApplyUrl/);
    expect(by(20).errors.join()).toMatch(/lastVerifiedAt/);
    expect(by(21).errors.join()).toMatch(/future/);
    expect(by(22).errors.join()).toMatch(/not declared in this category/);
    expect(by(23).errors.join()).toMatch(/unknown category/);

    // four eyes + invalid rows need skipInvalid
    await api('post', `/admin/imports/${created.id}/commit`, up.token, {
      skipInvalid: true,
    }).expect(403);
    await api('post', `/admin/imports/${created.id}/commit`, ok.token, {}).expect(400);
    await api('post', `/admin/imports/${created.id}/commit`, ok.token, {
      skipInvalid: true,
    }).expect(200);
    await f.drain();
    const done = await job(ok.token, created.id);
    expect(done).toMatchObject({ status: 'COMPLETED', appliedRows: 2, failedRows: 0 });
    expect(done.committedByEmail).toBeTruthy();

    const made = await prisma.product.findMany({
      where: { name: { startsWith: 'Imported Health' } },
      include: { insurance: true, attributes: true, revisions: true },
      orderBy: { name: 'asc' },
    });
    expect(made).toHaveLength(2);
    expect(made.every((p) => p.status === 'DRAFT')).toBe(true);
    const alpha = made[0]!;
    expect(alpha.slug).toBe('imported-health-alpha');
    expect(alpha.insurance).toMatchObject({
      policyType: 'HEALTH',
      minCoverMinor: 50_000_000n,
      maxCoverMinor: 1_000_000_000n,
      minEntryAge: 18,
      maxEntryAge: 65,
      premiumFrequencies: ['MONTHLY', 'YEARLY'],
      waitingPeriodDays: 30,
      copayPercent: 10,
      roomRentLimit: 'Single private room',
    });
    expect(alpha.insurance!.premiumNote).toMatch(/^Indicative only/);
    expect(alpha.insurance!.exclusions).toHaveLength(2);
    expect(alpha.benefits).toEqual(['Cashless hospitalisation', 'Day-care procedures']);
    expect(alpha.partnerApplyUrl).toBe('https://insurer.example.test/apply');
    expect(alpha.createdBy).toBe(up.id); // applied as the uploader through ProductsService
    expect(alpha.revisions).toHaveLength(1);
    expect(alpha.attributes).toHaveLength(1);
    expect(Number(alpha.attributes[0]!.valueNum)).toBe(5000);
    expect(alpha.attributes[0]!.key).toBe('network_hospitals');
    expect(
      await prisma.auditLog.count({ where: { action: 'product.created', entityId: alpha.id } }),
    ).toBe(1);

    // audit history for the import
    const hist = (await api('get', `/admin/imports/${created.id}/history`, ok.token).expect(200))
      .body.data;
    expect(hist.map((h: { action: string }) => h.action)).toEqual([
      'import.uploaded',
      'import.validated',
      'import.committed',
      'import.completed',
    ]);
    expect(hist[0].actorEmail).toMatch(/@example\.test$/);

    // errors.csv: row,status,errors first, then the original cells; formulas neutralised
    const errs = await request(app.getHttpServer())
      .get(`/api/v1/admin/imports/${created.id}/errors.csv`)
      .set(auth(ok.token))
      .expect(200);
    const lines = errs.text.split('\n');
    expect(lines[0]).toBe(
      [
        'row',
        'status',
        'errors',
        ...INSURANCE_HEADERS,
        'attr_network_hospitals',
        'attr_not_declared',
      ].join(','),
    );
    expect(errs.text).toContain('Bad Cover');
    expect(errs.text).toContain('900');
    expect(errs.text).toMatch(
      /\n4,INVALID,.*minCoverMinor must be <= maxCoverMinor.*,health_insurance,prt_insurer,Bad Cover,/,
    );
    expect(errs.text).not.toMatch(/(^|,|\n)=HYPERLINK/);
    expect(errs.text).toContain("'=HYPERLINK");
    expect(errs.text).not.toContain('Imported Health Beta'); // applied rows are not listed

    // list: paginated, no storage key, uploader resolved
    const list = (
      await api('get', '/admin/imports?pageSize=1&kind=INSURANCE_PRODUCTS', ok.token).expect(200)
    ).body;
    expect(list.meta).toEqual({ page: 1, pageSize: 1, total: 1 });
    expect(list.data[0].storageKey).toBeUndefined();
    expect(list.data[0].createdByEmail).toBeTruthy();
  });

  it('retry-failed re-applies rows that failed at commit, and rollback archives untouched drafts', async () => {
    await seed();
    const up = await f.staff(['data_steward']);
    const ok = await f.staff(['data_steward']);
    const created = (
      await upload(
        up.token,
        'INSURANCE_PRODUCTS',
        csv([
          base({ name: 'Retry Plan One' }),
          base({ name: 'Retry Plan Two', partnerPublicId: 'prt_distrib' }),
        ]),
      ).expect(201)
    ).body.data;
    await f.drain();
    expect((await job(up.token, created.id)).validRows).toBe(2);
    // category goes inactive between preview and commit: both rows fail at apply time
    await prisma.productCategory.update({
      where: { key: 'health_insurance' },
      data: { active: false },
    });
    await api('post', `/admin/imports/${created.id}/commit`, ok.token, {}).expect(200);
    await f.drain();
    expect(await job(ok.token, created.id)).toMatchObject({
      status: 'COMPLETED',
      appliedRows: 0,
      failedRows: 2,
    });
    expect(await prisma.product.count()).toBe(0);
    const errs = await request(app.getHttpServer())
      .get(`/api/v1/admin/imports/${created.id}/errors.csv`)
      .set(auth(ok.token))
      .expect(200);
    expect(errs.text).toContain('Retry Plan One'); // original values for FAILED rows too
    expect(errs.text).toMatch(/FAILED,.*inactive category/i);

    await prisma.productCategory.update({
      where: { key: 'health_insurance' },
      data: { active: true },
    });
    await api('post', `/admin/imports/${created.id}/retry-failed`, ok.token).expect(200);
    await f.drain();
    expect(await job(ok.token, created.id)).toMatchObject({
      status: 'COMPLETED',
      appliedRows: 2,
      failedRows: 0,
    });
    const prods = await prisma.product.findMany({ where: { name: { startsWith: 'Retry Plan' } } });
    expect(prods).toHaveLength(2);
    expect(prods.every((p) => p.status === 'DRAFT')).toBe(true);

    await prisma.product.update({ where: { id: prods[0]!.id }, data: { status: 'IN_REVIEW' } });
    const rb = await api('post', `/admin/imports/${created.id}/rollback`, ok.token).expect(200);
    expect(rb.body.data).toEqual({ archived: 1, keptBecauseProgressed: 1 });
    expect((await job(ok.token, created.id)).status).toBe('ROLLED_BACK');
  });

  it('does not change PRODUCTS: its template and header rules are untouched; unauthorised users are refused', async () => {
    const up = await f.staff(['data_steward']);
    const t = await request(app.getHttpServer())
      .get('/api/v1/admin/imports/templates/products')
      .set(auth(up.token))
      .expect(200);
    expect(t.text.split('\n')[0]).toContain(
      'categoryKey,partnerPublicId,name,slug,summary,dataSource,lastVerifiedAt,disclaimers,documentsRequired,loanType,minAmountMinor,maxAmountMinor,minRateBps,maxRateBps,minTenureMonths,maxTenureMonths,policyType,minCoverMinor,maxCoverMinor,waitingPeriodDays,exclusions',
    );
    const agent = await f.staff(['sales_agent']);
    await upload(agent.token, 'INSURANCE_PRODUCTS', csv([])).expect(403);
    await api('get', '/admin/imports/templates/insurance_products', agent.token).expect(403);
  });
});
