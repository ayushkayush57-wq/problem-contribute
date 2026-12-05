import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().url(),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  SWAGGER_ENABLED: bool.default(false),
  /** Run the job poller inside this process (api for dev; dedicated worker in prod). */
  /** Shared rate-limit counters. Unset => per-process limits (fine for one instance, wrong for many). */
  REDIS_URL: z.string().url().optional(),
  WORKER_ENABLED: bool.default(false),
  /** LOCAL DEVELOPMENT ONLY: staff sign in with email + password, no authenticator, and step-up is skipped. Refused at boot in production. */
  DEV_STAFF_PASSWORD_ONLY: bool.default(false),
  /**
   * LOCAL DEVELOPMENT AND E2E ONLY: let `is_sample` products (invented "[DEV SAMPLE]" figures) appear on public
   * pages, search, sitemap and the chatbot. Defaults to true only when NODE_ENV=development (see validateEnv), so the
   * seeded showcase catalogue shows after a fresh clone; off in test and production so invented loan/insurance
   * figures can never be indexed. Refused at boot in production.
   */
  PUBLIC_INCLUDE_SAMPLES: bool.default(false),
  /** Brand name used in consent wording shown to visitors (apply/quote gate). Changing it changes the stored text: bump the consent version. */
  /** Where the SEO crawler fetches pages from (the public origin, or the prerender host). Defaults to PUBLIC_BASE_URL. */
  SEO_CRAWL_BASE_URL: z.string().url().optional(),
  /** The SEO scheduler runs the nightly and weekly jobs. Off by default; the jobs are claimed from the database, so enabling it on several processes still runs each job once. */
  SEO_SCHEDULER: z.enum(['on', 'off']).default('off'),
  /** Google PageSpeed Insights key. Optional: without it the API still answers at a low quota. */
  PAGESPEED_API_KEY: z.string().min(10).optional(),
  SITE_NAME: z.string().trim().min(1).max(60).default('Fincaploan'),
  /** Number of proxy hops in front of the API (LB/CDN). 0 = trust nothing; wrong values break per-IP rate limits. */
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
  DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(30_000),
  SLOW_QUERY_MS: z.coerce.number().int().min(10).default(500),
  JSON_BODY_LIMIT_KB: z.coerce.number().int().min(10).max(5000).default(200),
  /** Bearer token for GET /metrics. Unset => the endpoint does not exist (404). */
  METRICS_TOKEN: z.string().min(24).optional(),
  /** Sentry-compatible DSN. Unset => error tracking is off (default). Events are PII-scrubbed before they leave the process. */
  SENTRY_DSN: z
    .string()
    .url()
    .refine((u) => u.startsWith('https://'), 'SENTRY_DSN must be https')
    .optional(),
  SENTRY_ENVIRONMENT: z.string().min(1).max(40).optional(),
  /** Readiness details report DEGRADED when the oldest runnable job is older than this. */
  HEALTH_JOB_BACKLOG_WARN_SECONDS: z.coerce.number().int().min(10).max(86_400).default(300),
  /**
   * Where customer sign-in codes go. `sms` (default): the code is texted to the mobile number. `email`: sign-up takes
   * mobile + email and the code is emailed (an existing customer's code always goes to their registered email), and
   * customers can also sign in with their email alone. `email` needs SMTP_HOST, and its codes are always random.
   */
  CUSTOMER_OTP_CHANNEL: z.enum(['sms', 'email']).default('sms'),
  /** SMTP relay for transactional email (Gmail with an app password, Zoho, Brevo, SES SMTP, ...). Unset: email is simulated. */
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  /** true = TLS from the first byte (port 465). Unset: true only for port 465; other ports upgrade with STARTTLS. */
  SMTP_SECURE: bool.optional(),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASS: z.string().min(1).optional(),
  /** Sender, e.g. `Fincaploan <no-reply@fincaploan.com>`. Defaults to SMTP_USER. */
  SMTP_FROM: z.string().min(3).optional(),
  /** `simulator` is dev/test only (rejected in production). `msg91` needs the MSG91_* variables below. */
  SMS_PROVIDER: z.enum(['simulator', 'msg91']).default('simulator'),
  /** MSG91 API key. Secret: set from the secrets manager, or mount a file and use MSG91_AUTH_KEY_FILE instead. */
  MSG91_AUTH_KEY: z.string().min(16).optional(),
  /** Path to a file holding the key (Docker/Kubernetes secret mount). Wins over MSG91_AUTH_KEY. */
  MSG91_AUTH_KEY_FILE: z.string().min(1).optional(),
  /** DLT-approved OTP template id registered in MSG91. */
  MSG91_OTP_TEMPLATE_ID: z
    .string()
    .regex(/^[A-Za-z0-9_-]{6,64}$/)
    .optional(),
  /** Name of the template variable (##name##) that carries the code. */
  MSG91_OTP_VARIABLE: z
    .string()
    .regex(/^[A-Za-z0-9_]{1,30}$/)
    .default('otp'),
  /** Optional template for free-text SMS notifications; without it only OTP SMS can be sent. */
  MSG91_GENERIC_TEMPLATE_ID: z
    .string()
    .regex(/^[A-Za-z0-9_-]{6,64}$/)
    .optional(),
  MSG91_GENERIC_VARIABLE: z
    .string()
    .regex(/^[A-Za-z0-9_]{1,30}$/)
    .default('message'),
  MSG91_BASE_URL: z.string().url().default('https://control.msg91.com'),
  SMS_HTTP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30_000).default(5000),
  /**
   * WhatsApp Business Cloud API. `simulator` is dev/test only (rejected in production, where the default is `none`);
   * `none` disables the channel (the orchestrator falls back to other channels).
   */
  WHATSAPP_PROVIDER: z.enum(['simulator', 'cloud', 'none']).default('simulator'),
  WHATSAPP_ACCESS_TOKEN: z.string().min(16).optional(),
  WHATSAPP_ACCESS_TOKEN_FILE: z.string().min(1).optional(),
  WHATSAPP_PHONE_NUMBER_ID: z
    .string()
    .regex(/^\d{5,25}$/)
    .optional(),
  WHATSAPP_API_BASE: z.string().url().default('https://graph.facebook.com/v21.0'),
  /** Web Push (VAPID). Same rules as WHATSAPP_PROVIDER. */
  PUSH_PROVIDER: z.enum(['simulator', 'webpush', 'none']).default('simulator'),
  /** base64url uncompressed P-256 public key. */
  VAPID_PUBLIC_KEY: z.string().min(40).optional(),
  /** PKCS8 PEM (use VAPID_PRIVATE_KEY_FILE with a mounted secret instead where possible). */
  VAPID_PRIVATE_KEY: z.string().min(40).optional(),
  VAPID_PRIVATE_KEY_FILE: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().min(8).default('mailto:support@fincaploan.example'),
  /**
   * Insurance quote adapters. `simulator` (synthetic premiums) is dev/test only and rejected in production;
   * unset means simulator outside production and live inside it.
   */
  INSURANCE_QUOTE_ADAPTERS: z.enum(['simulator', 'live']).default('simulator'),
  /** Per-insurer deadline for a live quote fan-out. Slower insurers are reported as "did not respond". */
  QUOTE_FANOUT_TIMEOUT_MS: z.coerce.number().int().min(300).max(30_000).default(6000),
  /** Identical quote requests are answered from cache for this long (seconds). 0 disables. */
  QUOTE_CACHE_TTL_SECONDS: z.coerce.number().int().min(0).max(3600).default(300),
  /** How long a quote stays valid (and selectable). */
  QUOTE_VALIDITY_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
  /**
   * Regulated-vendor adapters (E5/E6). `simulator` is dev/test only (rejected in production); `http_generic` is a
   * production-shaped JSON/HTTPS adapter that needs <NAME>_BASE_URL (https) and <NAME>_API_KEY (or <NAME>_API_KEY_FILE).
   */
  CREDIT_BUREAU_PROVIDER: z.enum(['simulator', 'http_generic']).default('simulator'),
  CREDIT_BUREAU_NAME: z.enum(['CIBIL', 'EXPERIAN', 'EQUIFAX', 'CRIF']).default('CIBIL'),
  CREDIT_BUREAU_BASE_URL: z.string().url().optional(),
  CREDIT_BUREAU_API_KEY: z.string().min(16).optional(),
  CREDIT_BUREAU_API_KEY_FILE: z.string().min(1).optional(),
  KYC_PROVIDER: z.enum(['simulator', 'http_generic']).default('simulator'),
  KYC_BASE_URL: z.string().url().optional(),
  KYC_API_KEY: z.string().min(16).optional(),
  KYC_API_KEY_FILE: z.string().min(1).optional(),
  AA_PROVIDER: z.enum(['simulator', 'http_generic']).default('simulator'),
  AA_BASE_URL: z.string().url().optional(),
  AA_API_KEY: z.string().min(16).optional(),
  AA_API_KEY_FILE: z.string().min(1).optional(),
  ESIGN_PROVIDER: z.enum(['simulator', 'http_generic']).default('simulator'),
  ESIGN_BASE_URL: z.string().url().optional(),
  ESIGN_API_KEY: z.string().min(16).optional(),
  ESIGN_API_KEY_FILE: z.string().min(1).optional(),
  MANDATE_PROVIDER: z.enum(['simulator', 'http_generic']).default('simulator'),
  MANDATE_BASE_URL: z.string().url().optional(),
  MANDATE_API_KEY: z.string().min(16).optional(),
  MANDATE_API_KEY_FILE: z.string().min(1).optional(),
  /**
   * Chatbot LLM (wave 2, agent E). `simulator` composes answers from retrieved chunks with no model (dev/test only,
   * rejected in production). `anthropic` calls the Messages API; it needs ANTHROPIC_API_KEY (or _FILE).
   */
  LLM_PROVIDER: z.enum(['simulator', 'anthropic']).default('simulator'),
  ANTHROPIC_API_KEY: z.string().min(16).optional(),
  ANTHROPIC_API_KEY_FILE: z.string().min(1).optional(),
  ANTHROPIC_BASE_URL: z.string().url().default('https://api.anthropic.com'),
  CHATBOT_MODEL: z.string().min(3).max(80).default('claude-haiku-5-5'),
  CHATBOT_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(64).max(4096).default(700),
  CHATBOT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(20_000),
  CHATBOT_RETRIES: z.coerce.number().int().min(0).max(4).default(2),
  /** Platform-wide token budget per UTC day (input + output). When spent the assistant answers from the knowledge base only. */
  CHATBOT_DAILY_TOKEN_LIMIT: z.coerce.number().int().min(1000).default(2_000_000),
  /** Optional USD list prices per million tokens, used only for the admin cost estimate and CHATBOT_DAILY_COST_LIMIT_USD. */
  CHATBOT_INPUT_USD_PER_MTOK: z.coerce.number().min(0).default(0),
  CHATBOT_OUTPUT_USD_PER_MTOK: z.coerce.number().min(0).default(0),
  CHATBOT_DAILY_COST_LIMIT_USD: z.coerce.number().min(0).default(0),
  /** Document OCR / extraction (document vault). `simulator` is dev/test only. */
  OCR_PROVIDER: z.enum(['simulator', 'http_generic']).default('simulator'),
  OCR_BASE_URL: z.string().url().optional(),
  OCR_API_KEY: z.string().min(16).optional(),
  OCR_API_KEY_FILE: z.string().min(1).optional(),
  VENDOR_HTTP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(8000),
  /** HMAC secret for inbound KYC/e-sign/mandate/AA vendor webhooks (`x-signature: t=..,v1=..`). Unset: only dev/test uses a built-in dev secret. */
  KYC_WEBHOOK_SECRET: z.string().min(24).optional(),
  /** HMAC secret for payment-provider callbacks. Unset => callbacks are rejected (fail closed). */
  PAYMENTS_WEBHOOK_SECRET: z.string().min(32).optional(),
  STORAGE_DIR: z.string().default('.storage'),
  FILE_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  /** Page that accepts ?token=... and calls POST /auth/password-reset/confirm. */
  PASSWORD_RESET_URL: z.string().url().optional(),
  PUBLIC_BASE_URL: z.string().url().default('http://localhost:3000'),
  /** In-process cache for the PUBLIC catalog (identical for all callers). 0 disables. */
  CATALOG_CACHE_TTL_MS: z.coerce.number().int().min(0).max(60_000).default(5000),
  /** Short in-process cache for hot configuration reads (settings, current consent text). 0 disables. */
  CONFIG_CACHE_TTL_MS: z.coerce.number().int().min(0).max(60_000).default(3000),
  JOB_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(50),
  JOB_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(10),
  JOB_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 chars'),
  /** base64 of 32 random bytes. Production: sourced from a secrets manager / KMS. */
  ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, {
    message: 'ENCRYPTION_KEY must be base64 of exactly 32 bytes',
  }),
  /** Id stamped on everything encrypted with ENCRYPTION_KEY. Change it (and move the old key to RETIRED) when rotating. */
  ENCRYPTION_KEY_ID: z
    .string()
    .regex(/^[a-z0-9_-]{1,16}$/)
    .default('k1'),
  /** Decrypt-only keys still needed for old data: "id:base64,id:base64". Remove after `pnpm rotate-keys` verifies clean. */
  ENCRYPTION_KEYS_RETIRED: z.string().optional(),
  /** Stable key for blind indexes (phone/email hashes). Set it separately so encryption-key rotation never changes hashes. */
  BLIND_INDEX_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, {
      message: 'BLIND_INDEX_KEY must be base64 of exactly 32 bytes',
    })
    .optional(),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(600),
  REFRESH_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(3600)
    .default(60 * 60 * 24 * 7),
  STEP_UP_WINDOW_SECONDS: z.coerce.number().int().min(30).max(900).default(300),
  LOGIN_MAX_FAILURES: z.coerce.number().int().min(3).max(20).default(5),
  LOGIN_LOCK_SECONDS: z.coerce.number().int().min(60).default(900),
  THROTTLE_LOGIN_PER_MINUTE: z.coerce.number().int().min(1).default(10),
  THROTTLE_DEFAULT_PER_MINUTE: z.coerce.number().int().min(1).default(120),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(input: Record<string, unknown>): Env {
  // In production an unset messaging provider means "channel disabled", never "simulator".
  const raw: Record<string, unknown> =
    input.NODE_ENV === 'production'
      ? {
          ...input,
          WHATSAPP_PROVIDER: input.WHATSAPP_PROVIDER ?? 'none',
          PUSH_PROVIDER: input.PUSH_PROVIDER ?? 'none',
        }
      : { ...input };
  // Local development shows the seeded showcase catalogue by default (it is all `is_sample`); test and production
  // keep samples hidden unless set explicitly, and production refuses an explicit true below.
  if (raw.PUBLIC_INCLUDE_SAMPLES === undefined && (raw.NODE_ENV ?? 'development') === 'development')
    raw.PUBLIC_INCLUDE_SAMPLES = 'true';
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${issues}`);
  }
  const env = parsed.data;
  // Unset in production means "live"; an explicit simulator in production is rejected below.
  if (raw.INSURANCE_QUOTE_ADAPTERS === undefined && env.NODE_ENV === 'production')
    env.INSURANCE_QUOTE_ADAPTERS = 'live';
  const smsProblems: string[] = [];
  if (env.SMS_PROVIDER === 'msg91') {
    if (!env.MSG91_AUTH_KEY && !env.MSG91_AUTH_KEY_FILE)
      smsProblems.push('SMS_PROVIDER=msg91 needs MSG91_AUTH_KEY (or MSG91_AUTH_KEY_FILE)');
    if (!env.MSG91_OTP_TEMPLATE_ID)
      smsProblems.push('SMS_PROVIDER=msg91 needs MSG91_OTP_TEMPLATE_ID');
    if (!env.MSG91_BASE_URL.startsWith('https://'))
      smsProblems.push('MSG91_BASE_URL must be https (the API key travels in a header)');
  }
  if (env.WHATSAPP_PROVIDER === 'cloud') {
    if (!env.WHATSAPP_ACCESS_TOKEN && !env.WHATSAPP_ACCESS_TOKEN_FILE)
      smsProblems.push('WHATSAPP_PROVIDER=cloud needs WHATSAPP_ACCESS_TOKEN (or _FILE)');
    if (!env.WHATSAPP_PHONE_NUMBER_ID)
      smsProblems.push('WHATSAPP_PROVIDER=cloud needs WHATSAPP_PHONE_NUMBER_ID');
    if (!env.WHATSAPP_API_BASE.startsWith('https://'))
      smsProblems.push('WHATSAPP_API_BASE must be https');
  }
  if (env.PUSH_PROVIDER === 'webpush') {
    if (!env.VAPID_PUBLIC_KEY || (!env.VAPID_PRIVATE_KEY && !env.VAPID_PRIVATE_KEY_FILE))
      smsProblems.push('PUSH_PROVIDER=webpush needs VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY(_FILE)');
  }
  if (env.NODE_ENV === 'production') {
    if (env.WHATSAPP_PROVIDER === 'simulator')
      smsProblems.push(
        'WHATSAPP_PROVIDER=simulator is not allowed in production (use cloud or none)',
      );
    if (env.PUSH_PROVIDER === 'simulator')
      smsProblems.push(
        'PUSH_PROVIDER=simulator is not allowed in production (use webpush or none)',
      );
  }
  if (smsProblems.length) throw new Error(`Invalid environment: ${smsProblems.join('; ')}`);
  const vendorProblems: string[] = [];
  const prodVendorProblems: string[] = [];
  for (const [name, provider, base, key, keyFile] of [
    [
      'CREDIT_BUREAU',
      env.CREDIT_BUREAU_PROVIDER,
      env.CREDIT_BUREAU_BASE_URL,
      env.CREDIT_BUREAU_API_KEY,
      env.CREDIT_BUREAU_API_KEY_FILE,
    ],
    ['KYC', env.KYC_PROVIDER, env.KYC_BASE_URL, env.KYC_API_KEY, env.KYC_API_KEY_FILE],
    ['AA', env.AA_PROVIDER, env.AA_BASE_URL, env.AA_API_KEY, env.AA_API_KEY_FILE],
    ['ESIGN', env.ESIGN_PROVIDER, env.ESIGN_BASE_URL, env.ESIGN_API_KEY, env.ESIGN_API_KEY_FILE],
    [
      'MANDATE',
      env.MANDATE_PROVIDER,
      env.MANDATE_BASE_URL,
      env.MANDATE_API_KEY,
      env.MANDATE_API_KEY_FILE,
    ],
    ['OCR', env.OCR_PROVIDER, env.OCR_BASE_URL, env.OCR_API_KEY, env.OCR_API_KEY_FILE],
  ] as const) {
    if (provider === 'http_generic') {
      if (!base) vendorProblems.push(`${name}_PROVIDER=http_generic needs ${name}_BASE_URL`);
      else if (!base.startsWith('https://'))
        vendorProblems.push(`${name}_BASE_URL must be https (the API key travels in a header)`);
      if (!key && !keyFile)
        vendorProblems.push(
          `${name}_PROVIDER=http_generic needs ${name}_API_KEY (or ${name}_API_KEY_FILE)`,
        );
    }
    if (env.NODE_ENV === 'production' && provider === 'simulator')
      prodVendorProblems.push(
        `${name}_PROVIDER=simulator is not allowed in production; set ${name}_PROVIDER=http_generic`,
      );
  }
  if (env.LLM_PROVIDER === 'anthropic' && !env.ANTHROPIC_API_KEY && !env.ANTHROPIC_API_KEY_FILE)
    vendorProblems.push(
      'LLM_PROVIDER=anthropic needs ANTHROPIC_API_KEY (or ANTHROPIC_API_KEY_FILE)',
    );
  if (env.LLM_PROVIDER === 'anthropic' && !env.ANTHROPIC_BASE_URL.startsWith('https://'))
    vendorProblems.push('ANTHROPIC_BASE_URL must be https (the API key travels in a header)');
  if (env.NODE_ENV === 'production' && env.LLM_PROVIDER === 'simulator')
    prodVendorProblems.push(
      'LLM_PROVIDER=simulator is not allowed in production (a canned assistant must never answer customers); set LLM_PROVIDER=anthropic',
    );
  if (env.NODE_ENV === 'production' && !env.KYC_WEBHOOK_SECRET)
    prodVendorProblems.push(
      'KYC_WEBHOOK_SECRET is required in production (vendor completion webhooks are signed)',
    );
  if (env.CUSTOMER_OTP_CHANNEL === 'email' && !env.SMTP_HOST && env.NODE_ENV !== 'test')
    vendorProblems.push(
      'CUSTOMER_OTP_CHANNEL=email needs SMTP_HOST (and usually SMTP_USER/SMTP_PASS)',
    );
  if (env.SMTP_HOST && !env.SMTP_FROM && !env.SMTP_USER)
    vendorProblems.push('SMTP_HOST is set but neither SMTP_FROM nor SMTP_USER names a sender');
  if (vendorProblems.length) throw new Error(`Invalid environment: ${vendorProblems.join('; ')}`);
  if (env.NODE_ENV === 'production') {
    const problems: string[] = [];
    if (env.SMS_PROVIDER === 'simulator')
      problems.push(
        'SMS_PROVIDER=simulator is not allowed in production (customer OTP login would be down); set SMS_PROVIDER=msg91',
      );
    if (env.INSURANCE_QUOTE_ADAPTERS === 'simulator')
      problems.push(
        'INSURANCE_QUOTE_ADAPTERS=simulator is not allowed in production (synthetic premiums must never reach customers); set INSURANCE_QUOTE_ADAPTERS=live',
      );
    problems.push(...prodVendorProblems);
    if (env.SWAGGER_ENABLED) problems.push('SWAGGER_ENABLED must be false');
    if (env.DEV_STAFF_PASSWORD_ONLY)
      problems.push('DEV_STAFF_PASSWORD_ONLY must be false (staff MFA is mandatory in production)');
    if (env.PUBLIC_INCLUDE_SAMPLES)
      problems.push(
        'PUBLIC_INCLUDE_SAMPLES must be false (sample products carry invented figures)',
      );
    if (!env.PUBLIC_BASE_URL.startsWith('https://')) problems.push('PUBLIC_BASE_URL must be https');
    if (env.CORS_ORIGINS.length === 0)
      problems.push('CORS_ORIGINS must list the allowed web origins');
    if (env.CORS_ORIGINS.some((o) => o === '*' || o.startsWith('http://')))
      problems.push('CORS_ORIGINS must be explicit https origins');
    if (/replace|changeme|example|secret-secret|test|dev/i.test(env.JWT_SECRET))
      problems.push('JWT_SECRET looks like a placeholder');
    const key = Buffer.from(env.ENCRYPTION_KEY, 'base64');
    if (key.every((b) => b === key[0])) problems.push('ENCRYPTION_KEY has no entropy');
    if (env.TRUST_PROXY < 1)
      problems.push(
        'TRUST_PROXY must be >= 1 behind a load balancer (otherwise every client shares one rate-limit bucket)',
      );
    if (problems.length) throw new Error(`Invalid production environment: ${problems.join('; ')}`);
  }
  return env;
}
