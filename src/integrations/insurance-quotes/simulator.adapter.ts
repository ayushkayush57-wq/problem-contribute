import { simulateQuote } from './simulator.engine';
import {
  type AdapterOutcome,
  type InsurerContext,
  type InsuranceQuotePort,
  type QuoteCallContext,
  type QuoteInputs,
  type QuoteVertical,
  QuoteAdapterError,
  type VehicleLookupPort,
  type VehicleLookupResult,
} from './types';
import { QUOTE_VERTICALS } from './request-schemas';
import { unit } from './simulator.engine';

/**
 * DEV/TEST ONLY. One simulator serves all verticals; behaviour is driven by the integration's `config`:
 *   simulate: 'ok' (default) | 'fail' | 'timeout' | 'slow' | 'decline' | 'refer'
 *   delayMs: used by 'slow'; factorBps: fixes the insurer price factor.
 * Every plan it returns is synthetic; the engine stamps `simulated: true` on the stored quote.
 */
export class SimulatorQuoteAdapter implements InsuranceQuotePort {
  readonly key = 'simulator';
  readonly isSimulator = true;
  calls = 0;

  supports(vertical: QuoteVertical): boolean {
    return (QUOTE_VERTICALS as readonly string[]).includes(vertical);
  }

  async quote(
    vertical: QuoteVertical,
    inputs: QuoteInputs,
    insurer: InsurerContext,
    ctx: QuoteCallContext,
  ): Promise<AdapterOutcome> {
    this.calls++;
    const mode = String(insurer.config.simulate ?? 'ok');
    if (mode === 'fail') throw new QuoteAdapterError('simulated insurer outage', 'UNAVAILABLE');
    if (mode === 'timeout') await waitUntilAborted(ctx.signal);
    if (mode === 'slow') await delay(Number(insurer.config.delayMs ?? 300), ctx.signal);
    if (mode === 'decline') return { status: 'DECLINED', reason: 'Simulated decline' };
    if (mode === 'refer')
      return { status: 'REFERRED', reason: 'Simulated referral to underwriting' };
    const factorBps =
      typeof insurer.config.factorBps === 'number' ? insurer.config.factorBps : undefined;
    return simulateQuote({
      vertical,
      inputs,
      partnerPublicId: insurer.partnerPublicId,
      displayName: insurer.displayName,
      catalogue: insurer.catalogue,
      factorBps,
    });
  }
}

function waitUntilAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    const fail = () => reject(new QuoteAdapterError('simulated timeout', 'TIMEOUT'));
    if (signal.aborted) return fail();
    signal.addEventListener('abort', fail, { once: true });
  });
}
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new QuoteAdapterError('simulated timeout', 'TIMEOUT'));
      },
      { once: true },
    );
  });
}

const CAR_MODELS: [string, string, string][] = [
  ['Maruti Suzuki', 'Swift', 'VXI'],
  ['Hyundai', 'Creta', 'SX'],
  ['Tata', 'Nexon', 'XZ+'],
  ['Honda', 'City', 'ZX'],
  ['Mahindra', 'XUV700', 'AX5'],
];
const TWO_WHEELER_MODELS: [string, string, string][] = [
  ['Hero', 'Splendor Plus', 'Self'],
  ['Honda', 'Activa 6G', 'DLX'],
  ['Bajaj', 'Pulsar 150', 'Twin Disc'],
  ['TVS', 'Jupiter', 'ZX'],
  ['Royal Enfield', 'Classic 350', 'Signals'],
];
const RTO_CITIES: Record<string, string> = {
  KA: 'Bengaluru',
  DL: 'Delhi',
  MH: 'Mumbai',
  TN: 'Chennai',
  GJ: 'Ahmedabad',
  TS: 'Hyderabad',
  WB: 'Kolkata',
  UP: 'Lucknow',
};

/** DEV/TEST ONLY registration lookup. Returns invented vehicle details derived from the plate; never an RTO/VAHAN record. */
export class SimulatorVehicleLookup implements VehicleLookupPort {
  readonly key = 'simulator';
  readonly isSimulator = true;

  async lookup(
    registrationNumber: string,
    kind: 'car' | 'two_wheeler',
  ): Promise<VehicleLookupResult | null> {
    const reg = registrationNumber.replace(/[\s-]/g, '').toUpperCase();
    // a deliberately unknown plate lets tests and demos exercise the "not found, enter details manually" path
    if (/0000$/.test(reg)) return null;
    const list = kind === 'car' ? CAR_MODELS : TWO_WHEELER_MODELS;
    const [make, model, variant] = list[Math.floor(unit(`reg:${reg}`) * list.length)]!;
    const state = reg.startsWith('BH', 2) ? 'KA' : reg.slice(0, 2);
    return {
      registrationNumber: reg,
      make,
      model,
      variant,
      registrationYear: 2016 + Math.floor(unit(`regyear:${reg}`) * 9),
      fuelType: unit(`fuel:${reg}`) > 0.5 ? 'Petrol' : 'Diesel',
      rtoCode: reg.slice(0, 4),
      rtoCity: RTO_CITIES[state] ?? 'Unknown RTO',
      simulated: true,
    };
  }
}
