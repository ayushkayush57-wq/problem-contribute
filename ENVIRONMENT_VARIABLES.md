# Environment variables

Validated at boot by `src/config/env.ts` (zod). A bad value stops the process with a precise message. In `NODE_ENV=production` extra rules apply: https `PUBLIC_BASE_URL`, explicit https `CORS_ORIGINS`, no placeholder-looking `JWT_SECRET`, `ENCRYPTION_KEY` with entropy, `TRUST_PROXY >= 1`, Swagger off. Never commit real values; `.env.example` holds placeholders only. In production inject secrets from a secrets manager (not from files baked into images).

## Required
| Variable | Meaning |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string (TLS in production, least-privilege app role; migrations use a separate role). |
| `JWT_SECRET` | >= 32 chars. Signs access and MFA tokens. Rotating it logs everyone out. |
| `ENCRYPTION_KEY` | base64 of exactly 32 random bytes. AES-256-GCM key for fields; blind-index and file-URL keys are derived from it (HKDF). **Losing or changing it makes encrypted data unreadable** - back it up in the secrets manager; there is no rotation tooling yet. |

## Runtime
| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | development | `production` enables strict validation, HSTS, secure cookies and refuses simulators for sends. |
| `PORT` | 3000 | API only. |
| `LOG_LEVEL` | info | pino JSON logs; auth headers and cookies are redacted. |
| `PUBLIC_BASE_URL` | http://localhost:3000 | Origin used in tracking-link and signed-download URLs. Must be https in production. |
| `CORS_ORIGINS` | (empty) | Comma-separated exact origins. |
| `TRUST_PROXY` | 0 | Number of trusted proxy hops. Wrong values break per-client rate limiting (0 behind an LB = everyone shares one bucket; too high = clients can spoof). |
| `SWAGGER_ENABLED` | false | Dev only; rejected in production. |
| `WORKER_ENABLED` | false | Run the job poller in this process. `dist/worker.js` forces it on. Leave off on API instances in production. |
| `METRICS_TOKEN` | (unset) | >= 24 chars. Bearer token for `GET /metrics`. Unset = the endpoint does not exist. |

## Database
| Variable | Default | Notes |
|---|---|---|
| `DB_POOL_MAX` | 10 | Per process. Keep (API + worker instances) x pool below the server's `max_connections`; use a pooler (PgBouncer) at scale. |
| `DB_STATEMENT_TIMEOUT_MS` | 30000 | Server-side kill for runaway statements. |
| `SLOW_QUERY_MS` | 500 | Statements slower than this are logged (text only, never parameters). |

## Security / auth
| Variable | Default | Notes |
|---|---|---|
| `ACCESS_TOKEN_TTL_SECONDS` | 600 | |
| `REFRESH_TOKEN_TTL_SECONDS` | 604800 | |
| `STEP_UP_WINDOW_SECONDS` | 300 | Freshness of MFA for sensitive actions. |
| `LOGIN_MAX_FAILURES` / `LOGIN_LOCK_SECONDS` | 5 / 900 | |
| `THROTTLE_DEFAULT_PER_MINUTE` | 120 | Per client address, per process. |
| `THROTTLE_LOGIN_PER_MINUTE` | 10 | Auth endpoints. |
| `THROTTLE_LEAD_PER_MINUTE`, `THROTTLE_REDIRECT_PER_MINUTE`, `THROTTLE_LINKS_PER_MINUTE`, `THROTTLE_PAYOUT_PROFILE_PER_MINUTE` | 20 / 600 / 30 / 5 | Read lazily from the environment (not in the zod schema). |
| `JSON_BODY_LIMIT_KB` | 200 | |

