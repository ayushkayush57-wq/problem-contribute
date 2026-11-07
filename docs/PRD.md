# Fincaploan: Product Requirements Document (PRD) v1.0 DRAFT

Status: draft for review. Nothing in this document is implemented yet. After you review, you tell me which epics or phases to implement.
Date: 2026-11-07. Owner: product. Audience: you (founder), engineering, compliance counsel, partner managers.

---

## 0. How to read this document (evidence and confidence)

This PRD is only as good as its sources. Be clear about them:

| Tag | Meaning |
|---|---|
| **[V]** | **Verified**: read from a public page in this research session (BankBazaar, CRED, Wishfin, CreditMantri, MyLoanCare, IRDAI web-aggregator FAQ). |
| **[K]** | **Industry knowledge**: how Indian loan/insurance marketplaces generally work, written from my own knowledge. Not observed on a live page in this session. Must be validated against the live market and by counsel before launch. |
| **[R]** | **Repository fact**: read from your existing code and docs. |
| **[X]** | **Not verified**: required but I could not get a source (RBI directions text, DPDP text, IRDAI regulation text). Needs counsel. |

**Important limits of this research**
1. **paisabazaar.com returned HTTP 403 and policybazaar.com timed out** for the automated fetcher. I therefore have **no verified description of either site**. Requirements below that say "Paisabazaar-style" or "Policybazaar-style" are **[K]**. To get exact flows, a human should walk through both sites and record screens (or save HTML/screenshots into the repo), and I will then diff this PRD against them.
2. **"Exactly the same" is not advisable.** Matching *functionality and flow quality* is the goal. Copying another company's text, design, trade dress, brand names, images, or code can create trademark/copyright/passing-off risk. This PRD specifies feature parity with original design, copy and data.
3. **Regulation changes the product.** RBI digital lending rules, IRDAI web-aggregator rules and the DPDP Act decide what a marketplace may show, collect and say. Sections 3 and 21 list what must be confirmed by counsel **[X]**.
4. Two business facts change the whole plan and need your decision (section 24): (a) **are you a loan "Lending Service Provider" (LSP) and/or an insurance web aggregator, a corporate agent, or a lead-generation affiliate?** Each is a different licence and different obligations; (b) **who are your signed lender and insurer partners?** Without live partner data feeds, rates and premiums cannot be real.

---

## 1. Vision, goals, non-goals

### 1.1 Vision
India's most trusted place to compare, check eligibility for, apply for and manage loans, credit and insurance, with a clear, honest, fast journey from "I need money/cover" to "it's sanctioned/issued", and after-sales support.

### 1.2 Goals (12-18 months)
1. Cover the full consumer **loan** catalogue (personal, home, business, LAP, education, car, two-wheeler, gold, balance transfer, credit cards, and more) with accurate, dated lender data.
2. Cover mainstream **insurance** (health, term, car, two-wheeler, travel, and later savings/retirement, home, PA, critical illness) through insurer quote integrations.
3. A **free credit score and report** with soft-pull consent, monitoring and improvement guidance.
4. **Instant eligibility and offers** that do not hurt the customer's score, with a clear "why this offer" explanation.
5. A **digital application journey** (KYC, documents, e-sign, e-mandate) that hands over a complete file to the lender.
6. **Post-sale value**: tracking, renewals, policy wallet, claim assistance, EMI reminders.
7. **Distribution at scale**: SEO content engine, affiliate/influencer, B2B2C APIs, apps, WhatsApp.
8. **Operational excellence**: partner portal, CRM, telephony, QA, fraud controls, analytics.

### 1.3 Non-goals (initially)
- Becoming a lender or insurer ourselves.
- Collections, loan servicing for the lender, or credit decisioning on behalf of a lender (we match and route; the lender decides).
- Crypto, stock broking, mutual-fund distribution (separate licences). Listed under "later" only.
- Offering any product to minors or to non-India residents.

### 1.4 Personas
| Persona | Needs | Key journeys |
|---|---|---|
| Salaried borrower (25-40) | Fast personal loan, low rate, no paperwork | Eligibility → offers → apply → disbursal |
| First-time borrower / thin file | Know if they qualify, build credit | Credit score → improvement plan → eligible offers |
| Self-employed/MSME owner | Working capital, business loan | Business eligibility → GST/bank statement share → offers |
| Home buyer | Rates, balance transfer, LAP | Home loan eligibility, BT savings, tracking |
| Parent/family head | Health + term cover | Quote, compare, claim-ratio, buy/advisor call |
| Senior citizen/dependants | Simple health cover | Guided quote, advisor-assisted |
| Existing customer | Renewals, status, documents | Dashboard, reminders |
| Affiliate/influencer | Links, reports, payouts | Existing portal + enhancements |
| Lender/insurer partner manager | Quality leads, status sync, billing | Partner portal and APIs |
| Staff (ops, support, compliance, finance) | Efficient work, audit | Admin panel, CRM, dialer, QA |

### 1.5 Success metrics (north star and guardrails)
- **North star:** funded loans + issued policies per month (partner-confirmed).
- Funnel: visit → eligibility start → eligibility complete → offer view → application submit → partner-confirmed approval → disbursal/issuance. Target improvements tracked per step.
- Quality: lead-to-sanction rate per lender, duplicate rate, rejected-for-bad-data rate.
- Trust: complaint rate per 1,000 leads, time to resolve, NPS/CSAT.
- Speed: p75 LCP < 2.5 s mobile, eligibility result < 10 s, quote results < 8 s.
- Reliability: 99.9% availability public journeys, zero lost leads.
- Compliance: 100% of leads with stored consent artefact, 0 undisclosed-fee findings in audit.

---

## 2. Market and competitor feature matrix

### 2.1 Verified observations on competitors [V] (no Paisabazaar/Policybazaar data)

