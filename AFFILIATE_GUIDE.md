# Affiliate guide

For affiliates (websites, communities, comparison/deal blogs, performance marketers). The portal is an API today; a UI can be built over the same endpoints (`/api/v1/portal/*`).

## Getting started
1. **Register** `POST /portal/register` with your business/site details, phone, traffic sources, promotion methods and acceptance of the current terms (`GET /portal/terms`).
2. **Verification & review** - our team verifies your identity (and business, where relevant) and a *different* person approves you. You can sign in meanwhile, but you cannot generate links until your status is **ACTIVE**. Statuses: VERIFICATION_PENDING -> UNDER_REVIEW -> APPROVED -> ACTIVE (REJECTED / SUSPENDED / TERMINATED possible).
3. **Campaigns** - `GET /portal/campaigns` lists open campaigns (dates, approved landing pages, products, creatives, terms). Apply with `POST /portal/campaigns/:id/apply`; you can also be invited. Links are only possible after our team **approves your participation**.
4. **Links** - `POST /portal/links {campaignId, landingPageId, productId?, utm?, expiresAt?}`. Only approved landing pages and the campaign's products are accepted. You get `https://.../r/<code>` (opaque, no personal data) and an SVG QR code (`GET /portal/links/:id/qr`). UTM keys allowed: utm_source/medium/campaign/term/content with simple values.
5. **Promo codes** can be assigned to you for campaigns where codes are allowed; leads quoting your code are attributed even without a click.

## How you are credited
- Every redirect is a **raw click**; automated/suspicious traffic is flagged and never credited. A lead is credited to you when it carries a valid click id (or your promo code) inside the campaign's **attribution window** (default 30 days) and your account and participation are still active. One credit per lead; later signals never overwrite it. Models: last-touch or first-touch (per campaign; first-touch uses the visitor's earliest consented click).
- Leads created by you or for your own phone number are flagged as self-referral and earn nothing.
- **Conversions** progress: lead -> qualified lead -> application -> partner-confirmed -> disbursed/issued. Your campaign names the **qualifying event** that earns commission (usually partner-confirmed). Clicks and plain leads are never paid unless the campaign explicitly pays on them, and even then they wait for validation.
- Campaign caps (total or daily conversions) and budgets are enforced; conversions beyond a cap are recorded as rejected with the reason.
- If a partner later withdraws an outcome (chargeback, cancellation) the conversion is **reversed** and the commission reversed with it - after payout this becomes a deduction from future earnings.

## Reports (`/portal/reports/summary`, `/portal/reports/leads`)
Raw / valid / suspected-bot clicks, consented unique visitors, attributed leads, conversions by type (valid / rejected / reversed). Lead rows show a reference, stage and dates only - **never customer personal data**. Every metric's definition is in the response. Figures can lag by minutes (summaries refresh every 15 minutes).

## Money (`/portal/commissions`, `/portal/balance`)
Commission statuses: PENDING -> (UNDER_VALIDATION) -> CONFIRMED -> PAYABLE -> APPROVED_FOR_PAYOUT -> PROCESSING -> PAID (or REJECTED / REVERSED). Confirmed commission is **held** (default 30 days: customer cooling-off / partner clawback window) and then becomes payable. Rates follow the agreement in force when the conversion happened.

**Payout:** add your bank or UPI details (`POST /portal/payout-profile`, password required; details are stored encrypted and never shown back). Our finance team verifies them. Then request a payout (`POST /portal/payouts`) once your payable balance reaches the minimum. Review, approval and dispatch are done by three different people; you are notified by email; a payout is marked paid only after the payment provider confirms it. Changing your details after a request voids it for security - request again. Tax/invoice details required by law may be requested before approval.

## Rules (summary; the signed terms prevail)
No incentivised or misleading traffic, no bots, no brand/trademark bidding where prohibited, no claims about guaranteed approval, rates or premiums beyond the approved creatives, clear disclosure of your commercial relationship, no collecting customer data yourself for our products. Breaches lead to reversal of affected conversions, suspension (links die immediately) and possibly termination.

## Support
`/portal/tickets` for questions about verification, tracking or payouts. Ticket messages are visible to our support team only.
