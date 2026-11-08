import { createHash, randomBytes } from 'node:crypto';
import { seededRng } from '../credit/credit.simulator';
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
  StepHint,
  VideoKycPort,
  VideoKycSession,
  VideoKycStatus,
} from './kyc.ports';

/**
 * DEV/TEST ONLY simulators for the whole KYC family. validateEnv refuses them in production, every result carries
 * `simulated: true`, and the UI shows a "Simulated" badge. They are stateless: a "provider page" in the web app posts
 * the user's click (approve/decline) back as a `hint`, which only simulators honour.
 */
const ref = (kind: string): string => `sim_${kind}_${randomBytes(8).toString('hex')}`;

/** URL of the web app's simulated provider page; it sends the browser on to `returnUrl` with a result code. */
export function simulatedProviderUrl(
  publicBaseUrl: string,
  kind: string,
  providerRef: string,
  returnUrl: string,
): string {
  const u = new URL('/account/simulated-provider', publicBaseUrl);
  u.searchParams.set('kind', kind);
  u.searchParams.set('ref', providerRef);
  u.searchParams.set('return', returnUrl);
  return u.toString();
}

export class SimulatorDigiLocker implements DigiLockerPort {
  readonly provider = 'simulator';
  readonly isSimulator = true;
  constructor(private readonly publicBaseUrl: string) {}

  start(req: { referenceId: string; returnUrl: string }): Promise<DigiLockerStart> {
    const providerRef = ref('dl');
    return Promise.resolve({
      providerRef,
      redirectUrl: simulatedProviderUrl(
        this.publicBaseUrl,
        'digilocker',
        providerRef,
        req.returnUrl,
      ),
      simulated: true,
    });
  }

  complete(req: { providerRef: string; code: string }): Promise<DigiLockerResult> {
    if (!req.providerRef.startsWith('sim_dl_'))
      return Promise.resolve({
        status: 'FAILED',
        failureReason: 'Unknown session',
        simulated: true,
      });
    if (req.code !== 'sim-approve')
      return Promise.resolve({
        status: 'FAILED',
        failureReason: 'The customer declined to share documents',
        simulated: true,
      });
    const r = seededRng(req.providerRef);
    return Promise.resolve({
      status: 'VERIFIED',
      simulated: true,
      fields: {
        name: 'Simulated Customer',
        dobYear: 1980 + Math.floor(r() * 25),
        gender: 'O',
        aadhaarLast4: String(1000 + Math.floor(r() * 8999)),
        state: 'Karnataka',
        pincode: '560001',
      },
    });
  }
}

export class SimulatorPanVerification implements PanVerificationPort {
  readonly provider = 'simulator';
  readonly isSimulator = true;

  verify(req: { pan: string; name: string; dob?: string }): Promise<PanVerifyResult> {
    const pan = req.pan.toUpperCase();
    const masked = `${pan.slice(0, 3)}xxxx${pan.slice(7)}`;
    // Deterministic: a PAN whose last letter is X is "not found"; others match with a stable score.
    const invalid = pan.endsWith('X');
    const score = invalid
      ? 0
      : 70 + (createHash('sha256').update(`${pan}|${req.name.toLowerCase()}`).digest()[0]! % 30);
    return Promise.resolve({
      status: invalid ? 'INVALID' : 'VALID',
      nameMatchScore: score,
      panMasked: masked,
      providerRef: ref('pan'),
      simulated: true,
    });
  }
}

const hintStatus = (h: StepHint): 'approve' | 'decline' | 'pending' => h ?? 'pending';

export class SimulatorVideoKyc implements VideoKycPort {
  readonly provider = 'simulator';
  readonly isSimulator = true;
  constructor(private readonly publicBaseUrl: string) {}

  createSession(req: {
    referenceId: string;
    customerName: string;
    returnUrl: string;
  }): Promise<VideoKycSession> {
    const providerRef = ref('vkyc');
    return Promise.resolve({
      providerRef,
      sessionUrl: simulatedProviderUrl(this.publicBaseUrl, 'video-kyc', providerRef, req.returnUrl),
      expiresAt: new Date(Date.now() + 30 * 60_000),
      simulated: true,
    });
  }

  status(providerRef: string, hint?: StepHint): Promise<VideoKycStatus> {
    const h = hintStatus(hint);
    if (!providerRef.startsWith('sim_vkyc_'))
      return Promise.resolve({ status: 'FAILED', simulated: true });
    return Promise.resolve(
      h === 'approve'
        ? { status: 'VERIFIED', simulated: true }
        : h === 'decline'
          ? { status: 'FAILED', failureReason: 'Liveness check not completed', simulated: true }
          : { status: 'IN_PROGRESS', simulated: true },
    );
  }
}

export class SimulatorPennyDrop implements PennyDropPort {
  readonly provider = 'simulator';
  readonly isSimulator = true;