| Feature | Seen on | Detail |
|---|---|---|
| Bank-by-bank rate table with "rates updated on" date | BankBazaar | Rate range, max amount, "contact bank" when no data |
| Headline loan summary (rate, amount, tenure, processing fee) | BankBazaar | Fee quoted as "x% + GST" |
| Free credit score, soft enquiry, consent to fetch | BankBazaar | Mobile + OTP + age check; explicit "authorised representative" consent with decline link; optional WhatsApp updates |
| Score range table, factor weights, free vs paid report, video report, simulator, dispute guide | BankBazaar | Bureau: Experian |
| Per-lender pages with EMI calculator, customer care, loan status | BankBazaar | |
| EMI calculator with amortisation, eligibility and preclosure calculators | BankBazaar | |
| Education on e-sign, NACH/ECS repayment, top-up, BNPL, approval tips | BankBazaar | |
| RBI prepayment rule shown | BankBazaar | No prepayment charge on floating-rate individual non-business personal loans sanctioned/renewed from 1 Jan 2026 (cited by the page) |
| Ombudsman info | BankBazaar | After 30 days unresolved complaint |
| Credit health report, simulator, improvement programme (CreditFit), dispute/repair services | CreditMantri | Bureaus Equifax and CRIF; OTP by SMS or call; Google login; invite code |
| Eligibility-to-lender matching to reduce rejections | CreditMantri | 40+ lenders, community forum, reviews |
| Segment offers (armed forces, doctors, govt employees, women), goal-based "wishes" | Wishfin | WhatsApp apply, named-advisor testimonials |
| Named grievance officer, consent-withdrawal page, anti-fraud "never pay upfront", "we sell no loans / charge no fee" | Wishfin | |
| Full **cost-of-loan illustration with APR**, platform fee, total payable, sample agreement | MyLoanCare | Regulated-lender page |
| IRDAI corporate-agent registration shown in footer | CreditMantri | |
| Rewards, bill pay, spend insights, membership gated by score | CRED | Not a marketplace, but sets UX expectations |
| IRDAI web aggregator rules | irdai.gov.in FAQ | Registration, 3-year COR, ₹25 lakh capital, no advertising on site, no telemarketing without approval, limited product list (Form Q), no agents/POSPs |

### 2.2 Paisabazaar/Policybazaar parity checklist [K] (to validate by walkthrough)
Generally offered by large Indian marketplaces (treat as a hypothesis list):
- Category mega-menu: loans, credit cards, insurance, investments, tools, "check credit score".
- Eligibility-first loan flow (mobile + OTP, then 5-10 short questions), then a ranked offer list with "check eligibility" per lender; callback/advisor option.
- Insurance quote-first flow, plan cards with premium, cover, claim-settlement ratio, network hospitals, add-ons, compare tray, "buy online" and "talk to expert".
- Lender/insurer detail pages for SEO; rate tables; city and product-combination pages.
- Calculators (EMI, eligibility, BT, prepayment, premium, cover).
- Free credit score and monitoring; pre-approved offers for score holders.
- Dashboard with application status, policy wallet, renewals, claim help.
- Apps (Android/iOS), WhatsApp, regional languages, reviews, rewards.

### 2.3 Where we can be better (differentiators)
1. **Transparent ranking:** show "why this offer" and clearly separate sponsored placement from match score.
2. **Total-cost truth:** APR and all-in cost on every card (the MyLoanCare pattern [V]), including fees paid to us.
3. **No-spam promise:** one verified consent per partner, one callback window of the customer's choosing, easy withdrawal.
4. **Reliability of rates:** every rate carries source and last-verified date (already in the data model [R]).
5. **After-sales:** one place for EMIs due, renewals, documents, claims.
6. **Fast on low-end phones and regional languages.**

---

## 3. Regulatory and compliance requirements (must be validated by counsel [X])

> I could not read the RBI Digital Lending Directions, the IRDAI Web Aggregator Regulations text or the DPDP Act in this session. The items below are the commonly cited obligations **[K]**; each must be confirmed against the current text.

### 3.1 Lending (RBI digital lending framework) [K/X]
- Disclose the **lender's name** clearly at every step; the loan is the lender's, not ours.
- Show a **Key Fact Statement (KFS)** with **APR**, all fees and charges, recovery mechanism, cooling-off/look-up period, grievance details **before** the customer accepts. We display lender-supplied KFS or a clearly labelled indicative illustration.
- No automatic increase of credit limit, no hidden/ambiguous charges, fees collected only per the lender's rules.
- **Data minimisation**, purpose-limited collection, explicit consent with audit trail, no access to phone contacts/media/files, consent withdrawal.
- **Grievance officer** details displayed; RBI ombudsman (CMS) information [V partial].
- Prepayment rule for floating-rate personal loans cited by BankBazaar [V partial].
- Our status (LSP or not) determines contractual obligations with lenders and what we may collect.

### 3.2 Insurance (IRDAI) [K/X]
- Insurance web aggregators need **IRDAI registration** and cannot advertise on the site, run unapproved telemarketing, or promote non-listed products [V from FAQ].
- Alternatively sell as a **corporate agent/broker** under their own rules.
- Display registration number/validity, insurer names, product UIN, "insurance is the subject matter of solicitation", premium illustrations as per insurer.
- Ranking/sort must not mislead; sponsored items labelled. Needs counsel.
- Point-of-sale disclosures, KYC and proposal data handling per insurer.

### 3.3 Data protection (DPDP Act, 2023 and rules) [X]
- Notice in plain language at collection; consent that is free, specific, informed, unambiguous, revocable as easily as given.
- Data-principal rights (access, correction, erasure, grievance, nomination) with response timelines.
- Children's data restrictions; breach notification; retention limits; significant data fiduciary extras possible at scale.
- Cross-border transfer limits as notified. Data residency in India recommended.
- Foundation exists [R]: versioned consent, privacy requests, retention with legal hold, encryption with key rotation.

### 3.4 Other
- **Credit bureau rules:** a licensed credit information company (CIC) agreement, consent artefact per pull, soft-pull only, storage limits.
- **KYC/Aadhaar:** use licensed KUA/sub-KUA or DigiLocker; never store Aadhaar number in plain form; masked display only.
- **TRAI/DLT** for SMS templates; WhatsApp Business policy for messaging.
- **Advertising rules** (ASCI) for claims such as "lowest rate", "instant approval".
- **Tax/GST** on platform fees; invoicing to partners.
- **Information security:** CERT-In incident reporting, ISO 27001 / SOC 2 path, VAPT, data localisation where required.

