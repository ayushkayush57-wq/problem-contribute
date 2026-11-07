import { BadGatewayException } from '@nestjs/common';
import { z } from 'zod';
import { VendorHttp } from '../vendor-http';
import {
  AaConsentStart,
  AaConsentState,
  AccountAggregatorPort,
  BankStatementFigures,
  DigiLockerPort,
  DigiLockerResult,
  DigiLockerStart,
  ESignCreated,
  ESignPort,
  ESignState,
  MandateCreated,
  MandatePort,
  MandateState,
  PanVerificationPort,
  PanVerifyResult,
  PennyDropPort,
  PennyDropResult,
  VideoKycPort,
  VideoKycSession,
  VideoKycStatus,
} from './kyc.ports';

/**
 * Production-shaped HTTP adapter skeletons (KYC_PROVIDER / AA_PROVIDER / ESIGN_PROVIDER / MANDATE_PROVIDER =
 * http_generic). Each speaks a small canonical JSON contract documented in docs/e6-kyc.md and validates every reply
 * with zod; unknown shapes are rejected. They are NOT verified against a live vendor: a thin per-vendor mapper
 * (DigiLocker partner, NPCI-sponsor-bank e-NACH, Aadhaar eSign ASP, RBI-registered AA/TSP) is the integration work
 * still to be done under contract. Real adapters never honour client-supplied "hints": status always comes from the
 * vendor. Raw Aadhaar numbers must never be requested; the contract only allows masked fields.
 */
const bad = (): never => {
  throw new BadGatewayException('The provider returned an unexpected response');
};
function parse<T>(schema: z.ZodType<T>, raw: unknown): T {
  const r = schema.safeParse(raw);
  return r.success ? r.data : bad();
}

const dlStart = z.object({ providerRef: z.string().min(1), redirectUrl: z.string().url() });
const dlDone = z.object({
  status: z.enum(['VERIFIED', 'FAILED', 'PENDING']),
  failureReason: z.string().optional(),
  fields: z
    .object({
      name: z.string(),
      dobYear: z.number().int().optional(),
      gender: z.enum(['M', 'F', 'O']).optional(),
      aadhaarLast4: z
        .string()
        .regex(/^\d{4}$/)
        .optional(),
      state: z.string().optional(),
      pincode: z.string().optional(),
      panMasked: z.string().optional(),
    })
    .strict()
    .optional(),
});

export class HttpDigiLocker implements DigiLockerPort {
  readonly provider = 'http_generic';
  readonly isSimulator = false;
  constructor(private readonly http: VendorHttp) {}

  async start(req: { referenceId: string; returnUrl: string }): Promise<DigiLockerStart> {
    const r = parse(
      dlStart,
      await this.http.request('POST', '/v1/digilocker/sessions', req, req.referenceId),
    );
    return { ...r, simulated: false };
  }
  async complete(req: { providerRef: string; code: string }): Promise<DigiLockerResult> {
    const r = parse(dlDone, await this.http.request('POST', '/v1/digilocker/complete', req));
    return { ...r, simulated: false };
  }
}

const panReply = z.object({
  status: z.enum(['VALID', 'INVALID']),
  nameMatchScore: z.number().min(0).max(100),
  panMasked: z.string(),
  providerRef: z.string(),
});
export class HttpPanVerification implements PanVerificationPort {
  readonly provider = 'http_generic';
  readonly isSimulator = false;
  constructor(private readonly http: VendorHttp) {}
  async verify(req: { pan: string; name: string; dob?: string }): Promise<PanVerifyResult> {
    return {
      ...parse(panReply, await this.http.request('POST', '/v1/pan/verify', req)),
      simulated: false,
    };
  }
}

const vkSession = z.object({
  providerRef: z.string(),
  sessionUrl: z.string().url(),
  expiresAt: z.string().datetime(),
});
const vkStatus = z.object({
  status: z.enum(['PENDING', 'IN_PROGRESS', 'VERIFIED', 'FAILED']),
  failureReason: z.string().optional(),
});
export class HttpVideoKyc implements VideoKycPort {
  readonly provider = 'http_generic';
  readonly isSimulator = false;
  constructor(private readonly http: VendorHttp) {}
  async createSession(req: {
    referenceId: string;
    customerName: string;
    returnUrl: string;
  }): Promise<VideoKycSession> {
    const r = parse(
      vkSession,
      await this.http.request('POST', '/v1/video-kyc/sessions', req, req.referenceId),
    );
    return { ...r, expiresAt: new Date(r.expiresAt), simulated: false };
  }
  async status(providerRef: string): Promise<VideoKycStatus> {
    const r = parse(
      vkStatus,
      await this.http.request('GET', `/v1/video-kyc/sessions/${encodeURIComponent(providerRef)}`),
    );
    return { ...r, simulated: false };
  }
}

