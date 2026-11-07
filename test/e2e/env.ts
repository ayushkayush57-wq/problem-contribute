// Loaded via jest setupFiles. Deterministic, non-secret test values only.
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.JWT_SECRET = 'test-jwt-secret-test-jwt-secret-1234567890';
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.THROTTLE_LOGIN_PER_MINUTE = '10000';
process.env.THROTTLE_DEFAULT_PER_MINUTE = '100000';
process.env.LOGIN_MAX_FAILURES = '5';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://fin:fin@localhost:5432/fin_test';
process.env.THROTTLE_LEAD_PER_MINUTE = '100000';
process.env.THROTTLE_LINKS_PER_MINUTE = '100000';
process.env.PAYMENTS_WEBHOOK_SECRET = 'pay-webhook-secret-pay-webhook-secret-123';
process.env.THROTTLE_PAYOUT_PROFILE_PER_MINUTE = '100000';
process.env.METRICS_TOKEN = 'metrics-token-metrics-token-1234';
process.env.DB_STATEMENT_TIMEOUT_MS = '3000';
process.env.CATALOG_CACHE_TTL_MS = '0';
process.env.CONFIG_CACHE_TTL_MS = '0';
process.env.THROTTLE_REDIRECT_PER_MINUTE = process.env.THROTTLE_REDIRECT_PER_MINUTE ?? '100000';
process.env.THROTTLE_ELIGIBILITY_PER_MINUTE = '100000';
process.env.THROTTLE_ELIGIBILITY_READ_PER_MINUTE = '100000';
