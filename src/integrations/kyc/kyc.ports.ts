/**
 * Ports for identity verification, document e-sign and e-mandate, and Account Aggregator (E6).
 *
 * Rules every adapter obeys:
 *  - results carry `simulated` (true only for the dev/test simulators);
 *  - raw identifiers never come back: DigiLocker returns masked fields, PAN comes back masked;
 *  - async steps expose `status(providerRef, hint?)`. Real adapters IGNORE `hint` and ask the vendor; only simulators
 *    honour it (so a developer can click Approve/Decline on the simulated provider page).
 */
export type StepHint = 'approve' | 'decline' | 'pending' | undefined;

// ───────── DigiLocker / e-KYC ─────────
export interface DigiLockerStart {
  providerRef: string;
  redirectUrl: string;
  simulated: boolean;
}
export interface DigiLockerFields {
  /** Name as on the document. */
  name: string;
  /** Birth year only. */
  dobYear?: number;
  gender?: 'M' | 'F' | 'O';
  /** Aadhaar number is NEVER returned, only the last four digits. */
  aadhaarLast4?: string;
  state?: string;
  pincode?: string;
  panMasked?: string;
}
export interface DigiLockerResult {
  status: 'VERIFIED' | 'FAILED' | 'PENDING';
  fields?: DigiLockerFields;
  failureReason?: string;
  simulated: boolean;
}
export interface DigiLockerPort {
  readonly provider: string;
  readonly isSimulator: boolean;
  start(req: { referenceId: string; returnUrl: string }): Promise<DigiLockerStart>;
  /** `code` is the authorisation code the vendor appended to the return URL. */
  complete(req: { providerRef: string; code: string }): Promise<DigiLockerResult>;
}
export const DIGILOCKER_PORT = Symbol('DIGILOCKER_PORT');

// ───────── PAN verification ─────────
export interface PanVerifyResult {
  status: 'VALID' | 'INVALID';
  nameMatchScore: number; // 0..100
  panMasked: string;
  providerRef: string;
  simulated: boolean;
}
export interface PanVerificationPort {
  readonly provider: string;
  readonly isSimulator: boolean;
  verify(req: { pan: string; name: string; dob?: string }): Promise<PanVerifyResult>;
}
export const PAN_PORT = Symbol('PAN_PORT');

// ───────── Video KYC ─────────
export interface VideoKycSession {
  providerRef: string;
  sessionUrl: string;
  expiresAt: Date;
  simulated: boolean;
}
export interface VideoKycStatus {
  status: 'PENDING' | 'IN_PROGRESS' | 'VERIFIED' | 'FAILED';
  failureReason?: string;
  simulated: boolean;
}
export interface VideoKycPort {
  readonly provider: string;
  readonly isSimulator: boolean;
  createSession(req: {
    referenceId: string;
    customerName: string;
    returnUrl: string;
  }): Promise<VideoKycSession>;
  status(providerRef: string, hint?: StepHint): Promise<VideoKycStatus>;
}
export const VIDEO_KYC_PORT = Symbol('VIDEO_KYC_PORT');

// ───────── Bank account (penny-drop) ─────────
export interface PennyDropResult {
  providerRef: string;
  status: 'VERIFIED' | 'FAILED';
  nameMatchScore: number;
  bankName?: string;
  accountMasked: string;
  failureReason?: string;
  simulated: boolean;
}
export interface PennyDropPort {
  readonly provider: string;
  readonly isSimulator: boolean;
  verify(req: { accountNumber: string; ifsc: string; name: string }): Promise<PennyDropResult>;
}
export const PENNY_DROP_PORT = Symbol('PENNY_DROP_PORT');

// ───────── Account Aggregator ─────────
export interface AaConsentStart {
  /** Vendor handle for this consent request (stored as providerRef-like `consentHandle`). */
  consentHandle: string;
  redirectUrl: string;
  simulated: boolean;
}
export interface AaConsentState {
  status: 'PENDING' | 'ACTIVE' | 'REJECTED' | 'REVOKED';
  /** Present once ACTIVE: the consent artefact id used to fetch data. */
  consentId?: string;
  simulated: boolean;
}
/** Derived figures only. Raw transactions are never stored. Money is integer paise. */
export interface BankStatementFigures {
  monthsAnalysed: number;
  monthlyIncomeMinor: number;
  emiObligationMinor: number;
  bounceCount: number;
  avgBalanceMinor: number;
  /** 0..100 */
  cashFlowScore: number;
  simulated: boolean;
}
export interface AccountAggregatorPort {
  readonly provider: string;
  readonly isSimulator: boolean;
  createConsent(req: {
    referenceId: string;
    handle: string;
    purposeCode: string;
    fiTypes: string[];
    from: Date;
    to: Date;
    returnUrl: string;
  }): Promise<AaConsentStart>;
  consentStatus(consentHandle: string, hint?: StepHint): Promise<AaConsentState>;
  revoke(consentId: string): Promise<void>;
  fetchAnalysis(req: { consentId: string; from: Date; to: Date }): Promise<BankStatementFigures>;
}
export const AA_PORT = Symbol('AA_PORT');

// ───────── e-Sign ─────────
export interface ESignCreated {
  providerRef: string;
  documentRef: string;
  signUrl: string;
  simulated: boolean;
}
export interface ESignState {
  status: 'SENT' | 'SIGNED' | 'DECLINED' | 'EXPIRED' | 'FAILED';
  simulated: boolean;
}
export interface ESignPort {
  readonly provider: string;
  readonly isSimulator: boolean;
  create(req: {
    applicationRef: string;
    documentName: string;
    signerName: string;
    returnUrl: string;
  }): Promise<ESignCreated>;
  status(providerRef: string, hint?: StepHint): Promise<ESignState>;
}
export const ESIGN_PORT = Symbol('ESIGN_PORT');

// ───────── e-Mandate (e-NACH / UPI AutoPay) ─────────
export interface MandateCreated {
  providerRef: string;
  authUrl: string;
  simulated: boolean;
}
export interface MandateState {
  status: 'PENDING' | 'REGISTERED' | 'ACTIVE' | 'FAILED';
  simulated: boolean;
}
export interface MandatePort {
  readonly provider: string;
  readonly isSimulator: boolean;
  create(req: {
    kind: 'ENACH' | 'UPI_AUTOPAY';
    applicationRef: string;
    maxAmountMinor: number;
    bankMasked: string;
    returnUrl: string;
  }): Promise<MandateCreated>;
  status(providerRef: string, hint?: StepHint): Promise<MandateState>;
  cancel(providerRef: string): Promise<void>;
}
export const MANDATE_PORT = Symbol('MANDATE_PORT');