  verify(req: { accountNumber: string; ifsc: string; name: string }): Promise<PennyDropResult> {
    const accountMasked = `xxxx${req.accountNumber.slice(-4)}`;
    if (req.accountNumber.endsWith('0000'))
      return Promise.resolve({
        providerRef: ref('pd'),
        status: 'FAILED',
        nameMatchScore: 0,
        accountMasked,
        failureReason: 'Account not found at the bank',
        simulated: true,
      });
    return Promise.resolve({
      providerRef: ref('pd'),
      status: 'VERIFIED',
      nameMatchScore: 92,
      bankName: `Bank ${req.ifsc.slice(0, 4)}`,
      accountMasked,
      simulated: true,
    });
  }
}

export class SimulatorAccountAggregator implements AccountAggregatorPort {
  readonly provider = 'simulator';
  readonly isSimulator = true;
  constructor(private readonly publicBaseUrl: string) {}

  createConsent(req: { referenceId: string; returnUrl: string }): Promise<AaConsentStart> {
    const consentHandle = ref('aa');
    return Promise.resolve({
      consentHandle,
      redirectUrl: simulatedProviderUrl(
        this.publicBaseUrl,
        'account-aggregator',
        consentHandle,
        req.returnUrl,
      ),
      simulated: true,
    });
  }

  consentStatus(consentHandle: string, hint?: StepHint): Promise<AaConsentState> {
    const h = hintStatus(hint);
    if (h === 'approve')
      return Promise.resolve({
        status: 'ACTIVE',
        consentId: `simc_${createHash('sha256').update(consentHandle).digest('hex').slice(0, 24)}`,
        simulated: true,
      });
    return Promise.resolve({ status: h === 'decline' ? 'REJECTED' : 'PENDING', simulated: true });
  }

  revoke(): Promise<void> {
    return Promise.resolve();
  }

  fetchAnalysis(req: { consentId: string; from: Date; to: Date }): Promise<BankStatementFigures> {
    const r = seededRng(`aa|${req.consentId}`);
    const months = Math.max(
      1,
      Math.round((req.to.getTime() - req.from.getTime()) / (30 * 86_400_000)),
    );
    const income = Math.round(25_000 + r() * 125_000) * 100;
    const emi = Math.round(income * (0.05 + r() * 0.35));
    const bounces = r() < 0.7 ? 0 : 1 + Math.floor(r() * 3);
    const avgBal = Math.round(income * (0.2 + r() * 1.3));
    const score = Math.round(
      Math.max(0, Math.min(100, 85 - (emi / income) * 60 - bounces * 8 + r() * 10)),
    );
    return Promise.resolve({
      monthsAnalysed: months,
      monthlyIncomeMinor: income,
      emiObligationMinor: emi,
      bounceCount: bounces,
      avgBalanceMinor: avgBal,
      cashFlowScore: score,
      simulated: true,
    });
  }
}

export class SimulatorESign implements ESignPort {
  readonly provider = 'simulator';
  readonly isSimulator = true;
  constructor(private readonly publicBaseUrl: string) {}

  create(req: { returnUrl: string; applicationRef: string }): Promise<ESignCreated> {
    const providerRef = ref('esign');
    return Promise.resolve({
      providerRef,
      documentRef: `sim_doc_${req.applicationRef}`,
      signUrl: simulatedProviderUrl(this.publicBaseUrl, 'esign', providerRef, req.returnUrl),
      simulated: true,
    });
  }

  status(providerRef: string, hint?: StepHint): Promise<ESignState> {
    const h = hintStatus(hint);
    if (!providerRef.startsWith('sim_esign_'))
      return Promise.resolve({ status: 'FAILED', simulated: true });
    return Promise.resolve({
      status: h === 'approve' ? 'SIGNED' : h === 'decline' ? 'DECLINED' : 'SENT',
      simulated: true,
    });
  }
}

export class SimulatorMandate implements MandatePort {
  readonly provider = 'simulator';
  readonly isSimulator = true;
  constructor(private readonly publicBaseUrl: string) {}

  create(req: { returnUrl: string }): Promise<MandateCreated> {
    const providerRef = ref('mandate');
    return Promise.resolve({
      providerRef,
      authUrl: simulatedProviderUrl(this.publicBaseUrl, 'mandate', providerRef, req.returnUrl),
      simulated: true,
    });
  }

  status(providerRef: string, hint?: StepHint): Promise<MandateState> {
    const h = hintStatus(hint);
    if (!providerRef.startsWith('sim_mandate_'))
      return Promise.resolve({ status: 'FAILED', simulated: true });
    return Promise.resolve({
      status: h === 'approve' ? 'ACTIVE' : h === 'decline' ? 'FAILED' : 'PENDING',
      simulated: true,
    });
  }

  cancel(): Promise<void> {
    return Promise.resolve();
  }
}
