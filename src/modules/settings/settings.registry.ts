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
  'calc.tax_old_regime': {
    description:
      'Old-regime income-tax parameters used by the tax-benefit calculator (illustrative; set the assessment year). Amounts in paise.',
    schema: z.object({
      year: z.string().min(4).max(20),
      cap80cMinor: z.number().int().min(0),
      cap24bMinor: z.number().int().min(0),
      cap80eMinor: z.number().int().min(0).nullable(),
      slabs: z
        .array(
          z.object({
            upToMinor: z.number().int().min(0).nullable(),
            rateBps: z.number().int().min(0).max(10_000),
          }),
        )
        .min(1)
        .max(10),
      cessBps: z.number().int().min(0).max(2_000),
      rebate87a: z.object({
        incomeLimitMinor: z.number().int().min(0),
        maxRebateMinor: z.number().int().min(0),
      }),
    }),
    default: {
      year: 'FY 2025-26 (old regime)',
      cap80cMinor: 15_000_000,
      cap24bMinor: 20_000_000,
      cap80eMinor: null,
      slabs: [
        { upToMinor: 25_000_000, rateBps: 0 },
        { upToMinor: 50_000_000, rateBps: 500 },
        { upToMinor: 100_000_000, rateBps: 2000 },
        { upToMinor: null, rateBps: 3000 },
      ],
      cessBps: 400,
      rebate87a: { incomeLimitMinor: 50_000_000, maxRebateMinor: 1_250_000 },
    },
    requiresApproval: false,
  },
  'calc.gst_on_fees_bps': {
    description:
      'GST rate (basis points) applied to lender fees in calculators; interest is not subject to GST',
    schema: z.number().int().min(0).max(5000),
    default: 1800,
    requiresApproval: false,
  },
  'calc.motor_depreciation': {
    description:
      'Indicative IDV depreciation by vehicle age and NCB slabs by claim-free years (basis points). Labelled indicative; insurers set the final IDV.',
    schema: z.object({
      depreciation: z
        .array(
          z.object({
            upToMonths: z.number().int().min(1).max(600),
            bps: z.number().int().min(0).max(9_000),
          }),
        )
        .min(1)
        .max(30),
      ncb: z
        .array(
          z.object({
            claimFreeYears: z.number().int().min(1).max(20),
            bps: z.number().int().min(0).max(10_000),
          }),
        )
        .min(1)
        .max(10),
    }),
    default: {
      depreciation: [
        { upToMonths: 6, bps: 500 },
        { upToMonths: 12, bps: 1500 },
        { upToMonths: 24, bps: 2000 },
        { upToMonths: 36, bps: 3000 },
        { upToMonths: 48, bps: 4000 },
        { upToMonths: 60, bps: 5000 },
        { upToMonths: 72, bps: 5500 },
        { upToMonths: 84, bps: 6000 },
        { upToMonths: 96, bps: 6500 },
        { upToMonths: 108, bps: 7000 },
        { upToMonths: 120, bps: 7500 },
      ],
      ncb: [
        { claimFreeYears: 1, bps: 2000 },
        { claimFreeYears: 2, bps: 2500 },
        { claimFreeYears: 3, bps: 3500 },
        { claimFreeYears: 4, bps: 4500 },
        { claimFreeYears: 5, bps: 5000 },
      ],
    },
    requiresApproval: false,
  },
  'calc.health_cover_model': {
    description:
      'Rule-of-thumb parameters for the health cover estimator (paise). Not a premium model; reviewed periodically.',
    schema: z.object({
      baseByTierMinor: z.object({
        metro: z.number().int().min(0),
        tier2: z.number().int().min(0),
        tier3: z.number().int().min(0),
      }),
      perAdditionalAdultMinor: z.number().int().min(0),
      perChildMinor: z.number().int().min(0),
      ageUpliftBps: z
        .array(
          z.object({
            fromAge: z.number().int().min(0).max(100),
            bps: z.number().int().min(0).max(20_000),
          }),
        )
        .max(10),
      roundToMinor: z.number().int().min(1),
      maxMinor: z.number().int().min(1),
    }),
    default: {
      baseByTierMinor: { metro: 1_000_000_00, tier2: 750_000_00, tier3: 500_000_00 },
      perAdditionalAdultMinor: 250_000_00,
      perChildMinor: 150_000_00,
      ageUpliftBps: [
        { fromAge: 40, bps: 2500 },
        { fromAge: 55, bps: 5000 },
      ],
      roundToMinor: 500_000_00,
      maxMinor: 10_000_000_00,
    },
    requiresApproval: false,
  },
  'credit.min_pull_interval_days': {
    description:
      'Minimum days between soft credit pulls for one customer (also the freshness window for eligibility use)',
    schema: z.number().int().min(1).max(365),
    default: 30,
    requiresApproval: false,
  },
  'credit.force_refresh_allowed': {
    description:
      'Staff policy: when true a customer may pull a new report before the minimum interval (e.g. after a dispute is resolved)',
    schema: z.boolean(),
    default: false,
    requiresApproval: true,
  },
  'credit.report_retention_days': {
    description:
      'Stored bureau reports are deleted this many days after they were fetched (bureau agreement / DPDP storage limit)',
    schema: z.number().int().min(7).max(730),
    default: 180,
    requiresApproval: true,
  },
  'credit.withdrawal_retention_days': {
    description:
      'Days a report is kept after the customer withdraws credit consent (0 = delete immediately; only a legal duty justifies more)',
    schema: z.number().int().min(0).max(90),
    default: 0,
    requiresApproval: true,
  },
  'credit.monitoring_enabled': {
    description: 'Monthly credit monitoring refresh and alerts for customers with active consent',
    schema: z.boolean(),
    default: true,
    requiresApproval: false,
  },
  'eligibility.ranking_weights': {
    description:
      'Offer ranking weights (0-100 each, relative): fit, rate, cost, speed, features. See docs/e4-eligibility.md',
    schema: z.strictObject({
      fit: z.number().int().min(0).max(100),
      rate: z.number().int().min(0).max(100),
      cost: z.number().int().min(0).max(100),
      speed: z.number().int().min(0).max(100),
      features: z.number().int().min(0).max(100),
    }),
    default: { fit: 35, rate: 25, cost: 20, speed: 10, features: 10 },
    requiresApproval: true,
  },
  'eligibility.default_foir_bps': {
    description:
      'Fixed-obligations-to-income ceiling (bps) used when a product rule does not set its own',
    schema: z.number().int().min(2000).max(8000),
    default: 5000,
    requiresApproval: true,
  },
  'eligibility.sponsored_slots': {
    description:
      'Maximum labelled sponsored slots on an eligibility result (0 disables sponsored placement)',
    schema: z.number().int().min(0).max(3),
    default: 1,
    requiresApproval: true,
  },
  'eligibility.anonymous_ttl_hours': {
    description: 'How long an eligibility result stays retrievable before the customer saves it',
    schema: z.number().int().min(1).max(168),
    default: 24,
    requiresApproval: false,
  },
  'eligibility.saved_ttl_days': {
    description: 'How long a saved (claimed) eligibility result stays retrievable',
    schema: z.number().int().min(1).max(365),
    default: 30,
    requiresApproval: false,
  },
  'eligibility.draft_ttl_days': {
    description: 'How long an application draft and its resume link stay valid',
    schema: z.number().int().min(1).max(365),
    default: 30,
    requiresApproval: false,
  },
  'complaints.sla_hours': {
    description:
      'Hours from filing within which a complaint should be resolved (drives the SLA due date and breach flag)',
    schema: z.number().int().min(1).max(2160),
    default: 168,
    requiresApproval: false,
  },
  'complaints.reopen_days': {
    description:
      'Days after a complaint is resolved or rejected during which the customer may reopen or escalate it',
    schema: z.number().int().min(1).max(90),
    default: 14,
    requiresApproval: false,
  },
  'complaints.grievance_officer': {
    description:
      'Grievance officer shown to customers who escalate a complaint. Leave blank until the officer is appointed; nothing is shown as a named officer while blank.',
    schema: z.object({
      name: z.string().max(120),
      email: z.string().max(200),
      phone: z.string().max(40),
      address: z.string().max(400),
    }),
    default: { name: '', email: '', phone: '', address: '' },
    requiresApproval: false,
  },
  'fraud.flag_threshold': {
    description:
      'Minimum risk score (0-100) at which a lead risk signal is recorded for human review. Signals never reject anyone automatically',
    schema: z.number().int().min(0).max(100),
    default: 30,
    requiresApproval: false,
  },
  'fraud.duplicate_window_days': {
    description:
      'Look-back window for matching a new lead against earlier phone, e-mail and PAN fingerprints',
    schema: z.number().int().min(1).max(365),
    default: 14,
    requiresApproval: false,
  },
  'fraud.ip_velocity_per_hour': {
    description:
      'Leads from one coarse network (IPv4 /24) per hour before an IP velocity signal is raised',
    schema: z.number().int().min(2).max(1000),
    default: 5,
    requiresApproval: false,
  },
  'fraud.block_partner_sharing': {
    description:
      'When enabled, leads with an unreviewed or confirmed risk signal at or above minScore are not offered to partners until reviewed. Default is flag only',
    schema: z.strictObject({ enabled: z.boolean(), minScore: z.number().int().min(1).max(100) }),
    default: { enabled: false, minScore: 70 },
    requiresApproval: true,
  },
  'reminders.enabled': {
    description:
      'Send EMI, policy renewal, premium and document-expiry reminders created from the customer locker',
    schema: z.boolean(),
    default: true,
    requiresApproval: false,
  },
  'reminders.renewal_offer_enabled': {
    description:
      'Also send a MARKETING "compare renewal options" message to customers who gave marketing consent (quiet hours and NDNC apply). Plain renewal reminders are unaffected',
    schema: z.boolean(),
    default: false,
    requiresApproval: true,
  },
  'chatbot.enabled': {
    description:
      'Kill switch for the virtual assistant. When false the chat widget is hidden and chat endpoints refuse new messages',
    schema: z.boolean(),
    default: true,
    requiresApproval: false,
  },
  'seo.crawl_concurrency': {
    description: 'How many pages the SEO crawler fetches at the same time',
    schema: z.number().int().min(1).max(10),
    default: 4,
    requiresApproval: false,
  },
  'seo.max_pages_per_crawl': {
    description: 'Upper bound on pages fetched in one SEO crawl (a safety stop, not a target)',
    schema: z.number().int().min(10).max(5000),
    default: 1000,
    requiresApproval: false,
  },
  'seo.max_internal_links_per_page': {
    description: 'The internal-link inserter never takes a page above this many internal links',
    schema: z.number().int().min(1).max(100),
    default: 8,
    requiresApproval: false,
  },
  'seo.gsc_property': {
    description:
      'Search Console property (for example sc-domain:example.com). Search Console ingest needs OAuth credentials that are not configured by this setting',
    schema: z.string().max(200),
    default: '',
    requiresApproval: false,
  },
  'features.disabled': {
    description:
      'Public features switched off (keys from the Public features screen). The site hides them; changing this is audited.',
    schema: z
      .array(
        z.enum([
          'calculators',
          'eligibility',
          'enquiry',
          'compare',
          'search',
          'credit_score',
          'insurance_quote',
          'glossary',
          'rates',
          'lender_pages',
          'city_pages',
          'complaints',
        ]),
      )
      .max(20),
    default: [],
    requiresApproval: false,
  },
};