## Integrations / storage
| Variable | Default | Notes |
|---|---|---|
| `INSURANCE_QUOTE_ADAPTERS` | simulator (dev/test), live (production) | `simulator` serves synthetic premiums and is **rejected at boot in production**. See `docs/e3-quotes.md`. |
| `QUOTE_FANOUT_TIMEOUT_MS`, `QUOTE_CACHE_TTL_SECONDS`, `QUOTE_VALIDITY_MINUTES` | 6000 / 300 / 60 | Per-insurer quote deadline; identical-request cache; quote validity. |
| `THROTTLE_QUOTE_PER_MINUTE`, `THROTTLE_QUOTE_READ_PER_MINUTE` | 20 / 240 | Quote create/select and read rate limits (read lazily). |
| `QUOTE_SECRET_<REF>` | (unset) | **Secret.** Credential for the quote integration whose `secretRef` is `<REF>` (upper-cased, non-alphanumerics become `_`). |
| `SMS_PROVIDER` | simulator | `simulator` (dev/test only, **rejected at boot in production**) or `msg91`. Customer OTP login needs a real provider in production. |
| `MSG91_AUTH_KEY` | (unset) | **Secret.** MSG91 API key (>= 16 chars), sent only in the `authkey` request header. Required when `SMS_PROVIDER=msg91` unless `MSG91_AUTH_KEY_FILE` is set. Inject from the secrets manager; never commit it. |
| `MSG91_AUTH_KEY_FILE` | (unset) | Path of a mounted secret file holding the key (Docker/Kubernetes secret). Wins over `MSG91_AUTH_KEY`. |
| `MSG91_OTP_TEMPLATE_ID` | (unset) | Required for `msg91`. Id of the **DLT-approved** OTP template registered in MSG91. |
| `MSG91_OTP_VARIABLE` | otp | Name of the template variable (`##otp##`) that receives the 6-digit code. Must match the template. |
| `MSG91_GENERIC_TEMPLATE_ID` / `MSG91_GENERIC_VARIABLE` | (unset) / message | Optional DLT template for free-text SMS notifications. Without it only OTP SMS is sent and SMS notifications fail closed (they are retried/dead-lettered, never sent unregistered). |
| `MSG91_BASE_URL` | https://control.msg91.com | Must be https. Override only for a proxy/sandbox. |
| `SMS_HTTP_TIMEOUT_MS` | 5000 | Hard timeout per provider call (1000-30000). |
| `PAYMENTS_WEBHOOK_SECRET` | (unset) | >= 32 chars. HMAC secret for payment callbacks; unset = callbacks rejected. |
| `STORAGE_DIR` | .storage | Local-disk storage (dev). Bind an encrypted object-store adapter to `STORAGE_PORT` in production. |
| `FILE_URL_TTL_SECONDS` | 300 | Lifetime of signed download links. |

## Performance
| Variable | Default | Notes |
|---|---|---|
| `CATALOG_CACHE_TTL_MS` | 5000 | In-process cache of PUBLIC catalog reads; cleared immediately by governed changes in the same process. 0 disables. |
| `CONFIG_CACHE_TTL_MS` | 3000 | Settings and current-consent-text cache. 0 disables. |
| `JOB_BATCH_SIZE` / `JOB_CONCURRENCY` / `JOB_POLL_INTERVAL_MS` | 50 / 10 / 1000 | Worker tuning; idle polling interval only applies when the queue is empty. |

The SMS provider key is the one third-party credential read from the environment (or a mounted secret file) because the OTP path has no per-partner row to hang a `secretRef` on. Other third-party credentials (email, lenders, insurers, payment rail) are **not** environment variables of this codebase: a partner integration stores a `secretRef` pointing at the secrets manager, and adapters resolve it at call time.

| `DEV_STAFF_PASSWORD_ONLY` | `false` | Local development only. `true` lets staff sign in with email + password alone and skips step-up (no authenticator code). Logged as `auth.login_dev_password_only`. **Boot fails in production if true.** |

## Credit bureau, KYC, Account Aggregator, e-sign, e-mandate (E5/E6)

Each family has an adapter switch. `simulator` is dev/test only and **rejected at boot in production**; `http_generic` is a production-shaped JSON/HTTPS skeleton (see `docs/e5-credit.md`, `docs/e6-kyc.md`). Keys are secrets: set from the secrets manager or mount a file and use the `_FILE` variant (the file wins). Base URLs must be https.

| Variable | Default | Meaning |
|---|---|---|
| `CREDIT_BUREAU_PROVIDER` / `CREDIT_BUREAU_NAME` | simulator / CIBIL | Adapter and bureau label (CIBIL, EXPERIAN, EQUIFAX, CRIF) |
| `CREDIT_BUREAU_BASE_URL`, `CREDIT_BUREAU_API_KEY` (`_FILE`) | unset | Required for `http_generic` |
| `KYC_PROVIDER`, `KYC_BASE_URL`, `KYC_API_KEY` (`_FILE`) | simulator | DigiLocker, PAN, video KYC, bank penny-drop |
| `AA_PROVIDER`, `AA_BASE_URL`, `AA_API_KEY` (`_FILE`) | simulator | Account Aggregator |
| `ESIGN_PROVIDER`, `ESIGN_BASE_URL`, `ESIGN_API_KEY` (`_FILE`) | simulator | e-Sign |
| `MANDATE_PROVIDER`, `MANDATE_BASE_URL`, `MANDATE_API_KEY` (`_FILE`) | simulator | e-NACH / UPI AutoPay |
| `VENDOR_HTTP_TIMEOUT_MS` | 8000 | Hard timeout for these vendor calls (one attempt, no retry) |
| `KYC_WEBHOOK_SECRET` | unset | **Secret** (>= 24 chars). HMAC secret for `POST /webhooks/kyc/:provider`. Required in production; dev/test use a built-in dev secret |
| `THROTTLE_CREDIT_PULL_PER_MINUTE` | 5 | Per-client limit on `POST /me/credit/report` |
