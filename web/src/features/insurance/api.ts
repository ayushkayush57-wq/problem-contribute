import { get, post } from '@/lib/api/client';
import type { ConsentChoice, CreatedQuote, QuoteResults, ResultFilters, Selection, VehicleLookup, Vertical } from './types';

export const qk = {
  results: (id: string, f: ResultFilters) => ['insurance', 'quote', id, f] as const,
  consent: (p: string) => ['insurance', 'consent', p] as const,
};

/** `null` when no active text exists (HTTP 200 with data:null). */
export const fetchConsent = (purpose: string) => get<{ purpose: string; version: number; text: string } | null>(`/consent/${purpose}/current`);

export const createQuote = (body: { vertical: Vertical; inputs: object; contact?: { name?: string; mobile?: string; email?: string }; consents: ConsentChoice[] }) =>
  post<CreatedQuote>('/insurance/quotes', body);

const TOKEN_HEADER = 'X-Quote-Token';
export const resultsParams = (f: ResultFilters) => ({
  insurer: f.insurer.length ? f.insurer.join(',') : undefined,
  features: f.features.length ? f.features.join(',') : undefined,
  maxPremium: f.maxPremiumRupees && /^\d+$/.test(f.maxPremiumRupees) ? `${BigInt(f.maxPremiumRupees) * 100n}` : undefined,
  minCsrBps: f.minCsrBps || undefined,
  minNetwork: f.minNetwork || undefined,
  sort: f.sort || undefined,
});
export const getResults = (id: string, token: string, f: ResultFilters) =>
  get<QuoteResults>(`/insurance/quotes/${encodeURIComponent(id)}`, resultsParams(f), { headers: { [TOKEN_HEADER]: token } });

export const selectQuote = (id: string, token: string, body: object) =>
  post<Selection>(`/insurance/quotes/${encodeURIComponent(id)}/select`, body, { headers: { [TOKEN_HEADER]: token } });

export const lookupVehicle = (vertical: 'car' | 'two_wheeler', registrationNumber: string) =>
  post<VehicleLookup>('/insurance/vehicle-lookup', { vertical, registrationNumber });

/** Which quote journeys can return a quote right now (an insurer with a quote integration and a published plan). */
export const fetchQuoteAvailability = () => get<{ verticals: Record<Vertical, boolean> }>('/insurance/quotes-availability');
export const quoteAvailabilityKey = ['insurance', 'quote-availability'] as const;
