import { del, get, http, patch, post, type Envelope } from '@/lib/api/client';

export const VAULT_KINDS = [
  { value: 'PAN', label: 'PAN card' },
  { value: 'AADHAAR_MASKED', label: 'Aadhaar (masked, last 4 digits only)' },
  { value: 'SALARY_SLIP', label: 'Salary slip' },
  { value: 'BANK_STATEMENT', label: 'Bank statement' },
  { value: 'ITR', label: 'Income tax return (ITR)' },
  { value: 'FORM16', label: 'Form 16' },
  { value: 'ADDRESS_PROOF', label: 'Address proof' },
  { value: 'PHOTO', label: 'Photo' },
  { value: 'OTHER', label: 'Other' },
] as const;
export const kindLabel = (k: string): string => VAULT_KINDS.find((x) => x.value === k)?.label ?? k.replace(/_/g, ' ').toLowerCase();

export interface VaultShareRef { id: string; applicationId: string; applicationReference: string; sharedAt: string }
export interface VaultDoc {
  id: string;
  kind: string;
  label: string | null;
  filename: string | null;
  mime: string;
  sizeBytes: number;
  status: 'PENDING_SCAN' | 'ACTIVE' | 'INFECTED' | 'EXPIRED' | 'DELETED';
  expiry: 'NONE' | 'VALID' | 'EXPIRING_SOON' | 'EXPIRED';
  issuedAt: string | null;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  extractable: boolean;
  shares: VaultShareRef[];
}
export interface UploadResult { duplicate: boolean; document: VaultDoc; warnings: string[] }
export interface ExtractionField { name: string; value: string; masked: boolean; confidenceBps: number; source: 'OCR' | 'USER' }
export interface Extraction {
  id: string;
  documentId: string | null;
  kind: string | null;
  status: 'PENDING' | 'COMPLETED' | 'FAILED';
  provider: string;
  simulated: boolean;
  overallConfidenceBps: number | null;
  reviewStatus: 'UNREVIEWED' | 'CONFIRMED' | 'CORRECTED' | 'REJECTED';
  createdAt: string;
  fields: ExtractionField[];
}
export interface VaultConsent { purpose: string; version: number; text: string; standing: boolean; granted: boolean }
export interface ShareConsent { purpose: string; version: number; text: string }
export interface ShareRow { id: string; documentId: string; kind: string; label: string | null; sharedAt: string; revokedAt: string | null; status: 'SHARED' | 'REVOKED' }
export interface PrefillResult { target: string; applied: false; simulated: boolean; patch: Record<string, string | number> }

export const vq = {
  docs: ['vault', 'docs'] as const,
  consents: ['vault', 'consents'] as const,
  extractions: (id: string) => ['vault', 'extractions', id] as const,
  shares: (appId: string) => ['vault', 'shares', appId] as const,
  shareConsent: (appId: string) => ['vault', 'share-consent', appId] as const,
};

export const listDocs = () => get<VaultDoc[]>('/me/vault/documents');
export async function uploadDoc(file: File, meta: { kind: string; label?: string; expiresAt?: string; attestMasked?: boolean }): Promise<UploadResult> {
  const fd = new FormData();
  fd.append('kind', meta.kind);
  if (meta.label) fd.append('label', meta.label);
  if (meta.expiresAt) fd.append('expiresAt', new Date(`${meta.expiresAt}T00:00:00Z`).toISOString());
  if (meta.attestMasked) fd.append('attestMasked', 'true');
  fd.append('file', file);
  const r = await http.post<Envelope<UploadResult>>('/me/vault/documents', fd, { timeout: 60_000 });
  return r.data.data;
}
export const updateDoc = (id: string, b: { label?: string | null; expiresAt?: string | null }) => patch<VaultDoc>(`/me/vault/documents/${id}`, b);
export const deleteDoc = (id: string) => del(`/me/vault/documents/${id}`);
export const docDownloadUrl = (id: string) => get<{ url: string; expiresInSeconds: number }>(`/me/vault/documents/${id}/download-url`);
export const getConsents = () => get<VaultConsent[]>('/me/vault/consents');
export const setExtractConsent = (b: { granted: boolean; version: number }) => post('/me/vault/consents', b);
export const extractDoc = (id: string) => post<Extraction>(`/me/vault/documents/${id}/extract`);
export const listExtractions = (id: string) => get<Extraction[]>(`/me/vault/documents/${id}/extractions`);
export const reviewExtraction = (id: string, b: { action: 'CONFIRM' | 'CORRECT' | 'REJECT'; fields?: Record<string, string> }) => post<Extraction>(`/me/vault/extractions/${id}/review`, b);
export const prefillExtraction = (id: string) => post<PrefillResult>(`/me/vault/extractions/${id}/prefill`);

