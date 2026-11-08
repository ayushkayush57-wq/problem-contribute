import { validateEnv } from '../../src/config/env';
import { HttpGenericOcr } from '../../src/integrations/ocr/ocr.http';
import {
  EXTRACTION_FIELDS,
  isExtractable,
  sanitizeOcrFields,
} from '../../src/integrations/ocr/ocr.port';
import { SimulatorOcr } from '../../src/integrations/ocr/ocr.simulator';
import {
  bandFloorMinor,
  combinedCoApplicantIncomeMinor,
  inviteUsable,
} from '../../src/modules/co-applicant/co-applicant.rules';
import {
  canMove,
  checkDecision,
  maskEmail,
  normalizeEmployer,
} from '../../src/modules/employer-verification/employer.rules';
import {
  checkFile,
  cleanFilename,
  cleanLabel,
  containsFullAadhaar,
  detectMime,
  expiryState,
  prefillPatch,
  screenForAadhaar,
  verhoeffValid,
  VAULT_MAX_BYTES,
  warningsFor,
} from '../../src/modules/vault/vault.validators';

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(20, 1)]);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(20, 2),
]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20, 3)]);

// A Verhoeff-valid, 12-digit, first-digit-2..9 number (synthetic, not a real person's Aadhaar).
function withVerhoeff(prefix11: string): string {
  for (let d = 0; d < 10; d++) if (verhoeffValid(prefix11 + d)) return prefix11 + d;
  throw new Error('unreachable');
}
const AADHAAR_LIKE = withVerhoeff('23456789012');

