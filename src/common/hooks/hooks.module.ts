import { Global, Injectable, Module } from '@nestjs/common';
import { LeadHooks } from './lead-hooks';

export interface ConversionSnapshot {
  id: string;
  leadId: string;
  publisherId: string;
  campaignId: string;
  type: string;
  isQualifying: boolean;
  occurredAt: Date;
}

/** Extension points for money-side modules (commissions) so tracking never imports finance code. */
@Injectable()
export class ConversionHooks {
  readonly validated: ((c: ConversionSnapshot) => Promise<void>)[] = [];
  readonly reversed: ((c: ConversionSnapshot & { reason: string }) => Promise<void>)[] = [];
  onValidated(h: (c: ConversionSnapshot) => Promise<void>): void {
    this.validated.push(h);
  }
  onReversed(h: (c: ConversionSnapshot & { reason: string }) => Promise<void>): void {
    this.reversed.push(h);
  }
}

/** Lets publisher/campaign changes drop cached link decisions in this process without importing tracking. */
@Injectable()
export class LinkEvents {
  private readonly listeners: (() => void)[] = [];
  onChange(l: () => void): void {
    this.listeners.push(l);
  }
  changed(): void {
    for (const l of this.listeners) l();
  }
}

/** Fired when anything that changes what the PUBLIC catalog shows (product status, compliance switches) changes. */
@Injectable()
export class CatalogEvents {
  private readonly listeners: (() => void)[] = [];
  onChange(l: () => void): void {
    this.listeners.push(l);
  }
  changed(): void {
    for (const l of this.listeners) l();
  }
}

@Global()
@Module({
  providers: [LeadHooks, ConversionHooks, LinkEvents, CatalogEvents],
  exports: [LeadHooks, ConversionHooks, LinkEvents, CatalogEvents],
})
export class HooksModule {}
