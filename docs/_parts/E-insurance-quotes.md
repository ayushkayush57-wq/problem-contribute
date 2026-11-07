# Part E - Insurance quote engine (E3 live quotes)

Full design, adapters, env and frontend: `docs/e3-quotes.md`. Summary of the public contract (base `{API}/api/v1`, all `@Public`, rate limited, 404 while `compliance.insurance_distribution_enabled` is false):

| Route | Auth | Notes |
|---|---|---|
| `POST /insurance/quotes` | none | 202 `{data:{publicId, token, status, insurersTotal, expiresAt}}`. Body `{vertical, inputs, contact?, consents:[QUOTE_PROCESSING]}`; `inputs` is a strict per-vertical schema (health, term, car, two_wheeler, travel); money in paise. 400 validation (string[]), 409 stale consent, 503 no consent text, 429 rate limit |
| `GET /insurance/quotes/:publicId` | header `X-Quote-Token` (else 404) | `{data:{status, progress{total,responded,quoted,failed}, insurers[], quotes[], totalQuotes, simulated, ranking, disclosures}}`; query `insurer,minCover,maxCover,minPremium,maxPremium,minCsrBps,minNetwork,features,sort` (arrays as csv). Poll while `status=PENDING` |
| `POST /insurance/quotes/:publicId/select` | header `X-Quote-Token` (else 404) | 201 `{data:{reference, advisor, quote, simulated, whatNext[]}}`. Body `{quoteId? | advisor:true, addOnKeys?, name?, phone?, email?, city?, consents[]}`; creates a Lead (QUOTE_PROCESSING + LEAD_SUBMISSION, PARTNER_SHARING for a plan). 409 expired/stale consent |
| `POST /insurance/vehicle-lookup` | none | `{data:{found, vehicle|null}}`, `vehicle.simulated` true while only the simulator exists |

Quote objects always carry `simulated`; the UI must show "Simulated quote" when true.