---

## 4. Current state vs target (gap summary)

Foundation already built and tested [R]: marketplace API (265 routes, 83 tables), public catalog/compare/calculators/enquiry, customer OTP account, affiliate/influencer portal, admin panel (catalog, CRM, campaigns, finance, CMS, security), maker-checker, ledger, audit chain, CSV imports (partners, products, insurance products), MSG91 adapter, hermetic E2E suite, security audit.

| Area | Today | Gap to target |
|---|---|---|
| Loan data model | One generic loan block (type, amount, rate, tenure, fee, ages, income, cities, notes, free JSON) | Category-specific structured fields, fee table, eligibility rules, documents, offers by profile |
| Insurance data model | Generic block (cover, ages, term, waiting, copay, deductible, exclusions, add-ons) | Health/term/motor/travel structures, riders, CSR, network, quote integration |
| Eligibility and offers | Enquiry only; no matching | Rules engine, soft pull, offer ranking, pre-approved offers |
| Quotes | `calculators/premium` returns 501 | Insurer quote adapters, premium on cards |
| Credit score | None | Bureau integration, report, monitoring |
| KYC/e-sign/e-mandate/AA | None | DigiLocker, Aadhaar e-sign, video KYC, AA/bank statement, e-NACH |
| Customer app | OTP account, tickets, docs | Application tracker, offers wallet, policy wallet, renewals, notifications centre |
| Communications | SMS (OTP), email simulator | WhatsApp, push, callback scheduler, IVR, preference centre, languages |
| Content/SEO | CMS pages, FAQs, redirects (SPA) | SSR/pre-render, programmatic pages, rate tables, glossary, blog engine |
| Reviews/ratings | None | Verified reviews, Q&A, moderation |
| Partner side | Webhook ingestion, simulator adapters | Partner portal, feeds, SLA, billing and reconciliation |
| Apps | Responsive web | PWA first, then native shells |
| Analytics | Admin dashboards | Event tracking, funnels, experimentation, warehouse, BI |
| Scale | 1 node ~1.3k req/s | CDN, replicas, pooling, queues, multi-AZ, DR |

---

## 5. Product scope map (epics)

| ID | Epic | Phase |
|---|---|---|
| E1 | Loan catalogue and offer data model | P1 |
| E2 | Loan eligibility and application journeys (all categories) | P1-P2 |
| E3 | Insurance catalogue and quote engine | P2-P3 |
| E4 | Offer matching, ranking and pre-approval engine | P2 |
| E5 | Credit score and report | P2 |
| E6 | KYC, documents, e-sign, e-mandate, Account Aggregator | P3 |
| E7 | Customer dashboard, tracking, renewals, policy/loan wallet | P1-P3 |
| E8 | Communications: WhatsApp, SMS, email, push, call-back, languages | P2 |
| E9 | Content, SEO and programmatic pages | P1-P2 |
| E10 | Tools and calculators suite | P1-P2 |
| E11 | Reviews, ratings, Q&A, social proof | P3 |
| E12 | Partner portal, feeds, SLA, billing | P2-P3 |
| E13 | Affiliate/influencer and B2B2C/white-label APIs | P2-P4 |
| E14 | Mobile apps (PWA then native) | P3-P4 |
| E15 | Admin, ops, CRM, telephony, QA | P1-P4 |
| E16 | Analytics, personalisation, experimentation | P2-P4 |
| E17 | Trust, fraud and abuse controls | P1-P4 |
| E18 | Platform, performance, scale, security, DR | all |

---

## 6. E1: Loan catalogue and offer data model

### 6.1 Loan categories (target list) [K]
Personal loan; instant/short-term personal loan; home loan; home loan balance transfer and top-up; loan against property; business loan (unsecured), MSME/working capital, overdraft, invoice/supply-chain financing, Mudra/government-scheme loans; education loan (domestic, abroad); new car loan, used car loan; two-wheeler loan; gold loan; loan against securities/mutual funds/FD; consumer durable/EMI; BNPL (only if partner-regulated); credit cards (separate vertical, see E1.6); personal loan balance transfer; agri loans (later).

### 6.2 Common offer fields (every loan product) [K, matching ~[R] where present]
| Group | Fields |
|---|---|
| Identity | Lender (id, name, logo, type bank/NBFC/fintech, RBI licence no.), product name, category, scheme name, source and last-verified date [R] |
| Amount | Min, max, step, "up to" cap by profile |
| Rate | Min/max interest, rate type (fixed/floating/reducing/flat), benchmark linkage (RLLR/EBLR/MCLR) and spread, APR range incl. fees, rate by tier (score, salary, employer category, LTV) |
| Tenure | Min/max months, moratorium |
| Fees | Processing fee (% and min/max, GST), prepayment/foreclosure rules (by rate type, by borrower type), part-payment limits, late payment, cheque bounce, conversion fee, stamp duty, legal/valuation/technical, documentation, insurance premium (bundled), CERSAI, other, plus "fee payable to platform" |
| Eligibility | Age min/max (at start and at maturity), min income (salaried/self-employed), employment types, min work experience/vintage, min score/CIBIL band, residence (cities, pincodes, states), nationality/residency, co-applicant rules, bureau requirement |
| Documents | KYC, income, address, bank statement months, ITR/GST, property/vehicle docs per category |
| Process | Digital vs branch, expected TAT, disbursal time, e-sign, e-mandate, physical verification |
| Content | Pros/cons, who it suits, FAQs, how-to-apply steps, terms link, KFS/sample agreement link, grievance contact |
| Flags | Pre-approved available, instant, zero-paperwork, women/segment offers, tie-up exclusivity, sponsored |
| Compliance | Disclaimer text, LSP disclosure, KFS template, last compliance review |