const pdReply = z.object({
  providerRef: z.string(),
  status: z.enum(['VERIFIED', 'FAILED']),
  nameMatchScore: z.number().min(0).max(100),
  bankName: z.string().optional(),
  accountMasked: z.string(),
  failureReason: z.string().optional(),
});
export class HttpPennyDrop implements PennyDropPort {
  readonly provider = 'http_generic';
  readonly isSimulator = false;
  constructor(private readonly http: VendorHttp) {}
  async verify(req: {
    accountNumber: string;
    ifsc: string;
    name: string;
  }): Promise<PennyDropResult> {
    return {
      ...parse(pdReply, await this.http.request('POST', '/v1/bank/penny-drop', req)),
      simulated: false,
    };
  }
}

const aaStart = z.object({ consentHandle: z.string(), redirectUrl: z.string().url() });
const aaState = z.object({
  status: z.enum(['PENDING', 'ACTIVE', 'REJECTED', 'REVOKED']),
  consentId: z.string().optional(),
});
const aaFigures = z.object({
  monthsAnalysed: z.number().int().min(0),
  monthlyIncomeMinor: z.number().int().min(0),
  emiObligationMinor: z.number().int().min(0),
  bounceCount: z.number().int().min(0),
  avgBalanceMinor: z.number().int(),
  cashFlowScore: z.number().min(0).max(100),
});
export class HttpAccountAggregator implements AccountAggregatorPort {
  readonly provider = 'http_generic';
  readonly isSimulator = false;
  constructor(private readonly http: VendorHttp) {}
  async createConsent(
    req: Parameters<AccountAggregatorPort['createConsent']>[0],
  ): Promise<AaConsentStart> {
    const r = parse(
      aaStart,
      await this.http.request(
        'POST',
        '/v1/aa/consents',
        { ...req, from: req.from.toISOString(), to: req.to.toISOString() },
        req.referenceId,
      ),
    );
    return { ...r, simulated: false };
  }
  async consentStatus(consentHandle: string): Promise<AaConsentState> {
    const r = parse(
      aaState,
      await this.http.request('GET', `/v1/aa/consents/${encodeURIComponent(consentHandle)}`),
    );
    return { ...r, simulated: false };
  }
  async revoke(consentId: string): Promise<void> {
    await this.http.request('POST', `/v1/aa/consents/${encodeURIComponent(consentId)}/revoke`, {});
  }
  async fetchAnalysis(req: {
    consentId: string;
    from: Date;
    to: Date;
  }): Promise<BankStatementFigures> {
    const r = parse(
      aaFigures,
      await this.http.request('POST', '/v1/aa/analysis', {
        consentId: req.consentId,
        from: req.from.toISOString(),
        to: req.to.toISOString(),
      }),
    );
    return { ...r, simulated: false };
  }
}

const esCreate = z.object({
  providerRef: z.string(),
  documentRef: z.string(),
  signUrl: z.string().url(),
});
const esState = z.object({ status: z.enum(['SENT', 'SIGNED', 'DECLINED', 'EXPIRED', 'FAILED']) });
export class HttpESign implements ESignPort {
  readonly provider = 'http_generic';
  readonly isSimulator = false;
  constructor(private readonly http: VendorHttp) {}
  async create(req: Parameters<ESignPort['create']>[0]): Promise<ESignCreated> {
    const r = parse(
      esCreate,
      await this.http.request('POST', '/v1/esign/requests', req, req.applicationRef),
    );
    return { ...r, simulated: false };
  }
  async status(providerRef: string): Promise<ESignState> {
    const r = parse(
      esState,
      await this.http.request('GET', `/v1/esign/requests/${encodeURIComponent(providerRef)}`),
    );
    return { ...r, simulated: false };
  }
}

const mdCreate = z.object({ providerRef: z.string(), authUrl: z.string().url() });
const mdState = z.object({ status: z.enum(['PENDING', 'REGISTERED', 'ACTIVE', 'FAILED']) });
export class HttpMandate implements MandatePort {
  readonly provider = 'http_generic';
  readonly isSimulator = false;
  constructor(private readonly http: VendorHttp) {}
  async create(req: Parameters<MandatePort['create']>[0]): Promise<MandateCreated> {
    const r = parse(
      mdCreate,
      await this.http.request('POST', '/v1/mandates', req, req.applicationRef),
    );
    return { ...r, simulated: false };
  }
  async status(providerRef: string): Promise<MandateState> {
    const r = parse(
      mdState,
      await this.http.request('GET', `/v1/mandates/${encodeURIComponent(providerRef)}`),
    );
    return { ...r, simulated: false };
  }
  async cancel(providerRef: string): Promise<void> {
    await this.http.request('POST', `/v1/mandates/${encodeURIComponent(providerRef)}/cancel`, {});
  }
}
