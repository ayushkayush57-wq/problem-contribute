import type { InsuranceQuotePort } from './types';

export type AdapterResolution = { adapter: InsuranceQuotePort } | { adapter: null; reason: string };

/**
 * Picks the adapter for a PartnerIntegration (kind QUOTE). Simulators are only honoured when the process is
 * configured for them (INSURANCE_QUOTE_ADAPTERS=simulator, which validateEnv forbids in production) and the
 * integration row itself says mode SIMULATOR; live adapters are never run for a SIMULATOR-mode row.
 */
export class QuoteAdapterRegistry {
  constructor(
    private readonly adapters: InsuranceQuotePort[],
    private readonly simulatorsAllowed: boolean,
    private readonly production: boolean,
  ) {}

  get simulatorsEnabled(): boolean {
    return this.simulatorsAllowed && !this.production;
  }

  list(): { key: string; simulator: boolean; active: boolean }[] {
    return this.adapters.map((a) => ({
      key: a.key,
      simulator: a.isSimulator,
      active: a.isSimulator ? this.simulatorsEnabled : true,
    }));
  }

  resolve(adapterKey: string, mode: 'SIMULATOR' | 'SANDBOX' | 'LIVE'): AdapterResolution {
    const a = this.adapters.find((x) => x.key === adapterKey);
    if (!a) return { adapter: null, reason: `No quote adapter registered for "${adapterKey}"` };
    if (a.isSimulator !== (mode === 'SIMULATOR'))
      return {
        adapter: null,
        reason: `Adapter "${adapterKey}" does not match integration mode ${mode}`,
      };
    if (a.isSimulator && !this.simulatorsEnabled)
      return { adapter: null, reason: 'Simulator adapters are disabled in this environment' };
    return { adapter: a };
  }
}
