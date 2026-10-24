import { get, http, type Envelope } from '@/lib/api/client';

export interface ProductContext { slug: string; name: string; summary: string | null; category: { key: string; name: string; vertical: string }; provider: { id: string; name: string }; notice: string; disclaimers: string[] }
export interface ConsentCurrent { purpose: string; version: number; text: string; effectiveAt: string }
export const fetchProduct = (slug: string) => get<ProductContext>(`/products/${encodeURIComponent(slug)}`);
/** `null` when no active text exists (HTTP 200 with data:null). */
export const fetchConsent = (purpose: string) => get<ConsentCurrent | null>(`/consent/${purpose}/current`);
export const leadKeys = { product: (s: string) => ['lead', 'product', s] as const, consent: (p: string) => ['lead', 'consent', p] as const };

export async function submitLead(body: object, idempotencyKey: string): Promise<{ reference: string; message: string }> {
  const r = await http.post<Envelope<{ reference: string; message: string }>>('/leads', body, { headers: { 'Idempotency-Key': idempotencyKey } });
  return r.data.data;
}