### 6.3 Category-specific fields [K]
- **Personal loan:** salary account preference, employer category (A/B/C/govt/MNC), min net salary by city tier, use-of-funds, top-up, part-prepayment, loan insurance option.
- **Home loan:** property type (ready, under-construction, plot, construction, renovation, extension), loan-to-value bands (≤30L, 30-75L, >75L), max LTV, women/first-time/PMAY subsidy flags, fixed/floating, balance-transfer eligibility, top-up, tax benefits (80C, 24b) calc, builder tie-ups (approved projects), legal/technical charges, insurance, tenure up to 30-35 years, step-up/flexi/overdraft variants.
- **LAP:** property types (residential, commercial, industrial), LTV (≤65%), occupancy (self-occupied, rented), valuation process, min income, purpose, ITR/no-ITR variants.
- **Business loan:** business vintage, turnover, ITR years, GST registration, profit, constitution (proprietor, partnership, pvt ltd), industry restrictions, collateral-free limits, CGTMSE cover, seasonality, daily/weekly repayment.
- **Education loan:** domestic/abroad, course type, institute category, collateral threshold, moratorium (course + 6/12 months), tax benefit u/s 80E, co-applicant, country list, interest subsidy schemes.
- **Car / two-wheeler:** new/used, vehicle age at end, on-road price funding %, make/model/variant, down payment, balloon/step-up EMI, dealer tie-ups, insurance bundling.
- **Gold loan:** gold purity (18-24K), LTV (up to 75%), valuation, tenure bullet/EMI, safe-keeping, release, per-gram rate slabs.
- **Loan against securities/FD:** eligible instruments, LTV by instrument, margin call rules, OD vs term.
- **Balance transfer:** minimum seasoning (EMIs paid), outstanding bounds, foreclosure charge impact, net-savings model.

### 6.4 Rate cards and slabs
- Slab engine: rate and fee depend on profile (score band, income band, employer category, LTV, amount, tenure). Store as **rule tables** versioned with effective dates; a rate-card import (CSV/XLSX-safe pipeline, feed/API) replaces manual entry.
- Show "starting at" rates honestly and a **"your estimated rate"** after eligibility, labelled indicative.

### 6.5 Lender master
Lender profile: licence, type, ratings, headquarters, grievance officer, customer care, reach (cities), approval stats if lawfully shareable, social proof (reviews), partner status, logo/brand usage permission.

### 6.6 Credit cards (adjacent vertical) [K]
Card master: issuer, network (Visa/Mastercard/RuPay/Amex), tier, annual and joining fee, fee waiver rules, rewards (earn rates by category, caps, milestone benefits), lounge access, fuel surcharge waiver, EMI conversion, interest-free days, APR, eligibility (income, age, score), documents, co-brand, secured/unsecured, "best for" tags, comparison. Application flow similar to loans.

### 6.7 Acceptance criteria (E1)
- A staff user can create any loan category from a form whose fields change with category, saved as typed fields (no free-text JSON for core data).
- Every displayed number has source and verification date; stale data (> N days) auto-hides or shows a warning.
- Bulk rate-card import with validation, preview and rollback.
- Public cards show APR and all-in cost where the data supports it, otherwise "ask lender".

---

## 7. E2: Loan eligibility and application journeys

### 7.1 Principles
- **Eligibility first, soft pull only**, no impact on score; hard pull only with the lender on application.
- One short form, progressive disclosure, resume anywhere, save drafts, never ask twice.
- Mobile + OTP (existing [R]) for identity; Hindi and regional languages.
- Clear consent per purpose: contact, credit bureau soft pull, share with selected lenders, marketing.
- Dark-pattern free: no pre-ticked boxes, no hidden skip, visible "no, thanks".

### 7.2 Common eligibility steps [K]
1. Loan type, amount, purpose.
2. Mobile + OTP + name; PAN (for score), date of birth, gender, pincode/city.
3. Employment: type (salaried/self-employed professional/self-employed business), employer or business name, monthly net income or annual turnover, work experience, existing EMIs, residence type.
4. Optional: email, existing salary-account bank (for lender fit), existing loans.
5. Consent for credit bureau soft pull and sharing with chosen lenders.
6. Result: score (if fetched), eligible lenders with offer details, indicative rate/EMI/amount, and "why".

### 7.3 Category forms (additional fields) [K]
| Category | Extra fields |
|---|---|
| Personal | Employer, designation, official email, salary mode, city of work, loan purpose |
| Home | Property identified?, property city, property value, agreement/cost, down payment, builder/project, property type, co-applicant (income), existing home loan (BT) with outstanding, current rate, lender, EMIs paid, tenure left |
| LAP | Property type, ownership, market value, occupancy, existing loans on property, loan purpose, ITR availability |
| Business | Business type and industry, vintage, annual turnover, last 2-3 years ITR/profit, GST number, bank turnover, collateral availability, loan purpose |
| Education | Country, institute and course, course fee, admission status, co-applicant details and income, collateral |
| Car / 2W | New/used, make-model-variant, on-road price, down payment, dealer city |
| Gold | Gold weight and purity, intended tenure, repayment mode |
| Credit card | Existing cards, spend pattern, preferences (travel, fuel, shopping) |
| Balance transfer | Current lender, outstanding, rate, remaining tenure, EMI |

### 7.4 Application journey (after choosing an offer) [K]
1. Review offer and **KFS/cost illustration** (APR, fees, total payable, tenure); explicit acceptance of lender terms.
2. Complete profile (address, PAN, Aadhaar via DigiLocker/OTP, references if required).
3. KYC (e-KYC/video KYC where lender supports), selfie, liveness.
4. Income proof: AA bank statement fetch, salary slips, ITR, GST, via secure upload.
5. Co-applicant/guarantor invitation by link.
6. Bank account verification (penny-drop/AA), **e-mandate/e-NACH** setup.
7. **E-sign** of agreement (Aadhaar e-sign) using lender's flow (embedded or redirect).
8. Submit; live tracker with stages and SLAs; lender decision webhook; disbursal confirmation.
9. Cooling-off and prepayment info; support entry points.

### 7.5 Lender hand-off modes
Per lender: (a) **API embed** (lead + bureau + decision), (b) **redirect with deep link and tokens**, (c) **lead push with callback**, (d) **email/file**. Priority: API/redirect; each mode needs adapter, SLA, retry, idempotency [R patterns exist].

### 7.6 Callback and advisor
Customer chooses a **time window** and language; one assigned advisor; callback attempts limited; recorded call consent; NDNC/DLT rules; disposition feeds CRM.