const base = (appId: string) => `/me/applications/${encodeURIComponent(appId)}/vault-shares`;
export const listShares = (appId: string) => get<ShareRow[]>(base(appId));
export const getShareConsent = (appId: string) => get<ShareConsent>(`${base(appId)}/consent`);
export const shareDoc = (appId: string, b: { documentId: string; consent: boolean; consentVersion: number }) => post<ShareRow>(base(appId), b);
export const revokeShare = (appId: string, shareId: string) => del(`${base(appId)}/${shareId}`);

// ───────── co-applicant ─────────
export const RELATIONS = ['SPOUSE', 'PARENT', 'CHILD', 'SIBLING', 'PARTNER', 'OTHER', 'GUARANTOR'] as const;
export const INCOME_BANDS = [
  { value: 'LT_25K', label: 'Below 25,000 a month' },
  { value: '25K_50K', label: '25,000 to 50,000 a month' },
  { value: '50K_1L', label: '50,000 to 1,00,000 a month' },
  { value: '1L_2L', label: '1,00,000 to 2,00,000 a month' },
  { value: 'GT_2L', label: 'Above 2,00,000 a month' },
] as const;
export interface CoApplicant {
  id: string;
  relation: string;
  name: string;
  phoneMasked: string;
  hasEmail: boolean;
  panMasked: string | null;
  incomeBand: string | null;
  status: 'INVITED' | 'CONSENTED' | 'KYC_PENDING' | 'KYC_DONE' | 'DECLINED' | 'REMOVED';
  consented: boolean;
  inviteExpiresAt: string | null;
  createdAt: string;
  inviteUrl?: string;
  inviteDelivery?: 'MANUAL';
}
export interface CoApplicantInput { relation: string; fullName: string; phone: string; email?: string; pan?: string; incomeBand?: string }
export interface IncomeHint { coApplicantMonthlyIncomeMinor: number | null; basis: string }
export interface InviteLookup { relation: string; expiresAt: string; consent: { purpose: string; version: number; text: string } }

const co = (appId: string) => `/me/applications/${encodeURIComponent(appId)}/co-applicants`;
export const cq = { list: (appId: string) => ['co-applicants', appId] as const, hint: (appId: string) => ['co-applicants', appId, 'hint'] as const };
export const listCoApplicants = (appId: string) => get<CoApplicant[]>(co(appId));
export const addCoApplicant = (appId: string, b: CoApplicantInput) => post<CoApplicant>(co(appId), b);
export const updateCoApplicant = (appId: string, id: string, b: Partial<Omit<CoApplicantInput, 'phone'>> & { email?: string | null; pan?: string | null; incomeBand?: string | null }) => patch<CoApplicant>(`${co(appId)}/${id}`, b);
export const removeCoApplicant = (appId: string, id: string) => del(`${co(appId)}/${id}`);
export const reinviteCoApplicant = (appId: string, id: string) => post<CoApplicant>(`${co(appId)}/${id}/reinvite`);
export const getIncomeHint = (appId: string) => get<IncomeHint>(`${co(appId)}/income-hint`);
export const lookupInvite = (token: string) => post<InviteLookup>('/co-applicant-invites/lookup', { token });
export const respondInvite = (b: { token: string; granted: boolean; version: number }) => post<{ status: string }>('/co-applicant-invites/respond', b);

// ───────── employer verification ─────────
export const EMPLOYER_METHODS = [
  { value: 'PAYSLIP', label: 'Salary slip' },
  { value: 'HR_EMAIL', label: 'Email to HR' },
  { value: 'BANK_CREDIT', label: 'Salary credit in bank statement' },
  { value: 'EPFO', label: 'EPFO record' },
  { value: 'GST', label: 'GST registration' },
] as const;
export interface EmployerVerificationMine { id: string; employerName: string; method: string; status: 'PENDING' | 'IN_PROGRESS' | 'VERIFIED' | 'FAILED' | 'WAIVED'; message: string | null; verifiedAt: string | null; createdAt: string }
const emp = (appId: string) => `/me/applications/${encodeURIComponent(appId)}/employer-verification`;
export const eq = { mine: (appId: string) => ['employer', appId] as const };
export const listEmployer = (appId: string) => get<EmployerVerificationMine[]>(emp(appId));
export const submitEmployer = (appId: string, b: { employerName: string; method: string; hrEmail?: string }) => post<EmployerVerificationMine>(emp(appId), b);

// ───────── admin ─────────
export interface AdminVaultDoc { id: string; customerId: string; kind: string; status: string; mime: string; sizeBytes: number; expiresAt: string | null; createdAt: string; lastUsedAt: string | null; deletedAt: string | null; erased: boolean; liveShares: number }
export interface AdminEmployer { id: string; applicationId: string; applicationReference: string; employerName: string; method: string; status: string; contactMasked: string | null; evidenceRef: string | null; note: string | null; verifiedAt: string | null; createdAt: string }
export const aq = { vault: ['admin', 'vault'] as const, employer: ['admin', 'employer'] as const };
export const decideEmployer = (id: string, b: { status: string; method?: string; evidenceRef?: string; note?: string }) => post<AdminEmployer>(`/admin/employer-verifications/${id}/decision`, b);
