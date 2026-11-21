import { get, http, post } from '@/lib/api/client';

export interface ApplyConfig {
  available: boolean;
  kind: 'LOAN' | 'INSURANCE';
  buttonLabel: string;
  needsGate: boolean;
  consent: { text: string; version: number };
}
export interface ApplyIntentResult {
  token: string;
  url: string;
}

const DEVICE_KEY = 'fin_device_v1';

/** Random id kept in this browser's storage: the key for "ask once per device". Never derived from the person. */
export function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
      id = crypto.randomUUID().replace(/-/g, '') + Math.random().toString(36).slice(2, 10);
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    // storage blocked: a fresh id each time means the gate is shown each time, which is the safe direction
    return crypto.randomUUID().replace(/-/g, '');
  }
}

export const getApplyConfig = (product: string, device: string) =>
  get<ApplyConfig>('/apply/config', { product, deviceId: device });
export const guestIntent = (body: {
  productSlug: string;
  deviceId: string;
  clickRef?: string;
  gate?: { name: string; email: string };
  consentVersion?: number;
}) => post<ApplyIntentResult>('/apply/intent', body);
export const customerIntent = (body: { productSlug: string; clickRef?: string }) =>
  post<ApplyIntentResult>('/me/apply/intent', body);
export const withdrawConsent = (email: string) => http.post('/apply/withdraw', { email });