### 7.7 Acceptance criteria (E2)
- Eligibility result in < 10 s p75 on mobile.
- Draft resume works across devices after OTP.
- Every shared field is covered by a stored consent with timestamp, version, purpose, lender list.
- Dropoff recovery: resume reminders via SMS/WhatsApp (consent-bound).
- Duplicate and fraud checks (section 20) run before lender submission.

---

## 8. E3: Insurance catalogue and quote engine

### 8.1 Verticals
**Phase A:** health (individual, family floater, senior, top-up/super top-up, critical illness, personal accident, maternity), term life, car, two-wheeler, travel. **Phase B:** home, shop/commercial, cyber, pet, investment-linked, savings/guaranteed return, retirement/annuity, child plans. **Regulatory gating** per section 3.2: only products allowed for our licence type.

### 8.2 Plan data fields [K]
| Vertical | Fields |
|---|---|
| All | Insurer, plan name, UIN, version, sum insured bounds, premium (from quote), policy term, brochure and policy-wording links, claim process, grievance, insurer ratings, claim settlement ratio (CSR) with year/source, incurred claim ratio, solvency ratio, network size, add-ons/riders, exclusions, renewability, free-look period, tax benefit |
| Health | Room-rent limit, co-pay, deductible, sub-limits (cataract, joints, etc.), waiting periods (initial 30 d, PED 1-4 y, specific disease), pre/post hospitalisation days, day-care count, AYUSH, domiciliary, OPD, ambulance, restoration/recharge, no-claim bonus %, cumulative bonus, health check-ups, cashless network (hospital count, city search), claims TAT, zone-based pricing, age entry limits (child/adult/senior), lifelong renewal, disease management, global cover, maternity and newborn, mental health, organ donor, consumables cover |
| Term | Cover bands, term, premium payment term (single/limited/regular), payment frequency, plan variants (life, life plus, return of premium, increasing/decreasing cover, whole-life), riders (accidental death, critical illness, waiver of premium, income benefit), death benefit payout (lump sum/monthly income), smoker/non-smoker rates, medical underwriting rules, financial underwriting by income, NRI cover, CSR (individual, 3y/5y), tax |
| Motor (car/2W) | Plan type (comprehensive, third-party, own-damage), IDV range, NCB, depreciation and zero-dep, add-ons (engine protect, RTI, consumables, roadside assistance, key replace, NCB protect, passenger cover), voluntary deductible, garages network (cashless), claim TAT, PA owner-driver cover (mandatory), inspection rules, renewals, break-in policies |
| Travel | Trip type (single, multi-trip annual), geography (Schengen, worldwide excl. US, Asia, domestic), medical cover amount, sub-limits, trip delay/cancellation, baggage loss, passport loss, adventure sports, pre-existing conditions, age limits, student plans, claim helpline, visa-compliant cover letters |
| Home | Structure and contents cover, locations, natural calamity, theft, tenant plans |
| Savings/investment | Guaranteed vs market-linked, lock-in, surrender value, returns illustration (IRDAI-prescribed rates), charges, tax treatment |

### 8.3 Quote flow fields [K]
- **Health:** members (self, spouse, kids, parents) with ages/genders, pincode, mobile, pre-existing conditions per member, sum insured preference, income (for term), tobacco, annual premium budget; results with filters (insurer, cover, premium, features, CSR, hospital network, add-ons), sort (premium low/high, CSR, popularity), compare up to 3-4.
- **Term:** DOB, gender, smoker, annual income, education, occupation, cover and term, premium payment type.
- **Car:** registration number (RTO lookup via VAHAN/partner), make-model-variant, registration year, city (RTO), previous policy details (insurer, NCB, expiry, claim last year), IDV choice, add-ons, owner-driver PA, ownership transfer.
- **Two-wheeler:** same as car.
- **Travel:** destination(s), dates, travellers' ages, trip type, medical cover, activities.
- Common: name, mobile, email, consent to share with insurer, **speak to advisor** option (subject to IRDAI telemarketing rules [X]).

### 8.4 Quote engine architecture
- **Adapter per insurer** (API/SOAP/REST) with: auth, request mapping from our canonical quote request, response mapping to canonical plan, timeouts, circuit breakers, retries only on idempotent reads, caching of identical quotes for minutes.
- **Parallel fan-out** with partial results streamed to the UI; show "n of m insurers responded".
- **Canonical plan schema** unifies features for comparison; feature normalisation tables per vertical.
- **Static plan catalogue** (admin) for plan features; **live quote** only for premium and eligibility.
- Buy handoff: embedded proposal journey (if insurer allows) or redirect with prefilled data; policy issuance webhook back to us.
- Never show a placeholder premium as a real quote [R principle]; if no quote, show "Get quote".
- Insurer's disclosures and "insurance is subject matter of solicitation" shown as required.

### 8.5 Policy servicing
Renewal lookup (policy number, mobile), renewal reminders, policy wallet (documents), claim intimation helper (what to do, helplines, documents), network hospital/garage search, add-on mid-term, portability for health, nominee changes via insurer.

### 8.6 Acceptance criteria (E3)
- At least health and term quote for 3+ insurers live end to end; motor next.
- Comparison table by canonical features with "not supplied" handling [R].
- CSR display with source, year and definition tooltip; no cherry-picking.

---

## 9. E4: Offer matching, ranking and pre-approval engine

### 9.1 Eligibility rules engine
- Each lender product has **versioned rule sets** (age, income, vintage, score band, employer category, location, existing EMIs, FOIR ceiling).
- Evaluate in milliseconds for all products; output: eligible / maybe / not eligible with **reasons** ("income below ₹25k for this city tier").
- Rules editable by ops with approval workflow (maker-checker [R]) and testing sandbox.

### 9.2 Offer calculation
- Indicative **max loan, EMI, rate, tenure** from slab tables and FOIR; show assumptions.
- **Affordability** guardrail: show EMI-to-income and warn on over-borrowing (responsible lending).