describe('vault validators', () => {
  it('sniffs content, ignoring any declared type', () => {
    expect(detectMime(PDF)).toBe('application/pdf');
    expect(detectMime(PNG)).toBe('image/png');
    expect(detectMime(JPG)).toBe('image/jpeg');
    expect(detectMime(Buffer.from('MZ\x90\x00 an executable'))).toBeNull();
    expect(detectMime(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBeNull(); // truncated PNG signature
  });

  it('checks size, type and photo kind', () => {
    expect(checkFile('SALARY_SLIP', PDF)).toEqual({ ok: true, mime: 'application/pdf' });
    expect(checkFile('PHOTO', JPG)).toEqual({ ok: true, mime: 'image/jpeg' });
    expect(checkFile('PHOTO', PDF).ok).toBe(false);
    expect(checkFile('OTHER', Buffer.alloc(0)).ok).toBe(false);
    expect(checkFile('OTHER', Buffer.alloc(VAULT_MAX_BYTES + 1, 0x25)).ok).toBe(false);
    expect(checkFile('OTHER', Buffer.from('plain text')).ok).toBe(false);
  });

  it('recognises a full Aadhaar-like number and ignores other digits', () => {
    expect(verhoeffValid(AADHAAR_LIKE)).toBe(true);
    expect(containsFullAadhaar(AADHAAR_LIKE)).toBe(true);
    const spaced = `${AADHAAR_LIKE.slice(0, 4)} ${AADHAAR_LIKE.slice(4, 8)} ${AADHAAR_LIKE.slice(8)}`;
    expect(containsFullAadhaar(`card ${spaced} issued`)).toBe(true);
    expect(containsFullAadhaar('XXXX XXXX 1234')).toBe(false);
    expect(containsFullAadhaar('ref 1234567890')).toBe(false);
    expect(containsFullAadhaar('0123 4567 8901')).toBe(false); // first digit 0/1 is never an Aadhaar
    expect(containsFullAadhaar(`${AADHAAR_LIKE}9`)).toBe(false); // 13 digits
  });

  it('screens label, filename and the PDF text layer', () => {
    expect(screenForAadhaar({ label: `mine ${AADHAAR_LIKE}` })).toBe(true);
    expect(screenForAadhaar({ filename: `${AADHAAR_LIKE}.pdf` })).toBe(true);
    expect(screenForAadhaar({ data: Buffer.from(`%PDF-1.4 (${AADHAAR_LIKE})`) })).toBe(true);
    expect(screenForAadhaar({ data: PNG })).toBe(false);
    expect(screenForAadhaar({ label: 'Salary slip Sep', filename: 'slip.pdf', data: PDF })).toBe(
      false,
    );
  });

  it('warns for Aadhaar-adjacent kinds', () => {
    expect(warningsFor('AADHAAR_MASKED').join(' ')).toMatch(/masked Aadhaar/);
    expect(warningsFor('ADDRESS_PROOF').length).toBe(1);
    expect(warningsFor('SALARY_SLIP')).toEqual([]);
  });

  it('cleans labels and filenames', () => {
    expect(cleanLabel('  <b>Hi</b>\u0007 there  ')).toBe('bHi/b there');
    expect(cleanLabel('   ')).toBeUndefined();
    expect(cleanLabel('x'.repeat(200))?.length).toBe(80);
    expect(cleanFilename('../../etc/pass wd.pdf')).toBe('.._.._etc_pass wd.pdf');
    expect(cleanFilename('')).toBe('document');
  });

  it('tracks expiry', () => {
    const now = new Date('2026-11-08T00:00:00Z');
    expect(expiryState(null, now)).toBe('NONE');
    expect(expiryState(new Date('2026-11-07T00:00:00Z'), now)).toBe('EXPIRED');
    expect(expiryState(new Date('2026-11-20T00:00:00Z'), now)).toBe('EXPIRING_SOON');
    expect(expiryState(new Date('2027-06-01T00:00:00Z'), now)).toBe('VALID');
  });

  it('maps confirmed extraction fields to an eligibility patch', () => {
    expect(
      prefillPatch('SALARY_SLIP', {
        employerName: 'Acme',
        netMonthlyMinor: '5000000',
        month: '2026-09',
      }),
    ).toEqual({ employerName: 'Acme', netMonthlyIncomeMinor: 5000000 });
    expect(prefillPatch('ADDRESS_PROOF', { pincode: '411001', city: 'Pune', state: 'MH' })).toEqual(
      {
        pincode: '411001',
        city: 'Pune',
      },
    );
    expect(prefillPatch('SALARY_SLIP', { netMonthlyMinor: 'abc' })).toEqual({});
    expect(prefillPatch('BANK_STATEMENT', { avgBalanceMinor: '100' })).toEqual({});
  });
});

describe('OCR port and adapters', () => {
  it('simulator is deterministic, simulated and per-kind', async () => {
    const sim = new SimulatorOcr();
    const a = await sim.extract({
      kind: 'SALARY_SLIP',
      mime: 'application/pdf',
      data: PDF,
      referenceId: 'v1',
    });
    const b = await sim.extract({
      kind: 'SALARY_SLIP',
      mime: 'application/pdf',
      data: PDF,
      referenceId: 'v2',
    });
    expect(a).toEqual(b);
    expect(a.simulated).toBe(true);
    expect(sim.isSimulator).toBe(true);
    expect(a.fields.map((f) => f.name).sort()).toEqual(
      Object.keys(EXTRACTION_FIELDS.SALARY_SLIP!).sort(),
    );
    expect(a.overallConfidenceBps).toBeGreaterThan(0);
    const other = await sim.extract({
      kind: 'SALARY_SLIP',
      mime: 'application/pdf',
      data: PNG,
      referenceId: 'v3',
    });
    expect(other.fields).not.toEqual(a.fields);
    const photo = await sim.extract({
      kind: 'PHOTO',
      mime: 'image/png',
      data: PNG,
      referenceId: 'v4',
    });
    expect(photo.fields).toEqual([]);
    const pan = await sim.extract({ kind: 'PAN', mime: 'image/png', data: PNG, referenceId: 'v5' });
    expect(pan.fields.find((f) => f.name === 'panNumber')?.value).toMatch(/^[A-Z]{5}\d{4}[A-Z]$/);
    const aad = await sim.extract({
      kind: 'AADHAAR_MASKED',
      mime: 'image/png',
      data: PNG,
      referenceId: 'v6',
    });
    expect(aad.fields.find((f) => f.name === 'aadhaarLast4')?.value).toMatch(/^\d{4}$/);
  });

  it('sanitises vendor output: unknown names, bad values, duplicates and Aadhaar numbers are dropped', () => {
    const out = sanitizeOcrFields('AADHAAR_MASKED', [
      { name: 'aadhaarLast4', value: '1234', confidenceBps: 9000 },
      { name: 'aadhaarLast4', value: '9999', confidenceBps: 9000 },
      { name: 'aadhaarNumber', value: AADHAAR_LIKE, confidenceBps: 9000 },
      { name: 'fullName', value: `Asha ${AADHAAR_LIKE}`, confidenceBps: 9000 },
      { name: 'pincode', value: 'abc', confidenceBps: 9000 },
      { name: 'state', value: 'Kerala', confidenceBps: 99999 },
    ]);
    expect(out).toEqual([
      { name: 'aadhaarLast4', value: '1234', confidenceBps: 9000 },
      { name: 'state', value: 'Kerala', confidenceBps: 10000 },
    ]);
    expect(sanitizeOcrFields('OTHER', [{ name: 'x', value: 'y', confidenceBps: 1 }])).toEqual([]);
    expect(isExtractable('PAN')).toBe(true);
    expect(isExtractable('PHOTO')).toBe(false);
  });

  it('http_generic adapter validates the reply and filters it', async () => {
    const http = {
      request: jest.fn().mockResolvedValue({
        fields: [
          { name: 'pincode', value: '411001', confidenceBps: 9100 },
          { name: 'bogus', value: 'x', confidenceBps: 5000 },
        ],
      }),
    };
    const adapter = new HttpGenericOcr(http as never);
    const r = await adapter.extract({
      kind: 'ADDRESS_PROOF',
      mime: 'image/png',
      data: PNG,
      referenceId: 'vdoc_x',
    });
    expect(r).toMatchObject({
      provider: 'http_generic',
      simulated: false,
      overallConfidenceBps: 9100,
    });
    expect(r.fields).toHaveLength(1);
    expect(http.request).toHaveBeenCalledWith(
      'POST',
      '/v1/ocr/extract',
      expect.objectContaining({ kind: 'ADDRESS_PROOF', contentBase64: PNG.toString('base64') }),
      'vdoc_x',
    );
    http.request.mockResolvedValue({ nope: true });
    await expect(
      adapter.extract({ kind: 'PAN', mime: 'image/png', data: PNG, referenceId: 'r' }),
    ).rejects.toThrow(/unexpected response/);
  });

  it('validateEnv refuses the OCR simulator in production and checks http_generic config', () => {
    const prod = {
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
      JWT_SECRET: Buffer.from('prod-grade-random-material-0123456789abcdef!!').toString('base64'),
      ENCRYPTION_KEY: Buffer.from('0123456789abcdef0123456789abcdeF').toString('base64'),
      NODE_ENV: 'production',
    };
    expect(() => validateEnv(prod)).toThrow(/OCR_PROVIDER=simulator is not allowed in production/);
    expect(() => validateEnv({ ...prod, OCR_PROVIDER: 'http_generic' })).toThrow(/OCR_BASE_URL/);
    expect(() =>
      validateEnv({
        ...prod,
        OCR_PROVIDER: 'http_generic',
        OCR_BASE_URL: 'http://ocr.example.in',
        OCR_API_KEY: 'k'.repeat(20),
      }),
    ).toThrow(/OCR_BASE_URL must be https/);
  });
});

describe('co-applicant rules', () => {
  it('uses the lower bound of the band, and only for consented co-applicants', () => {
    expect(bandFloorMinor('25K_50K')).toBe(2_500_000);
    expect(bandFloorMinor('GT_2L')).toBe(20_000_000);
    expect(bandFloorMinor('LT_25K')).toBe(0);
    expect(bandFloorMinor('nonsense')).toBe(0);
    expect(bandFloorMinor(null)).toBe(0);
    expect(
      combinedCoApplicantIncomeMinor([
        { status: 'CONSENTED', incomeBand: '25K_50K' },
        { status: 'KYC_DONE', incomeBand: '50K_1L' },
        { status: 'INVITED', incomeBand: 'GT_2L' },
        { status: 'DECLINED', incomeBand: 'GT_2L' },
        { status: 'REMOVED', incomeBand: 'GT_2L' },
      ]),
    ).toBe(2_500_000 + 5_000_000);
    expect(combinedCoApplicantIncomeMinor([{ status: 'INVITED', incomeBand: '1L_2L' }])).toBeNull();
    expect(
      combinedCoApplicantIncomeMinor([{ status: 'CONSENTED', incomeBand: 'LT_25K' }]),
    ).toBeNull();
  });

  it('invites expire and are single use', () => {
    const now = new Date('2026-11-08T00:00:00Z');
    const future = new Date('2026-11-10T00:00:00Z');
    expect(inviteUsable({ status: 'INVITED', inviteExpiresAt: future }, now)).toBe(true);
    expect(
      inviteUsable({ status: 'INVITED', inviteExpiresAt: new Date('2026-11-01T00:00:00Z') }, now),
    ).toBe(false);
    expect(inviteUsable({ status: 'CONSENTED', inviteExpiresAt: future }, now)).toBe(false);
    expect(inviteUsable({ status: 'INVITED', inviteExpiresAt: null }, now)).toBe(false);
  });
});

describe('employer verification rules', () => {
  it('has a one-way state machine', () => {
    expect(canMove('PENDING', 'IN_PROGRESS')).toBe(true);
    expect(canMove('IN_PROGRESS', 'VERIFIED')).toBe(true);
    expect(canMove('VERIFIED', 'FAILED')).toBe(false);
    expect(canMove('FAILED', 'VERIFIED')).toBe(false);
    expect(canMove('WAIVED', 'PENDING')).toBe(false);
  });

  it('requires evidence to verify and a note to fail or waive', () => {
    const base = { currentMethod: 'PAYSLIP' };
    expect(checkDecision({ ...base, to: 'VERIFIED' }).ok).toBe(false);
    expect(
      checkDecision({ ...base, to: 'VERIFIED', evidenceRef: 'call me on 9999 free text' }).ok,
    ).toBe(false);
    expect(checkDecision({ ...base, to: 'VERIFIED', evidenceRef: 'appdoc:123e4567' }).ok).toBe(
      true,
    );
    expect(checkDecision({ ...base, to: 'FAILED' }).ok).toBe(false);
    expect(checkDecision({ ...base, to: 'FAILED', note: 'Name does not match' }).ok).toBe(true);
    expect(checkDecision({ ...base, to: 'WAIVED', note: 'Govt employer' }).ok).toBe(true);
    expect(checkDecision({ ...base, to: 'WAIVED', note: 'x', method: 'MANUAL_CALL' }).ok).toBe(
      false,
    );
    expect(checkDecision({ ...base, to: 'IN_PROGRESS' }).ok).toBe(true);
  });

  it('normalises names and masks contacts', () => {
    expect(normalizeEmployer('  Acme  Pvt. Ltd. ')).toBe('acme pvt ltd');
    expect(maskEmail('hr.person@acme.example')).toBe('h***@acme.example');
  });
});
