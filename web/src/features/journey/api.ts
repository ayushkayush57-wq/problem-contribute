import { del, get, post } from '@/lib/api/client';

export interface KycView {
  id: string;
  kind: 'PAN' | 'AADHAAR_XML' | 'DIGILOCKER' | 'VIDEO_KYC' | 'BANK_PENNYDROP';
  status: 'PENDING' | 'IN_PROGRESS' | 'VERIFIED' | 'FAILED' | 'EXPIRED';
  simulated: boolean;
  summary: Record<string, string | number | undefined>;
  resumeUrl: string | null;
  failureReason: string | null;
  verifiedAt: string | null;
  createdAt: string;
  redirectUrl?: string;
  sessionUrl?: string;
}
export interface AaAnalysis {
  id: string;
  fetchedAt: string;
  simulated: boolean;
  monthsAnalysed: number;
  monthlyIncomeMinor: string;
  emiObligationMinor: string;
  avgBalanceMinor: string;
  bounceCount: number;
  cashFlowScore: number;
  foirBps: number;
}
export interface Journey {
  applicationId: string;
  open: boolean;
  checklist: { key: string; label: string; done: boolean }[];
  kyc: KycView[];
  accountAggregator: { id: string; status: string; analysis: AaAnalysis | null; revokedAt: string | null }[];
  esign: { id: string; status: string; signedAt: string | null; simulated: boolean }[];
  mandates: { id: string; kind: string; status: string; bankMasked: string | null; maxAmountMinor: string | null; simulated: boolean }[];
}
export interface JourneyConsent { purpose: string; version: number; text: string; granted: boolean }

export const jq = {
  journey: (id: string) => ['journey', id] as const,
  consents: ['journey', 'consents'] as const,
};
const base = (id: string) => `/me/applications/${encodeURIComponent(id)}`;

export const getJourney = (id: string) => get<Journey>(`${base(id)}/journey`);
export const getJourneyConsents = () => get<JourneyConsent[]>('/me/journey-consents');
export const setJourneyConsent = (b: { purpose: string; granted: boolean; version: number }) => post('/me/journey-consents', b);

export const verifyPan = (id: string, b: { pan: string; name?: string }) => post<KycView>(`${base(id)}/kyc/pan`, b);
export const startDigiLocker = (id: string) => post<KycView>(`${base(id)}/kyc/digilocker`);
export const returnDigiLocker = (id: string, kycId: string, code: string) => post<KycView>(`${base(id)}/kyc/digilocker/${kycId}/return`, { code });
export const startVideoKyc = (id: string) => post<KycView>(`${base(id)}/kyc/video`);
export const returnVideoKyc = (id: string, kycId: string, hint?: string) => post<KycView>(`${base(id)}/kyc/video/${kycId}/return`, hint ? { hint } : {});
export const verifyBank = (id: string, b: { accountNumber: string; ifsc: string; name?: string }) => post<KycView>(`${base(id)}/kyc/bank`, b);

export const startAa = (id: string, handle: string) => post<{ id: string; status: string; redirectUrl?: string; resumed?: boolean }>(`${base(id)}/aa/consent`, { handle });
export const returnAa = (id: string, aaId: string, hint?: string) => post(`${base(id)}/aa/consent/${aaId}/return`, hint ? { hint } : {});
export const refetchAa = (id: string, aaId: string) => post(`${base(id)}/aa/consent/${aaId}/fetch`);
export const revokeAa = (id: string, aaId: string) => del(`${base(id)}/aa/consent/${aaId}`);

export const startEsign = (id: string) => post<{ id: string; status: string; signUrl?: string; resumed?: boolean }>(`${base(id)}/esign`);
export const returnEsign = (id: string, rid: string, hint?: string) => post(`${base(id)}/esign/${rid}/return`, hint ? { hint } : {});

export const startMandate = (id: string, b: { kind: 'ENACH' | 'UPI_AUTOPAY'; maxAmountMinor: string; bankName?: string; accountLast4?: string }) =>
  post<{ id: string; status: string; authUrl?: string; resumed?: boolean }>(`${base(id)}/mandate`, b);
export const returnMandate = (id: string, mid: string, hint?: string) => post(`${base(id)}/mandate/${mid}/return`, hint ? { hint } : {});
export const cancelMandate = (id: string, mid: string) => del(`${base(id)}/mandate/${mid}`);