### 9.3 Ranking
- Rank by **customer fit** (approval likelihood, rate, total cost, speed, features) with a transparent formula; **sponsored/boosted** placements labelled and capped, never overriding eligibility.
- A/B test ranking via experimentation platform; guard compliance rules (IRDAI/RBI).
- Lender "approval likelihood" model later (ML) trained on partner-confirmed outcomes; explainable.

### 9.4 Pre-approved offers
- From partners' pre-approved bases (hashed matching), or bureau-driven offers; consented; show expiry; one-click apply.

### 9.5 Acceptance criteria
- Results explain ineligibility; ranking formula documented; sponsored items labelled.
- Rule changes versioned; replay old decisions for audit.

---

## 10. E5: Credit score and report

- Integrate **at least one CIC** (CIBIL, Experian, Equifax, CRIF) under licence; consent artefact per pull; **soft enquiry only** [V pattern].
- Flow: mobile + OTP + PAN/DOB + consent (explicit, with decline), optional WhatsApp updates.
- Report: score, range band, account summary, enquiries, payment history, utilisation, age of credit, mix, dues, flags; **factor weights explainer**, **score simulator** (what-if), **improvement plan** (actions with expected impact, reminders), **dispute guide** and optional assisted dispute with bureau.
- **Monitoring:** monthly refresh (where allowed), alerts for new enquiry/account/score drop, dark-web/identity alerts later.
- **Free vs premium report** model [V pattern]: decide product strategy.
- Use score for **eligible offers**, never to mislead; adverse-score messaging is supportive.
- Storage limits and deletion per bureau agreement and DPDP.

---

## 11. E6: KYC, documents, e-sign, e-mandate, Account Aggregator

| Capability | Requirement |
|---|---|
| DigiLocker / e-KYC | Fetch Aadhaar (masked), PAN, driving licence via DigiLocker/partner; store only needed fields; never full Aadhaar number |
| Video KYC | Partner SDK with liveness, geolocation, recorded consent; fallback agent-assisted |
| Document vault | Customer vault per application, virus scan, type sniffing, previews, expiry; reuse docs across applications with consent |
| OCR/validation | PAN/Aadhaar/ITR/bank statement parsing, mismatch flags |
| Account Aggregator | Consent-based bank statement fetch (FIU or via TSP); analyser outputs income, FOIR, bounces, cash flow |
| Bank verification | Penny-drop / name match |
| e-Mandate | e-NACH/UPI autopay setup with lender's sponsor bank |
| e-Sign | Aadhaar e-sign or lender-provided journey |
| Co-applicant | Invite link, parallel KYC, joint consent |
| Employer verification | HRMS/official email OTP for salary proofs where available |

---

## 12. E7: Customer dashboard and lifecycle

- **Home:** score card, applications, offers and pre-approvals, EMI/renewal reminders, saved products, notifications, tasks ("upload bank statement").
- **Application tracker:** stages, SLA, lender contact, document requests, timeline (adds per-application history [gap in R]), status explanation, "what next".
- **Loan wallet:** active loans (from AA/bureau/manual), next EMI, outstanding, **prepayment and balance-transfer alerts** (rate drop notifications).
- **Policy wallet:** policies, documents, renewal dates, nominee, claim helper.
- **Profile and KYC vault**, family members, nominees, consent preferences, language, notification channels, data download/delete requests [R base].
- **Support:** tickets (exists [R]), chat/WhatsApp, callback, FAQs; grievance escalation path.
- **Rewards/referral** (later): invite friends, partner perks.

---

## 13. E8: Communications and localisation

- Channels: SMS (DLT templates), **WhatsApp Business** (templates, opt-in, session chat), email, push (PWA/app), in-app inbox, voice (IVR/callback).
- **Preference centre:** per purpose and channel; quiet hours; withdrawal in one tap; NDNC check.
- Orchestration: event → template → channel selection → fallback → delivery receipts → analytics.
- **Languages:** English, Hindi first; then Tamil, Telugu, Kannada, Malayalam, Marathi, Gujarati, Bengali, Punjabi, Odia. i18n architecture, translated product copy and legal text reviewed by counsel; right-to-left not needed.
- **Transactional vs marketing** split; marketing needs explicit opt-in [R base exists].

---

## 14. E9: Content, SEO and programmatic pages

- **Rendering:** move public routes to SSR/SSG (e.g. Next.js or edge pre-render) for SEO and speed; keep admin/portal as SPA.
- **Page types:** category hubs; **lender pages** (rates, eligibility, customer care, status) [V pattern]; **city pages** ("personal loan in Pune"); **comparison pages** ("HDFC vs ICICI home loan"); **rate tables** with "updated on" stamps [V]; **calculator pages**; **how-to guides**; **glossary**; **news/rate change alerts**; **FAQs**; **insurer/plan pages** with CSR; **checklists** (documents required).
- **Programmatic generation** from structured data with editorial templates and human review to avoid thin content.
- **Structured data:** FAQ, Breadcrumb, Product/FinancialProduct, Organization; no fake ratings.
- **CMS** (exists [R]) extended: authors with credentials, fact-check workflow, sources list, review dates, content calendar, internal-link suggestions, redirects, sitemap index, hreflang for languages.
- **Quality and compliance:** every claim sourced; "not financial advice" disclosures; editorial policy page.

---

## 15. E10: Tools and calculators

