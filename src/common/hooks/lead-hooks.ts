import { Injectable } from '@nestjs/common';
import { LeadStatus, Provenance } from '../../generated/prisma/client';

type CreatedHandler = (leadId: string) => Promise<void>;
type StatusHandler = (e: {
  leadId: string;
  from: LeadStatus;
  to: LeadStatus;
  provenance: Provenance;
}) => Promise<void>;

/** Extension points consumed by later modules (attribution, conversions) without leads importing them. */
@Injectable()
export class LeadHooks {
  readonly created: CreatedHandler[] = [];
  readonly statusChanged: StatusHandler[] = [];
  onCreated(h: CreatedHandler): void {
    this.created.push(h);
  }
  onStatusChanged(h: StatusHandler): void {
    this.statusChanged.push(h);
  }
}
