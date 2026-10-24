import type { ApplicationStatus, CustomerLeadStatus } from './types';

export const LEAD_STATUS_LABEL: Record<CustomerLeadStatus, { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger'; hint: string }> = {
  RECEIVED: { label: 'Received', tone: 'info', hint: 'We have your enquiry and are reviewing it.' },
  IN_PROGRESS: { label: 'In progress', tone: 'warning', hint: 'Our team is in touch or following up.' },
  WITH_PROVIDER: { label: 'With provider', tone: 'info', hint: 'Your enquiry has been passed to the provider.' },
  PROCESSED: { label: 'Processed', tone: 'success', hint: 'The provider has processed your enquiry.' },
  DECLINED_BY_PROVIDER: { label: 'Declined by provider', tone: 'danger', hint: 'The provider was unable to proceed.' },
  CLOSED: { label: 'Closed', tone: 'neutral', hint: 'This enquiry is closed.' },
};
export const leadStatusInfo = (s: string) => LEAD_STATUS_LABEL[s as CustomerLeadStatus] ?? { label: s, tone: 'neutral' as const, hint: '' };

/** Happy-path order. Disbursed (loans) and policy issued (insurance) share a step. */
export const APP_STEPS: { key: string; label: string; statuses: ApplicationStatus[] }[] = [
  { key: 'start', label: 'Started', statuses: ['STARTED'] },
  { key: 'docs', label: 'Documents', statuses: ['DOCUMENTS_PENDING'] },
  { key: 'sub', label: 'Submitted', statuses: ['SUBMITTED'] },
  { key: 'rev', label: 'Under review', statuses: ['UNDER_REVIEW'] },
  { key: 'app', label: 'Approved', statuses: ['APPROVED'] },
  { key: 'out', label: 'Disbursed / policy issued', statuses: ['DISBURSED', 'POLICY_ISSUED'] },
  { key: 'done', label: 'Completed', statuses: ['COMPLETED'] },
];
export const EXIT_STATUSES: ApplicationStatus[] = ['REJECTED', 'CANCELLED', 'EXPIRED'];
/** Uploads rejected by the API (409 "Application is closed"). */
export const CLOSED_STATUSES: ApplicationStatus[] = ['REJECTED', 'CANCELLED', 'EXPIRED', 'COMPLETED', 'DISBURSED', 'POLICY_ISSUED'];
export const CANCELLABLE: ApplicationStatus[] = ['STARTED', 'DOCUMENTS_PENDING', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED'];
export const isClosed = (s: string) => (CLOSED_STATUSES as string[]).includes(s);
export const canCancel = (s: string) => (CANCELLABLE as string[]).includes(s);
export const stepIndex = (s: string) => APP_STEPS.findIndex((x) => (x.statuses as string[]).includes(s));

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/png'];
const ALLOWED_EXT = /\.(pdf|jpe?g|png)$/i;
/** Client pre-check only; the server sniffs the real content type. Returns an error message or null. */
export function validateUpload(f: { name: string; size: number; type: string }): string | null {
  if (f.size <= 0) return 'The file is empty.';
  if (f.size > MAX_UPLOAD_BYTES) return 'The file is larger than 5 MB.';
  if (!ALLOWED_MIME.includes(f.type) && !ALLOWED_EXT.test(f.name)) return 'Only PDF, JPEG and PNG files are accepted.';
  if (f.type && !ALLOWED_MIME.includes(f.type)) return 'Only PDF, JPEG and PNG files are accepted.';
  return null;
}

export const DOC_STATUS_LABEL: Record<string, string> = { REQUESTED: 'Needed', PENDING_SCAN: 'Being scanned', UPLOADED: 'Uploaded', VERIFIED: 'Verified', REJECTED: 'Rejected, please re-upload', INFECTED: 'Failed security scan, please upload a clean file' };
export const TICKET_CATEGORIES = ['GENERAL', 'APPLICATION', 'ACCOUNT', 'TECHNICAL', 'PRIVACY'] as const;
