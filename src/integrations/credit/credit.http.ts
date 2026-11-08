import { BadGatewayException } from '@nestjs/common';
import { z } from 'zod';
import { VendorHttp } from '../vendor-http';
import {
  BureauName,
  CanonicalCreditReport,
  CreditBureauPort,
  CreditPullIdentity,
  CreditPullOptions,
} from './credit.port';

/**
 * Production-shaped HTTP adapter for a licensed credit information company, selected with
 * CREDIT_BUREAU_PROVIDER=http_generic. It speaks one canonical JSON contract:
 *
 *   POST {CREDIT_BUREAU_BASE_URL}/v1/soft-pull   Authorization: Bearer <key>   Idempotency-Key: <key>
 *   body  { name, dob, pan, mobile, enquiryType: "SOFT" }
 *   reply the canonical report (validated below; anything else is rejected, never passed through)
 *
 * Real bureaus (CIBIL, Experian, Equifax, CRIF) each have their own wire format, auth and licensing process: a thin
 * per-bureau mapper that produces this canonical shape is the integration work still to be done under licence. This
 * skeleton is NOT verified against a live bureau. The identity is sent only in the request body (TLS), never logged.
 */
const money = z.number().int().min(0);
const reportSchema = z.object({
  generatedAt: z.string(),
  score: z.number().int().min(300).max(900),
  accounts: z.array(
    z.object({
      id: z.string(),
      type: z.enum([
        'CREDIT_CARD',
        'PERSONAL_LOAN',
        'HOME_LOAN',
        'AUTO_LOAN',
        'CONSUMER_LOAN',
        'GOLD_LOAN',
      ]),
      lender: z.string(),
      status: z.enum(['ACTIVE', 'CLOSED']),
      openedOn: z.string(),
      closedOn: z.string().optional(),
      sanctionedMinor: money,
      limitMinor: money.optional(),
      balanceMinor: money,
      overdueMinor: money,
      emiMinor: money.optional(),
      dpd: z.number().int().min(0),
      accountMasked: z.string().max(12),
    }),
  ),
  enquiries: z.array(
    z.object({
      id: z.string(),
      date: z.string(),
      purpose: z.string(),
      lender: z.string(),
      amountMinor: money.optional(),
    }),
  ),
  paymentHistory: z.object({
    onTimePct: z.number().min(0).max(100),
    months: z.array(
      z.object({ month: z.string(), status: z.enum(['ON_TIME', 'LATE_30', 'LATE_60', 'LATE_90']) }),
    ),
  }),
  utilisation: z.object({
    revolvingLimitMinor: money,
    revolvingBalanceMinor: money,
    pct: z.number().min(0).max(100),
  }),
  ageOfCredit: z.object({ oldestMonths: z.number().min(0), averageMonths: z.number().min(0) }),
  dues: z.object({ totalOverdueMinor: money, accountsWithDues: z.number().int().min(0) }),
});

export class HttpGenericCreditBureau implements CreditBureauPort {
  readonly provider = 'http_generic';
  readonly isSimulator = false;

  constructor(
    readonly bureau: BureauName,
    private readonly http: VendorHttp,
  ) {}

  async pull(id: CreditPullIdentity, opts: CreditPullOptions): Promise<CanonicalCreditReport> {
    const raw = await this.http.request<unknown>(
      'POST',
      '/v1/soft-pull',
      { name: id.name, dob: id.dob, pan: id.pan, mobile: id.mobile, enquiryType: 'SOFT' },
      opts.idempotencyKey,
    );
    const parsed = reportSchema.safeParse(raw);
    if (!parsed.success) throw new BadGatewayException('The bureau returned an unexpected report');
    return { ...parsed.data, bureau: this.bureau, simulated: false };
  }
}