Existing: EMI, schedule, affordability, balance transfer, term cover [R]. Add:
Prepayment/part-payment and **preclosure** [V], loan eligibility by profile, home-loan eligibility, loan comparison, **tax-benefit** (80C/24b/80E), SIP-style goals if mutual funds ever added, PPF/FD/RD only as education, **health cover estimator**, **HLV/term calculator** (exists partly), motor IDV/NCB, **GST invoice/**platform-fee illustrations, **interest-rate tracker** with alerts, **credit-score simulator**, **debt-consolidation planner**, **EMI vs rent**, **loan-vs-lease**. All server-versioned with disclaimers [R principle].

---

## 16. E11: Reviews, ratings and social proof

- Verified-customer reviews tied to a completed application/policy; moderation, spam and conflict-of-interest controls; reply by lender.
- Aggregate ratings only from real reviews; no fabricated ratings or testimonials [R principle].
- Q&A per product with insurer/lender answers; community forum later [V pattern: CreditMantri].
- Complaint transparency page (counts and resolution times).

---

## 17. E12: Partner portal, feeds, SLA and billing

- **Partner portal** for lenders/insurers: dashboard (leads, status funnel, acceptance), lead inbox with SLA timers, status update forms, document access (consent-scoped), rate-card/plan uploader, offers and campaigns, invoices and reconciliation, users and API keys, webhook console with replay, sandbox.
- **APIs:** lead push, status webhook (exists [R]), offer feed, rate feed, pre-approval hashes, quote API, event schema registry, versioning, signed requests, mTLS option.
- **SLAs and quality:** first-response time, TAT, acceptance, sanction ratio, scorecards; automatic lead routing by performance, caps and exclusivity rules [R routing base].
- **Commercials:** CPL/CPA/%-of-disbursal models, payout tiers, clawbacks, invoicing with GST, reconciliation against partner statements, dispute workflow.

---

## 18. E13: Affiliate, influencer and B2B2C

Existing portal [R]. Add: **sub-IDs and campaign parameters**, deep links and QR, creative library with approval, UTM and server-to-server **postbacks**, fraud scoring and traffic quality, tiered commissions and bonuses, performance reports with time series, payout tax forms (TDS), **leaderboards**, **link health**; influencer content approval and disclosure checks [R base].
**B2B2C / white-label:** embeddable widgets, hosted journeys under partner brand, REST SDK, SSO, per-partner theming, revenue share.

---

## 19. E14: Mobile apps

- **PWA** first (installable, push, offline shell, fast); then React Native (or Flutter) apps sharing the API; biometric unlock, deep links, in-app review prompts, app-only features (score monitoring, EMI reminders).
- Security: certificate pinning, root detection, screenshot blocking on sensitive screens, no logs of PII.
- Store compliance: Play Store financial services declaration, RBI DLA directory registration for lending apps where applicable [X].

---

## 20. E15: Admin, operations, CRM and quality

Existing admin [R]. Add:
- **Product ops:** rate-card studio with diff and approvals, rules editor, bulk feed monitoring, stale-data dashboard, SEO page builder.
- **CRM and telephony:** click-to-call, auto-dialer, call recording with consent, dispositions, WhatsApp shared inbox, templates, assignment rules by skill/language/vertical, SLA dashboards, supervisor whisper/barge, QA scoring and call audit with sampling, CSAT.
- **Compliance console:** consent search by customer, KFS/disclosure versions, complaint register, regulator reports, retention and legal hold, DPDP requests queue with timers.
- **Finance:** receivables from partners, payout accruals, TDS/GST, reconciliation, revenue recognition exports.
- **Access governance:** quarterly access review, break-glass access with approval, JIT admin elevation.

---

## 21. E16: Analytics, personalisation, experimentation

- **Event taxonomy** (privacy-safe) across web/app; server-side tracking; consent-aware.
- **Warehouse** (e.g. columnar store) fed from Postgres via CDC; BI dashboards: funnel by source/category/lender, cohort retention, partner quality, CAC/LTV, SEO, support.
- **Experimentation:** A/B and feature flags [R flags exist], guardrail metrics; holdouts; sample-ratio checks.
- **Personalisation:** next-best-product, content ranking, notification timing; models are explainable and respect consent and fairness (no sensitive-attribute discrimination).
- **Attribution:** multi-touch for marketing; first/last-touch for affiliates [R].

---

## 22. E17: Trust, fraud and abuse

- Bot defence (WAF rules, rate limits [R], device fingerprint with consent, CAPTCHA on abuse only).
- **Lead fraud:** duplicate detection across phone/PAN/device, fake-lead scoring, velocity checks, self-referral [R], affiliate traffic quality, click flooding.
- **Identity fraud:** PAN-name match, liveness, mule-account signals.
- **Anti-phishing:** warnings "we never ask for upfront fees" [V pattern], domain protection, verified sender IDs, brand monitoring.
- **Data abuse:** insider access monitoring, PII reveal caps [R], anomaly alerts.
- **Content abuse:** review spam, comment moderation.
- Incident response runbooks, CERT-In reporting readiness.

---

## 23. E18: Platform, performance, scale, security, DR

### 23.1 Targets
- Availability 99.9% (public), 99.5% (admin). RPO ≤ 15 min, RTO ≤ 1 h.
- Scale target stated by you: very high concurrency; plan to **load-test to 100k concurrent sessions on public read journeys** with CDN; write paths sized by lead volume (e.g. 200-500 leads/s peak). Not yet proven [R capacity report].
- Web: LCP < 2.5 s p75 mobile, CLS < 0.1, INP < 200 ms; Lighthouse mobile ≥ 90 (today 66-75 [R]).

### 23.2 Architecture evolution
1. **Edge/CDN** for public pages and APIs with cache keys by query; stale-while-revalidate; image optimisation.
2. **SSR** for public site; keep API stateless.
3. **Data tier:** managed Postgres with pooler and read replicas; partition large tables (events, clicks, notifications); archive cold data.
4. **Search:** OpenSearch/Meilisearch for product, lender, content search and autosuggest.
5. **Queue/stream:** move from DB-jobs to a broker (e.g. SQS/Kafka/RabbitMQ) when volume demands; outbox pattern.
6. **Cache:** Redis for sessions throttling, hot catalogue, quote cache.
7. **Observability:** OpenTelemetry traces, metrics, structured logs, SLOs with burn alerts, synthetic monitoring.
8. **Multi-AZ**, blue/green deploys, DB failover drills, chaos tests.
9. **Config/secrets** manager, KMS-managed keys with rotation [R rotation exists].
10. **Tenancy-ready** for white-label.

### 23.3 Security programme
Threat model per epic, SAST/DAST/dependency scanning in CI [R base], annual VAPT, bug bounty (later), secrets scanning, WAF, DDoS protection, immutable audit [R], SOC 2 / ISO 27001 roadmap, DPA templates with partners, data-processing register, DPO/grievance function.

---

## 24. Decisions and information needed from you

1. **Business model and licence:** LSP/lead-gen only? Insurance web aggregator, corporate agent, or referral-only? This changes what we may show, say and collect.
2. **Partner list:** which lenders/insurers are signed or targeted first; their integration capabilities (API/redirect/lead push).
3. **Bureau and KYC vendors:** CIBIL/Experian/Equifax/CRIF; DigiLocker/KUA, video KYC, AA (FIU or TSP), e-sign, e-NACH vendors.
4. **Priority verticals** for launch (suggested: personal loan, home loan, business loan, health, term, car/2W insurance).
5. **Languages** and regions for phase 1.
6. **Apps:** PWA first acceptable?
7. **Budget and team size** (affects phasing).
8. **Brand and legal:** company entity, registered address, grievance officer, DPO.
9. **Open policy items from last phase:** MFA-reset rule, anonymous-lead-to-customer linking, cache lag [R].
10. Provide **screen recordings or HTML saves of Paisabazaar and Policybazaar flows** you want mirrored, so requirements move from [K] to [V].

---

## 25. Phased roadmap (indicative; depends on team and partners)

| Phase | Theme | Main outcomes | Approx. duration |
|---|---|---|---|
| **P0** | Foundations and compliance | Licence/model decision, partner shortlist, vendor selection, legal review of consent/KFS/disclosures, design system v2, analytics taxonomy, SSR decision | 4-6 weeks |
| **P1** | Catalogue depth and SEO | Typed loan and insurance data model (E1, E3 static), rate-card studio and feeds, APR/KFS display, lender pages, rate tables, SSR public site, content engine, calculators expansion, application tracker v1 | 10-12 weeks |
| **P2** | Eligibility, offers, scores, comms | Rules engine and offer ranking (E4), eligibility journeys per category (E2), credit score (E5), WhatsApp/preferences (E8), first 3-5 lender integrations, health+term quotes live, partner portal v1 | 12-16 weeks |
| **P3** | Full application and servicing | KYC/e-sign/e-mandate/AA (E6), motor and travel quotes, policy wallet and renewals, reviews, callback and CRM/telephony (E15), PWA | 12-16 weeks |
| **P4** | Scale, growth and apps | Native apps, B2B2C/white-label, personalisation and experimentation, programmatic SEO at scale, infrastructure for target concurrency, SOC 2 prep, additional verticals | 16+ weeks |

Dependencies: P2 depends on signed partners and bureau access; P3 on KYC/AA vendor contracts; scale work runs continuously.

Indicative team (full build): product (2), design (2), frontend (4), backend (5), data/ML (2), mobile (2), QA/automation (2), DevOps/SRE (2), content/SEO (3), partner ops (3), compliance/legal (1-2). Costs not estimated here; vendor fees (bureau, KYC, SMS/WhatsApp, AA) are significant.

---

## 26. Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Wrong licence model | Cannot operate lawfully | Counsel before P1 build of regulated flows |
| No live partner data | Rates/premiums stale or false | Feeds/APIs, "verified on" dates, hide stale [R], no placeholders |
| Bureau/KYC vendor delays | P2/P3 slips | Parallel vendor onboarding in P0 |
| Dark-pattern or mis-selling findings | Regulatory action | Compliance review of every journey, audit log, session recordings sampling |
| Data breach | Severe | Minimisation, encryption [R], VAPT, DPDP readiness, IR plan |
| SEO dependency on SPA | Poor organic growth | SSR migration in P1 |
| Scale claims unproven | Outages | Staging load tests, CDN, capacity plan [R] |
| Partner API instability | Journey failures | Circuit breakers, fallbacks, async hand-off, monitoring |
| IP/brand copying | Legal | Original design/copy; parity of function only |
| Scope creep | Delays | Epics gated by decisions in section 24 |

---

## 27. Non-functional requirements (summary)

Accessibility WCAG 2.1 AA [R base 11 pages clean]; i18n; privacy by design; observability SLOs; idempotent APIs; backwards-compatible API versions; documented contracts (OpenAPI [R]); automated tests per epic (unit, API e2e on real DB, browser e2e, a11y, security regression) [R]; feature flags for dark launches; zero-downtime migrations.

---

## 28. Out of scope for v1.0 of this PRD

Lending/servicing/collections; mutual funds, stocks, crypto; NRI-specific lending beyond basic; offline/branch operations; B2B SaaS for lenders beyond partner portal.

---

## 29. Appendices

### A. Canonical field dictionary (starter)
Provide as separate schema docs per vertical when you approve this PRD: `loan_product`, `loan_fee`, `loan_rate_slab`, `loan_eligibility_rule`, `insurance_plan`, `insurance_feature`, `insurance_quote_request`, `insurance_quote_response`, `credit_report`, `consent_artefact`, `kyc_record`, `document`, `application`, `partner_offer`.

### B. Event taxonomy (starter)
`visit`, `search`, `category_view`, `product_view`, `compare_add`, `calculator_use`, `eligibility_start`, `otp_sent`, `otp_verified`, `consent_given`, `eligibility_complete`, `offer_view`, `offer_select`, `application_start`, `kyc_complete`, `doc_upload`, `application_submit`, `partner_status`, `disbursal`, `policy_issued`, `renewal_due`, `support_contact`, `complaint`.

### C. Glossary
LSP, KFS, APR, FOIR, LTV, IDV, NCB, CSR, ICR, AA, FIU, TSP, KUA, DLT, NDNC, CIC, VAPT, DPDP, UIN, PED, TAT, SLA.

### D. Source list
Verified pages: bankbazaar.com (personal loan, credit score), cred.club, wishfin.com, creditmantri.com, myloancare.in, irdai.gov.in (web aggregator FAQ and licence requirements), rbi.org.in (home). Not fetched: paisabazaar.com (403), policybazaar.com (timeout), meity.gov.in (403), RBI directions text, IRDAI regulation text.

---

## 30. How we proceed

1. You review this PRD and answer section 24.
2. You tell me **which epics/phases to implement first** (my suggestion: P0 decisions + P1, starting with E1 typed data model, rate-card studio, APR/KFS display and the SSR public site).
3. For each chosen epic I write a technical design, break it into tasks, implement with tests (same method as the previous phases: contract-first, real DB tests, browser E2E), and report honestly what is verified.
