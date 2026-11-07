import { z, ZodType } from 'zod';

export interface SettingDef {
  description: string;
  schema: ZodType;
  default: unknown;
  /** Changes go through maker-checker approval instead of applying directly. */
  requiresApproval: boolean;
}

/**
 * Allow-list of tunable settings. Unknown keys are rejected, values are schema-validated.
 * Never store secrets here (use the secrets manager).
 */
export const SETTINGS: Record<string, SettingDef> = {
  'platform.maintenance_mode': {
    description: 'Show maintenance state to public clients',
    schema: z.boolean(),
    default: false,
    requiresApproval: false,
  },
  'leads.dedupe_window_days': {
    description: 'Window in which the same contact + product counts as a duplicate lead',
    schema: z.number().int().min(1).max(365),
    default: 30,
    requiresApproval: false,
  },
  'leads.first_contact_sla_minutes': {
    description:
      'Minutes allowed between lead creation and first contact before the SLA is breached',
    schema: z.number().int().min(1).max(10_080),
    default: 30,
    requiresApproval: false,
  },
  'leads.max_open_per_agent': {
    description: 'Default cap on open leads per agent for automatic assignment',
    schema: z.number().int().min(1).max(1000),
    default: 50,
    requiresApproval: false,
  },
  'catalog.max_data_age_days': {
    description:
      'Products whose rates/terms were last verified longer ago than this cannot be published',
    schema: z.number().int().min(1).max(365),
    default: 90,
    requiresApproval: false,
  },
  'retention.legal_hold': {
    description:
      'When true, ALL automated data purges stop (litigation hold, regulator request, breach investigation)',
    schema: z.boolean(),
    default: false,
    requiresApproval: true,
  },
  'retention.click_days': {
    description:
      'Raw click events are deleted after this many days (aggregates in analytics_daily are kept)',
    schema: z.number().int().min(30).max(3650),
    default: 395,
    requiresApproval: true,
  },
  'retention.auth_event_days': {
    description: 'Authentication events (logins, failures) are deleted after this many days',
    schema: z.number().int().min(90).max(3650),
    default: 400,
    requiresApproval: true,
  },
  'retention.notification_log_days': {
    description: 'Notification delivery logs are deleted after this many days',
    schema: z.number().int().min(30).max(3650),
    default: 180,
    requiresApproval: true,
  },
  'retention.webhook_event_days': {
    description: 'Inbound webhook records are deleted after this many days',
    schema: z.number().int().min(30).max(3650),
    default: 180,
    requiresApproval: true,
  },
  'retention.job_success_days': {
    description: 'Finished background jobs are deleted after this many days',
    schema: z.number().int().min(1).max(365),
    default: 14,
    requiresApproval: true,
  },
  'retention.job_dead_days': {
    description: 'Dead-lettered jobs are kept this long for investigation',
    schema: z.number().int().min(14).max(3650),
    default: 90,
    requiresApproval: true,
  },
  'retention.lead_pii_days': {
    description:
      'Personal data on closed/lost/invalid/duplicate leads is erased after this many days (leads with money or applications are kept)',
    schema: z.number().int().min(90).max(3650),
    default: 730,
    requiresApproval: true,
  },
  'retention.import_export_days': {
    description: 'Import/export job records and files are deleted after this many days',
    schema: z.number().int().min(7).max(3650),
    default: 90,
    requiresApproval: true,
  },
  'retention.session_days': {
    description: 'Expired or revoked sessions are deleted after this many days',
    schema: z.number().int().min(7).max(3650),
    default: 30,
    requiresApproval: true,
  },
  'commissions.hold_days': {
    description:
      'Days a confirmed commission is held (cooling-off / partner clawback window) before it becomes payable',
    schema: z.number().int().min(0).max(365),
    default: 30,
    requiresApproval: true,
  },
  'payouts.require_separate_executor': {
    description:
      'When true, the person who executes a payout batch must differ from its reviewer and approver',
    schema: z.boolean(),
    default: true,
    requiresApproval: true,
  },
  'payouts.min_threshold_minor': {
    description:
      'Minimum payable balance (minor units, INR paise) before a payout can be requested',
    schema: z.number().int().min(0).max(100_000_000),
    default: 100_000,
    requiresApproval: true,
  },
  'compliance.insurance_distribution_enabled': {
    description:
      'Master switch for insurance solicitation features. Enable only with the required authorisation on file.',
    schema: z.boolean(),
    default: false,
    requiresApproval: true,
  },
  'compliance.regulated_lending_referrals_enabled': {
    description: 'Master switch for sending lead data to lending partners',
    schema: z.boolean(),
    default: false,
    requiresApproval: true,
  },
  'comms.quiet_hours': {
    description:
      'Marketing messages are held outside this window (IST, 24h clock; start may be later than end to span midnight). Transactional and security messages are never held.',
    schema: z.object({
      enabled: z.boolean(),
      startHour: z.number().int().min(0).max(23),
      endHour: z.number().int().min(0).max(23),
    }),
    default: { enabled: true, startHour: 21, endHour: 8 },
    requiresApproval: false,
  },
  'comms.ndnc_hashes': {
    description:
      'Blind-index hashes (hex) of numbers on the NDNC/DND registry, loaded by compliance. Marketing SMS/WhatsApp/voice to these numbers is blocked. Replace with a registry adapter when a TRAI-registered scrub service is contracted.',
    schema: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(20_000),
    default: [],
    requiresApproval: true,
  },
  'callbacks.allowed_hours': {
    description:
      'Callback windows must fall inside these hours (IST, 24h clock, end exclusive) and within max_days_ahead days.',
    schema: z.object({
      startHour: z.number().int().min(0).max(23),
      endHour: z.number().int().min(1).max(24),
      maxDaysAhead: z.number().int().min(1).max(30),
    }),
    default: { startHour: 9, endHour: 20, maxDaysAhead: 7 },
    requiresApproval: false,
  },
  'callbacks.sla_minutes': {
    description: 'Minutes after creation by which an ASAP callback (no window) should be attempted',
    schema: z.number().int().min(5).max(1440),
    default: 120,
    requiresApproval: false,
  },
};
