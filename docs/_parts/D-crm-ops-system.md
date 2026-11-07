# D - CRM / Ops / System admin API contracts (verified from source)

Base: `/api/v1` (global prefix `api` + URI version `1`). All routes below need `Authorization: Bearer <accessToken>` (staff, `type=STAFF`). Anything under `/admin/*` is hard-blocked for non-STAFF (403).

## 0. Global conventions

- Success envelope: `{ "data": ... }`; paged lists add `"meta": {"page","pageSize","total"}` (offset paging). Audit logs use cursor `meta:{nextCursor}`. A few routes return NON-enveloped bodies (flagged "RAW" below).
- Error body (RFC7807-ish, `AllExceptionsFilter`): `{ type:"about:blank", title:<message>, status:<int>, code:<HttpStatus name e.g. "FORBIDDEN","CONFLICT","BAD_REQUEST","UNPROCESSABLE_ENTITY","TOO_MANY_REQUESTS">, correlationId, detail? }`. `detail` = message string, or string[] (class-validator errors), or object `{message, ...extra}` for structured errors (e.g. `{message:"Lead cannot be sent to this partner", reasons:[...]}`, `{message, currentVersion}`). 5xx never has detail. Step-up failure: 403 with `detail:{message:"Step-up authentication required", code:"STEP_UP_REQUIRED"}` (note `code` inside detail; top-level `code` is "FORBIDDEN").
- Validation: `ValidationPipe({whitelist, forbidNonWhitelisted, transform})` -> unknown body/query props = 400. Query booleans are `"true"`/`"false"` strings. UUID path params use ParseUUIDPipe (400 on bad uuid).
- Money: BigInt minor units (INR paise) serialised as **decimal STRING** in JSON (e.g. `"requestedAmountMinor":"500000"`). Settings-type numbers/counts are normal numbers. Rates are floats 0..1 or `null` (never 0 when denominator is 0). Dates ISO-8601 UTC strings.
- Auth/step-up: JWT access token (default 600s TTL), refresh via httpOnly cookie `refresh_token` (path `/api/v1/auth`). Step-up = `POST /auth/step-up {code:"123456"}` -> RAW `{accessToken, expiresIn}` (new token with fresh `mfa` claim); valid `STEP_UP_WINDOW_SECONDS` (default 300s, 30-900). Routes marked **STEPUP** return 403 STEP_UP_REQUIRED if older.
- Permission gate = ALL listed perms required (AND). Routes with `perm: -` have NO coarse permission (only authenticated STAFF) but enforce row scope in service (see leads).
- Default rate limit `THROTTLE_DEFAULT_PER_MINUTE` per client; some routes have explicit limits (noted). 429 on breach.
- Staff login (for reference, other part): `POST /auth/login {email,password}` -> RAW `{mfaToken, mfa:"ENROLL"|"VERIFY"}`; `POST /auth/mfa/enroll {mfaToken}` -> RAW `{secret, otpauthUrl}`; `POST /auth/mfa/verify {mfaToken, code}` -> RAW `{accessToken, expiresIn}` + cookie. **No user/permissions in any auth response and not in JWT claims (claims: sub,typ,sid,mfa,use).**

## 1. How the UI learns the staff user's permissions  -> GAP (G1)
There is NO `/auth/me`, `/admin/me`, or permissions in login/verify/refresh/JWT. Nothing returns "my permissions". Workarounds today: (a) decode JWT for `sub` only; (b) probe: `GET /admin/roles` + `GET /admin/users` need `roles:view`/`users:view` themselves; (c) the dashboard summary `GET /admin/dashboard/summary` includes sections conditionally on perms (see section 11) - leaky proxy only. **Backend change needed:** `GET /admin/me -> {data:{id,email,fullName,roles:[keys],permissions:[strings],mfaAt}}`.

## 2. Permission catalogue (src/modules/access-control/permissions.ts, 93 keys) - exact strings
users:view, users:create, users:edit, users:disable, users:reset_mfa, retention:view, retention:run, roles:view, roles:manage, roles:assign, audit:view, audit:verify, consent:view, consent:manage, settings:view, settings:manage, sensitive:view, credentials:manage, data:export, approvals:view, approvals:decide, flags:view, flags:manage, dashboard:view, customers:view, privacy:view, privacy:handle, teams:manage, leads:view_all, leads:view_assigned, leads:work, leads:assign, leads:reveal_contact, leads:override_partner_status, leads:configure, publishers:view, publishers:review, publishers:approve, publishers:suspend, campaigns:view, campaigns:create, campaigns:edit, campaigns:approve, campaigns:participants, content:review, conversions:view, conversions:reverse, commissions:view, commissions:validate, commissions:manage_rules, commissions:adjust, payouts:view, payouts:review, payouts:approve, payouts:execute, payouts:verify_profile, finance:reports, cms:view, cms:edit, cms:review, cms:publish, seo:manage, media:manage, notifications:view, notifications:manage, support:view, support:reply, support:assign, imports:manage, imports:commit, exports:view_all, reports:view, integrations:view, system:view, applications:view, applications:manage, applications:documents, partners:view, partners:create, partners:edit, partners:approve, partners:suspend, integrations:activate, integrations:activate_live, categories:manage, products:view, products:create, products:edit, products:publish, products:archive.
(`users:edit`, `credentials:manage`, `retention:run` etc. exist but `users:edit` has no route.) `GET /admin/permissions` returns the same list from DB.

## 3. Seeded system roles (SYSTEM_ROLES; `pnpm seed-rbac` = scripts/seed-rbac.ts -> `seedSystemRoles()`; idempotent, system roles are overwritten each run, immutable via API)
- super_admin: ALL permissions (`*`)
- security_admin: users:reset_mfa, retention:view, users:view, users:disable, roles:view, audit:view, audit:verify, dashboard:view, approvals:view
- partner_manager: partners:view/create/edit, products:view, dashboard:view
- partner_approver: partners:view/approve/suspend, integrations:activate, products:view
- product_manager: products:view/create/edit/archive, categories:manage, partners:view, dashboard:view
- product_publisher: products:view/publish, partners:view
- sales_manager: data:export, leads:view_all/work/assign/reveal_contact, teams:manage, applications:view/manage, dashboard:view, customers:view, products:view
- sales_agent: leads:view_assigned/work/reveal_contact, applications:view, products:view
- lead_manager: leads:view_all/work/assign/configure, teams:manage, applications:view, dashboard:view
- support_agent: customers:view, leads:view_all, applications:view, privacy:view, support:view/reply
- affiliate_manager: publishers:view/review/suspend, campaigns:view/participants, conversions:view, dashboard:view
- influencer_manager: same as affiliate_manager + content:review
- marketing_manager: campaigns:view/create/edit/participants, content:review, conversions:view, products:view, dashboard:view
- publisher_approver: publishers:view/approve, campaigns:view/approve, conversions:view
- finance_manager: commissions:view/validate/manage_rules/adjust, payouts:view/review/verify_profile, finance:reports, conversions:view, approvals:view, dashboard:view
- finance_approver: commissions:view/manage_rules/adjust, payouts:view/approve, finance:reports, approvals:view/decide
- payout_executor: payouts:view/execute, commissions:view
- content_editor: cms:view/edit, media:manage
- content_manager: cms:view/review/publish, media:manage, seo:manage
- seo_manager: cms:view, seo:manage
- support_manager: support:view/reply/assign, customers:view, dashboard:view, notifications:view
- data_steward: imports:manage/commit, products:view, partners:view
- analyst: reports:view, dashboard:view, conversions:view, campaigns:view, products:view
- ops_engineer: system:view, integrations:view, dashboard:view, notifications:view, reports:view
- compliance_officer: audit:view, consent:view/manage, users:view, roles:view, dashboard:view, approvals:view, privacy:view/handle
- read_only_auditor: audit:view/verify, users:view, roles:view, consent:view, settings:view, flags:view, approvals:view, dashboard:view
Notes: NO seeded role holds `settings:manage`/`flags:manage`/`roles:manage`/`roles:assign`/`users:create`/`users:edit`/`sensitive:view`/`leads:override_partner_status`/`exports:view_all`/`retention:run` except super_admin. `sales_manager` has `data:export` but no `leads:view_all`... it does have leads:view_all (yes). `data:export` for LEADS also needs `leads:view_all`.
Nav gating suggestion: Leads=`leads:view_all`|`leads:view_assigned`; Applications=`applications:view`; Customers=`customers:view`; Tickets=`support:view`; Teams/Routing=`teams:manage`; Workflow=`leads:configure`; Privacy=`privacy:view`; Notifications=`notifications:view`; Dashboard=`dashboard:view`; Reports=`reports:view`; System=`system:view`; Integrations/Webhooks=`integrations:view`; Settings=`settings:view`; Flags=`flags:view`; Roles=`roles:view`; Users=`users:view`; Audit=`audit:view`; Exports=`data:export`.

## 4. Enums & domain rules

### LeadStatus (22)
NEW, CONSENT_PENDING, CONSENT_VERIFIED, QUALIFIED, INVALID, DUPLICATE, ASSIGNED, CONTACT_ATTEMPTED, CONTACTED, FOLLOW_UP_REQUIRED, INTERESTED, PARTNER_SUBMITTED, PARTNER_ACCEPTED, APPLICATION_STARTED, APPLICATION_COMPLETED, APPROVED_BY_PARTNER, REJECTED_BY_PARTNER, DISBURSED, POLICY_ISSUED, CONVERTED, LOST, CLOSED. Initial status on public create: `CONSENT_VERIFIED` (or `DUPLICATE` if same phone+category open within window).
Vertical enum: LOAN | INSURANCE | OTHER. Provenance: CUSTOMER | STAFF | PARTNER | SYSTEM | ADMIN_EVIDENCE.

### Default legal transitions (workflow.ts; DB table `lead_workflow_transitions` per vertical is authoritative and editable; seeded on boot/first use). `GET /admin/lead-workflow/:vertical` returns the live table.
```
NEW -> CONSENT_PENDING, CONSENT_VERIFIED, INVALID
CONSENT_PENDING -> CONSENT_VERIFIED, INVALID, CLOSED
CONSENT_VERIFIED -> QUALIFIED, ASSIGNED, INVALID, DUPLICATE, CLOSED
QUALIFIED -> ASSIGNED, INVALID, DUPLICATE, LOST
ASSIGNED -> QUALIFIED, CONTACT_ATTEMPTED, CONTACTED, INVALID, DUPLICATE, LOST
CONTACT_ATTEMPTED -> CONTACTED, FOLLOW_UP_REQUIRED, INVALID, LOST
CONTACTED -> FOLLOW_UP_REQUIRED, INTERESTED, INVALID, LOST
FOLLOW_UP_REQUIRED -> CONTACT_ATTEMPTED, CONTACTED, INTERESTED, LOST
INTERESTED -> PARTNER_SUBMITTED, FOLLOW_UP_REQUIRED, LOST
PARTNER_SUBMITTED -> PARTNER_ACCEPTED, REJECTED_BY_PARTNER, LOST
PARTNER_ACCEPTED -> APPLICATION_STARTED, REJECTED_BY_PARTNER, LOST
APPLICATION_STARTED -> APPLICATION_COMPLETED, REJECTED_BY_PARTNER, LOST
APPLICATION_COMPLETED -> APPROVED_BY_PARTNER, REJECTED_BY_PARTNER, LOST
APPROVED_BY_PARTNER -> LOAN: DISBURSED, LOST | INSURANCE: POLICY_ISSUED, LOST | OTHER: DISBURSED, POLICY_ISSUED, LOST
REJECTED_BY_PARTNER -> LOST, CLOSED
DISBURSED -> CONVERTED, CLOSED ; POLICY_ISSUED -> CONVERTED, CLOSED
CONVERTED -> CLOSED ; LOST -> FOLLOW_UP_REQUIRED, CLOSED ; INVALID -> CLOSED ; DUPLICATE -> CLOSED ; CLOSED -> (terminal)
```
Extra staff-side rules (in `staffTransition`, independent of table; UI should enforce too):
- Same-status -> 409 "Lead is already in that status". Not in table -> 409 `Transition X -> Y is not allowed for <VERTICAL> leads`.
- `reason` (3-300 chars) REQUIRED for LOST, INVALID, DUPLICATE, REJECTED_BY_PARTNER (400); stored as `disqualifiedReason`.
- SYSTEM_ONLY (staff -> 403): `PARTNER_SUBMITTED` (only set by platform after submit-to-partner delivery).
- TRUSTED (need `leads:override_partner_status` AND `evidence` string >=10 chars, else 403/400; provenance ADMIN_EVIDENCE): PARTNER_ACCEPTED, APPLICATION_STARTED, APPLICATION_COMPLETED, APPROVED_BY_PARTNER, REJECTED_BY_PARTNER, DISBURSED, POLICY_ISSUED.
- Staff-settable freely (given table): CONSENT_PENDING, CONSENT_VERIFIED, QUALIFIED, ASSIGNED, CONTACT_ATTEMPTED, CONTACTED, FOLLOW_UP_REQUIRED, INTERESTED, INVALID, DUPLICATE, LOST, CONVERTED, CLOSED.
- First move to CONTACT_ATTEMPTED/CONTACTED sets `firstContactAt`. Optimistic lock: concurrent change -> 409 "Lead changed concurrently; reload and retry".
- OPEN statuses (count toward agent capacity): QUALIFIED, ASSIGNED, CONTACT_ATTEMPTED, CONTACTED, FOLLOW_UP_REQUIRED, INTERESTED. PRE_ASSIGNMENT (unassigned bucket): NEW, CONSENT_VERIFIED, QUALIFIED.
- Partner (webhook) events use monotonic rank to ignore stale events (PARTNER_SUBMITTED 1 ... CONVERTED 7).

### SLA fields (lead)
`slaDueAt` = createdAt + setting `leads.first_contact_sla_minutes` (default 30) (null for DUPLICATE); `slaBreachedAt` set by scanner job `lead.sla_scan` when slaDueAt < now, still uncontacted, not yet marked; `firstContactAt` set on first CONTACT_ATTEMPTED/CONTACTED status or first `contacts` log. UI: breached = `slaBreachedAt != null`; at-risk = `slaDueAt` soon && `firstContactAt==null`. `nextFollowUpAt` = earliest open follow-up dueAt. Ticket SLA: `slaDueAt` = createdAt + 24h (hard-coded); breached filter = slaDueAt<now && firstResponseAt==null && status in OPEN,IN_PROGRESS.

### Assignment / team model
- Team{id,name(unique),active,members[],rules[]}; TeamMember{teamId,userId,active,maxOpenLeads(default 50),lastAssignedAt}; RoutingRule{id,name,priority(asc=first),active,conditions JSON,teamId}.
- RuleConditions (all optional, AND): `{categoryKey, vertical, city (case-insens), source, minAmountMinor, maxAmountMinor}` (amounts are JSON numbers here, compared to lead amount; lead w/o amount fails min/max).
- Auto-assign (job `lead.assign` on create): first active rule (priority asc) whose team is active matches -> eligible members = active, STAFF/ACTIVE, hold `leads:work`, open load < (member.maxOpenLeads ?? setting `leads.max_open_per_agent`); pick least load then least recently assigned; sets lead.assignedUserId/teamId/assignedAt, status->ASSIGNED if pre-assignment; writes LeadAssignment{method:RULE|ROUND_ROBIN}. Failure reasons are not exposed in API (lead just stays unassigned: list with `unassigned=true`).
- Manual assign: target must be active STAFF with `leads:work`; closed leads (CLOSED/INVALID/DUPLICATE) -> 409; same user -> 409. Moves pre-assignment leads to ASSIGNED. LeadAssignment.method MANUAL|BULK.
- Row scope: `leads:view_all` -> all; else `leads:view_assigned` -> only `assignedUserId==me`; else 403. Not-yours == 404 (no existence leak). Applications: scoped via `lead.assignedUserId` unless `leads:view_all`.

### PII masking
- Lead `phone` in list/detail = `"******" + last4` (mask(last4)). **Email is never returned** in list/detail (not even masked). Name & city are plaintext.
- `POST /admin/leads/:id/reveal-contact` returns decrypted `{phone,email|null}`; perm `leads:reveal_contact`; audited (`pii.contact_revealed` + LeadEvent CONTACT_REVEALED); cap **300 reveals/user/24h** (429 "Daily contact reveal limit reached"); 404 if lead erased (`phoneEncrypted=='deleted'`). No step-up. UI should show masked until user clicks Reveal; do not cache.
- Customers admin list: `phone` masked `******last4`; email not exposed. Notification logs: `toMasked`. Export LEADS includes PII columns only if requester has `sensitive:view` (else masked).
- Privacy export (`GET /admin/privacy-requests/:id/export`) returns DECRYPTED phone/email; needs `privacy:handle`+`sensitive:view`+STEPUP.

### ApplicationStatus (11)
STARTED, DOCUMENTS_PENDING, SUBMITTED, UNDER_REVIEW, APPROVED, REJECTED, DISBURSED, POLICY_ISSUED, CANCELLED, EXPIRED, COMPLETED.
Staff/system transition table (ALLOWED; PARTNER-provenance bypasses table):
```
STARTED -> DOCUMENTS_PENDING, SUBMITTED, CANCELLED, EXPIRED, REJECTED, APPROVED
DOCUMENTS_PENDING -> STARTED, SUBMITTED, CANCELLED, EXPIRED
SUBMITTED -> UNDER_REVIEW, APPROVED, REJECTED, CANCELLED, DOCUMENTS_PENDING
UNDER_REVIEW -> APPROVED, REJECTED, DOCUMENTS_PENDING, CANCELLED
APPROVED -> DISBURSED, POLICY_ISSUED, CANCELLED, COMPLETED
DISBURSED -> COMPLETED ; POLICY_ISSUED -> COMPLETED
REJECTED, CANCELLED, EXPIRED, COMPLETED -> terminal
```
TRUSTED statuses (staff w/o evidence -> 403 "must come from the provider"): SUBMITTED, UNDER_REVIEW, APPROVED, REJECTED, DISBURSED, POLICY_ISSUED, COMPLETED. So plain staff may only set: DOCUMENTS_PENDING, STARTED, CANCELLED, EXPIRED. Override = send `evidence` (>=10 chars) AND hold `leads:override_partner_status` (else 403 "Missing override permission"); still must follow ALLOWED table (409 `Cannot move A -> B`). REJECTED requires `rejectionReason` (400). Same status -> 409.
Timeline = `events[]` ordered by id asc: `{id(string bigint), applicationId, fromStatus|null, toStatus, provenance, actorId|null, evidence|null, createdAt}`. Application is created from a lead (1:1 via `leadId`) when partner confirms; `reference` like `APP-2026-ABCDEF1234`; `publicId` `app_xxxxxxxxxxxx`. Customer can cancel own (`/me/applications/:publicId/cancel`).
Document status: REQUESTED | PENDING_SCAN | UPLOADED | VERIFIED | REJECTED | INFECTED. Review only when `UPLOADED` (409 otherwise); reject needs `note` (400). Download only for UPLOADED|VERIFIED (409 else). Info request status: OPEN | FULFILLED | CANCELLED (customer fulfils). Application `verificationStatus` string default "PENDING".

### Support ticket
Status: OPEN | IN_PROGRESS | PENDING_REQUESTER | RESOLVED | CLOSED. Category: GENERAL|APPLICATION|PAYOUT|ACCOUNT|TECHNICAL|PRIVACY. priority int (default 3; lower=more urgent; no API to change). requesterType: CUSTOMER|AFFILIATE|INFLUENCER. Message authorType: REQUESTER|AGENT|SYSTEM; `internal` notes hidden from requester. Behaviour: agent public reply sets status PENDING_REQUESTER (or RESOLVED if `resolve:true`), sets firstResponseAt once, auto-assigns to replier if unassigned, notifies requester (ref only). Requester reply on PENDING_REQUESTER/RESOLVED reopens -> IN_PROGRESS (if assigned) else OPEN. Staff `status` endpoint allows any->any (no state machine); CLOSED sets closedAt, others clear it. Reply to CLOSED -> 409. Assign: assignee must hold `support:reply`; closed ticket -> 404 (sic); sets IN_PROGRESS.

## 5. Leads (admin) - controller `LeadsAdminController`, path prefix `/admin`

### Lead list item shape (`view()`), used by list and detail base
```json
{ "id":"uuid","publicId":"lead_xxxxxxxxxxxx","status":"LeadStatus","vertical":"LOAN|INSURANCE|OTHER",
  "category":"category_key","product":{"slug":"..","name":".."}|null,"source":"WEB|AFFILIATE|INFLUENCER|CAMPAIGN|API|ADMIN",
  "name":"string","phone":"******1234","city":"string|null","requestedAmountMinor":"500000"|null,
  "priority":3,"teamId":"uuid|null","assignedUserId":"uuid|null","assignedAt":"iso|null",
  "nextFollowUpAt":"iso|null","slaDueAt":"iso|null","slaBreachedAt":"iso|null","firstContactAt":"iso|null",
  "disqualifiedReason":"string|null","duplicateOfId":"uuid|null","publisherId":"uuid|null","campaignId":"uuid|null",
  "createdAt":"iso","updatedAt":"iso" }
```
(`outcomeAmountMinor`, `email`, `customerId`, `clickId`, `promoCode`, `landingPage` NOT exposed. Assignee shown only as uuid - no name; resolve via staff list.)

**GET /admin/leads** | perm: - (row scope; 403 if neither leads:view_all nor leads:view_assigned) | query: `status` (comma list of LeadStatus, e.g. `status=NEW,ASSIGNED`), `vertical` (enum), `category` (key, max60), `source` (max30), `publisherId` (uuid), `assignedUserId` (uuid), `unassigned` (bool; = assignedUserId null AND status in NEW,CONSENT_VERIFIED,QUALIFIED), `slaBreached` (bool; slaBreachedAt not null), `from`,`to` (ISO date; createdAt >=from, <to), `q` (max100: `lead_...` -> exact publicId; phone-like `^[+0-9][0-9 ()-]{7,}` -> exact phone via blind hash (normalised); else name contains, case-insens), `sort` (`newest`(default)|`oldest`|`followup`(nextFollowUpAt asc nulls last)|`priority`(asc)), `page`>=1 (1), `pageSize` 1-100 (25) | resp `{data:[LeadItem], meta:{page,pageSize,total}}` | errors 400 validation, 403 | notes: no counts-by-status endpoint; use dashboard.

**GET /admin/leads/:id** (uuid, not publicId) | perm: - (row scope) | resp `{data: LeadItem & { events:[{id:"string",leadId,type:"STATUS_CHANGE|CONTACT_REVEALED|...",fromStatus|null,toStatus|null,actorId|null,provenance,evidence|null,metadata|null,createdAt}] (asc), notes:[{id,leadId,authorId,body,createdAt}] (desc), followups:[{id,leadId,assignedTo,dueAt,note|null,completedAt|null,remindedAt|null,createdAt}] (dueAt asc), contacts:[{id,leadId,actorId,channel,outcome,note|null,createdAt}] (desc), assignments:[{id,leadId,fromUserId|null,toUserId,teamId|null,method:"ROUND_ROBIN|RULE|MANUAL|BULK",actorId|null,reason|null,createdAt}] (desc), submissions:[{id,partnerId,status:"PENDING|SENT|ACCEPTED|REJECTED|FAILED|DEAD",attempts,sentAt|null,partnerRef|null,lastError|null}], application:{publicId,reference,status}|null }}` | 404 (missing or not yours).

**POST /admin/leads/:id/status** | perm `leads:work` | body `{to: LeadStatus (req), reason?: string 3-300, evidence?: string <=500}` | 200 `{data:{from,to}}` | 400 reason/evidence missing, 403 system-only/trusted-without-perm, 404, 409 illegal transition/same status/concurrent | see sec 4 rules.

**POST /admin/leads/:id/notes** | `leads:work` | body `{body: string 1-2000}` | 201 `{data:{id,leadId,authorId,body,createdAt}}` | 404.

**POST /admin/leads/:id/contacts** (contact log) | `leads:work` | body `{channel: CALL|SMS|WHATSAPP|EMAIL (req), outcome: CONNECTED|NO_ANSWER|WRONG_NUMBER|CALL_BACK|NOT_INTERESTED (req), note?: string<=1000}` | 201 `{data:{id,leadId,actorId,channel,outcome,note,createdAt}}`; first contact sets lead.firstContactAt. Does NOT change status (call status separately).

**POST /admin/leads/:id/followups** | `leads:work` | body `{dueAt: ISO date (req, not >60s in past -> 400), note?: <=500, assignedTo?: uuid (default me)}` | 201 `{data:{id,leadId,assignedTo,dueAt,note,completedAt:null,remindedAt:null,createdAt}}`; refreshes lead.nextFollowUpAt.

**POST /admin/followups/:id/complete** | `leads:work` | no body | 200 `{data:{ok:true}}` | 404 (also if lead not in scope).

**GET /admin/followups/mine** | `leads:work` | query `due` ("true" -> only dueAt<=now) | `{data:[{id,leadId,assignedTo,dueAt,note,completedAt:null,remindedAt,createdAt,lead:{publicId,name,status}}]}` max 200, dueAt asc, open only (no pagination). (The "admin followups" scope = these two routes; no team-wide followup list - GAP.)

**POST /admin/leads/:id/assign** | `leads:assign` | body `{userId: uuid (req), reason?: <=300}` | 200 `{data:{ok:true}}` | 400 target not active staff / cannot work leads, 404, 409 closed/already assigned/concurrent. NOTE: does not check actor row-scope (assign perm holders typically have view_all).

**POST /admin/leads/bulk** | `leads:work` (+`leads:assign` & `userId` for action=assign) | body `{action:"assign"|"status" (req), leadIds: uuid[] 1-200 (req), userId?: uuid, to?: LeadStatus, reason?: <=300}` | 200 `{data:[{leadId,ok:boolean,error?:string}]}` always 200; per-item errors (message text). Bulk status has no `evidence` -> trusted statuses always fail per-item. Top-level 403 if assign without leads:assign/userId; 400 if status without `to`.

**GET /admin/leads/:id/partner-options** | `leads:work` | resp `{data:[{partnerId,partnerName,eligible:boolean,reasons:string[]}]}`; `[]` if lead has no product. Reasons strings: "platform switch for this vertical is off", "partner is not approved", "no active contract", "lead submission integration is not enabled", "customer has not consented to share data with partners", "lead location not covered", "already submitted to this partner", "partner daily capacity reached".

**POST /admin/leads/:id/submit-to-partner** | `leads:work` + **STEPUP** | body `{partnerId: uuid (req)}` | 201 `{data:{submissionId,status:"PENDING",sharedFields:["name","phone","city","requestedAmount","product"...]}}` (async delivery; lead becomes PARTNER_SUBMITTED by system after delivery) | 409 `detail:{message:"Lead cannot be sent to this partner",reasons:[..]}` / "Only INTERESTED leads can be submitted to a partner" / "Already submitted to this partner" / "Partner is not an approved recipient for this product".

**POST /admin/leads/:id/reveal-contact** | `leads:reveal_contact` | no body | 200 `{data:{phone:"+91...",email:"x@y"|null}}` | 404, 429 (300/day). See PII rules.

### Teams & routing
**GET /admin/teams** | `teams:manage` | `{data:[{id,name,active,createdAt,members:[{teamId,userId,active,maxOpenLeads,lastAssignedAt|null}],rules:[RoutingRule]}]}` (name asc; member has only userId, no name).
**POST /admin/teams** | `teams:manage` | `{name: string 2-80}` | 201 `{data:{id,name,active:true,createdAt}}` | 409 "Team name already exists". (No rename/deactivate/delete team endpoint - GAP.)
**PUT /admin/teams/:id/members/:userId** | `teams:manage` | `{active: boolean (req), maxOpenLeads?: int 1-1000}` | 200 `{data:{teamId,userId,active,maxOpenLeads,lastAssignedAt}}` | 400 not staff, 404 team. (No remove-member besides active=false; `maxOpenLeads` is ignored on update if falsy/omitted - cannot clear.)
**GET /admin/routing-rules** | `teams:manage` | `{data:[{id,name,priority,active,conditions:{...},teamId,createdAt}]}` priority asc.
**POST /admin/routing-rules** (upsert; include `id` to update) | `teams:manage` | `{id?: uuid, name: 2-100 (req), priority: int 1-10000 (req), active: bool (req), conditions: object (req; validated only as object - unknown keys NOT rejected), teamId: uuid (req)}` | 201 (create) / 201 (update too, POST default) `{data:RoutingRule}` | 400 unknown team. No delete endpoint (set active=false) - GAP.

### Lead workflow
**GET /admin/lead-workflow/:vertical** | `leads:configure` | `:vertical` in LOAN|INSURANCE|OTHER (else 400) | `{data:[{from,to}]}` sorted | .
**PUT /admin/lead-workflow/:vertical** | `leads:configure` + **STEPUP** | `{transitions:[{from:LeadStatus,to:LeadStatus}] max 400}` full replace (empty array = no moves allowed!) | 200 `{data:{ok:true}}` | 400 from==to. Audited.

## 6. Applications (admin) - `/admin/applications` (row scope: non `leads:view_all` => only apps whose lead is assigned to me)
**GET /** | `applications:view` | query `status` (ApplicationStatus), `q` (<=60; EXACT match on `reference`, e.g. APP-2026-XXXX), `page`, `pageSize`(<=100, 25) | `{data:[{id,publicId,reference,status,createdAt,productId,partnerId,leadId}],meta}` (createdAt desc; no names/product names - GAP: need joins).
**GET /:id** (uuid) | `applications:view` | `{data:{id,publicId,reference,leadId,customerId|null,productId,partnerId,status,partnerRef|null,rejectionReason|null,verificationStatus,createdAt,updatedAt, events:[{id:"str",applicationId,fromStatus|null,toStatus,provenance,actorId|null,evidence|null,createdAt}], documents:[{id,docType,status,filename|null,mime|null,sizeBytes|null,reviewNote|null}], infoRequests:[{id,applicationId,message,status,createdBy,createdAt,fulfilledAt|null}]}}` | 404.
**POST /:id/status** | `applications:manage` | `{to: ApplicationStatus (req), evidence?: <=500, rejectionReason?: 3-300}`; sending `evidence` switches provenance to ADMIN_EVIDENCE (override path) | 200 `{data:{ok:true}}` | 400/403/404/409 per sec 4.
**POST /:id/info-requests** | `applications:manage` | `{message: 5-1000}` | 201 `{data:{id,applicationId,message,status:"OPEN",createdBy,createdAt,fulfilledAt:null}}` | 409 if app REJECTED/CANCELLED/EXPIRED/COMPLETED. Notifies customer (SMS template `application.info_requested`). No endpoint for staff to cancel info request - GAP.
**POST /:id/documents/:docId/review** | `applications:manage` | `{verdict:"VERIFIED"|"REJECTED" (req), note?: <=500 (required when REJECTED)}` | 200 `{data:{ok:true}}` | 409 not UPLOADED.
**GET /:id/documents/:docId/download-url** | `applications:documents` | `{data:{url:"<PUBLIC_BASE_URL>/api/v1/files/<token>",expiresInSeconds:300}}` (TTL env FILE_URL_TTL_SECONDS 30-3600, default 300) | 404, 409 (not UPLOADED/VERIFIED). `GET /files/:token` is public (token is the auth), forces download (`Content-Disposition: attachment`), `Cache-Control: private,no-store`. Audited.
(Staff cannot upload docs; customers use `/me/applications/:publicId/documents/:docType` multipart `file` PDF/JPEG/PNG <=5MB, `/info-requests/:requestId/fulfil`, `/cancel`.)

## 7. Customers & privacy (admin)
**GET /admin/customers** | `customers:view` | query (shared ListQuery; `status` is accepted but IGNORED here) `page`,`pageSize` | `{data:[{id:"<customer publicId>",fullName|null,phone:"******1234",city|null,createdAt,anonymized:boolean}],meta}` createdAt desc. **No GET /admin/customers/:id, no search, no email, no customer->leads/applications view (GAP).** Note `id` is publicId, not uuid, and nothing else accepts it.
**GET /admin/privacy-requests** | `privacy:view` | `status` (OPEN|IN_PROGRESS|COMPLETED|REJECTED), `page`,`pageSize` | `{data:[{id,customerId,type:"ACCESS|CORRECTION|DELETION|WITHDRAW_CONSENT",status,details|null,dueAt,handledBy|null,resolution|null,createdAt,completedAt|null,customer:{publicId}}],meta}` dueAt asc (SLA = dueAt). No requester name.
**POST /admin/privacy-requests/:id/start** | `privacy:handle` | - | 200 `{data:{ok:true}}` | 409 not OPEN.
**GET /admin/privacy-requests/:id/export** | `privacy:handle`+`sensitive:view` + **STEPUP** | ACCESS type only (400 else) | `{data:{profile:{fullName,phone,email|null,city},leads:[{publicId,status,createdAt,product:{name}|null}],applications:[{reference,status,createdAt}],consents:[{purpose,version,granted,at}]}}` (decrypted PII; audited).
**POST /admin/privacy-requests/:id/reject** | `privacy:handle` | `{resolution: 5-1000}` | 200 ok | 409 already closed.
**POST /admin/privacy-requests/:id/complete** | `privacy:handle` + **STEPUP** | `{resolution: 5-1000}` | 200 ok | 409 closed / "Legal hold: customer has applications in progress" (DELETION anonymises customer+leads, disables user, revokes sessions). Note: only terminal-ish apps allowed; live apps (STARTED, DOCUMENTS_PENDING, SUBMITTED, UNDER_REVIEW) block.

## 8. Support tickets
### Staff `/admin/tickets`
**GET /** | `support:view` | query `status`, `assignedTo` (uuid), `unassigned` (bool), `breached` (bool, SLA), `page`, `pageSize`<=100 (25) | `{data:[{id(uuid),publicId:"tkt_xxx",subject,category,priority,status,requesterType,assignedTo|null,slaDueAt|null,firstResponseAt|null,createdAt}],meta}` sorted priority asc, createdAt asc. (No requester name/search - GAP.)
**GET /:id** (uuid) | `support:view` | `{data:{id,publicId,requesterUserId,requesterType,subject,category,priority,status,assignedTo,relatedRef|null,slaDueAt,firstResponseAt,closedAt,createdAt,updatedAt,messages:[{id,ticketId,authorType,authorUserId|null,body,internal:boolean,createdAt}]}}` (asc; includes internal notes; audited view).
**POST /:id/messages** | `support:reply` | `{body: 1-5000 (req), internal?: bool(false), resolve?: bool}` | 201 `{data:{ok:true}}` | 409 closed.
**POST /:id/assign** | `support:assign` | `{userId: uuid}` | 200 ok | 400 assignee lacks support:reply, 404.
**POST /:id/status** | `support:reply` | `{status: OPEN|IN_PROGRESS|PENDING_REQUESTER|RESOLVED|CLOSED}` | 200 ok.
### Requester side (identical contract, two mounts)
Mounts: `/me/tickets` (CUSTOMER only) and `/portal/tickets` (AFFILIATE|INFLUENCER only). All ids are **publicId** (`tkt_...`).
- `POST /` body `{subject: 5-150, category?: GENERAL|APPLICATION|PAYOUT|ACCOUNT|TECHNICAL|PRIVACY, body: 5-5000, relatedRef?: /^[A-Za-z0-9_-]{3,40}$/}` -> 201 `{data:{id:"tkt_..",status:"OPEN"}}`; throttle 20/min; max 10 new/24h (429).
- `GET /` -> `{data:[{id,subject,category,status,createdAt,updatedAt}]}` (<=100, updatedAt desc, unpaged)
- `GET /:id` -> `{data:{id,subject,category,status,createdAt,messages:[{from:"SUPPORT"|"YOU",body,at}]}}` (internal notes hidden)
- `POST /:id/messages` `{body:1-5000}` -> 201 `{data:{ok:true}}`; 409 if CLOSED.

## 9. Notifications (admin) `/admin`
**GET /notification-templates** | `notifications:view` | `{data:[{id,key,channel:"EMAIL|SMS|WHATSAPP",locale:"en",category:"TRANSACTIONAL|SECURITY|MARKETING",subject|null,body,allowedVariables:string[],active,version,updatedBy|null,createdAt,updatedAt}]}` (key,channel asc; unpaged).
**PUT /notification-templates/:key/:channel** | `notifications:manage` | path key `^[a-z][a-z0-9._]{2,60}$`, channel EMAIL|SMS|WHATSAPP; body `{category (req), subject?: <=200, body: 3-5000 (req), allowedVariables: string[] <=20 each /^[a-zA-Z][a-zA-Z0-9_]*$/ (req), active: bool (req)}` | 200 `{data:Template}` (version++; locale fixed 'en'; body placeholders validated against allowedVariables -> 400) | no step-up.
**GET /notification-logs** | `notifications:view` | `status` (QUEUED|SENT|FAILED|SKIPPED|DEAD), `templateKey`, `page`, `pageSize`<=100 (25) | `{data:[{id,channel,templateKey,toMasked,status,skipReason|null,attempts,provider|null,error|null,createdAt,sentAt|null}],meta}`. No message bodies stored. No template-preview/test-send endpoint (GAP).

## 10. Settings, feature flags, roles/permissions, users, audit, exports

### Settings `/admin/settings`
**GET /** | `settings:view` | `{data:[{key,description,value,isDefault:boolean,requiresApproval:boolean,updatedAt|null,pendingApproval:{id,entityId,payload:{key,value}}|null}]}` (all allow-listed keys always present).
**PUT /:key** | `settings:manage` + **STEPUP** | body `{value: any (req)}` validated by zod per key (400 "Invalid value for key: ...", 404 "Unknown setting key") | 200 `{data:{applied:true}}` OR **202** `{data:{applied:false,approvalId}}` for requiresApproval keys (maker-checker; second staff with `approvals:decide` approves via `/admin/approvals/:id/approve|reject` (`approvals:view` list/get/cancel; approve/reject need STEPUP)). UI must branch on HTTP status 202.
Known keys (type, default, range, approval):
- platform.maintenance_mode bool false, no approval
- leads.dedupe_window_days int 30 [1,365], no
- leads.first_contact_sla_minutes int 30 [1,10080], no
- leads.max_open_per_agent int 50 [1,1000], no
- catalog.max_data_age_days int 90 [1,365], no
- retention.legal_hold bool false, APPROVAL
- retention.click_days int 395 [30,3650] APPROVAL; retention.auth_event_days 400 [90,3650]; retention.notification_log_days 180 [30,3650]; retention.webhook_event_days 180 [30,3650]; retention.job_success_days 14 [1,365]; retention.job_dead_days 90 [14,3650]; retention.lead_pii_days 730 [90,3650]; retention.import_export_days 90 [7,3650]; retention.session_days 30 [7,3650] (all APPROVAL)
- commissions.hold_days int 30 [0,365] APPROVAL
- payouts.require_separate_executor bool true APPROVAL
- payouts.min_threshold_minor int 100000 [0,100000000] (paise, JSON number) APPROVAL
- compliance.insurance_distribution_enabled bool false APPROVAL
- compliance.regulated_lending_referrals_enabled bool false APPROVAL (master switch for partner submission - gate for lead->partner)
Cache TTL for settings in-process (CONFIG_CACHE_TTL_MS) - changes may lag briefly.

### Feature flags `/admin/feature-flags`
**GET /** | `flags:view` | `{data:[{id,key,enabled,description|null,updatedBy|null,createdAt,updatedAt}]}` key asc.
**PUT /:key** | `flags:manage` + **STEPUP** | key `^[a-z][a-z0-9_.-]{2,63}$` (400) | body `{enabled: bool (req), description?: <=300}` | 200 `{data:Flag}` (upsert; creates if absent). **Known flag keys: NONE** - no code reads `FeatureFlagsService.isEnabled`, nothing seeded (seed-dev/create-admin don't create flags). The table is empty until admins create keys; flags currently have no runtime effect (GAP/FYI).

### Roles & permissions `/admin`
**GET /roles** | `roles:view` | `{data:[{id,key,name,isSystem,permissions:string[] sorted}]}` key asc. **GET /permissions** | `roles:view` | `{data:[{id,key,description}]}` key asc (use for grouping UI; group by prefix before ':').
**GET /roles/:id** | `roles:view` | `{data:{id,key,name,isSystem,createdAt...}}` raw Role row WITHOUT permissions (use list instead).
**POST /roles** | `roles:manage` + STEPUP | `{key: ^[a-z][a-z0-9_]{2,48}$, name: <=100, permissions: string[] <=200}` | 201 `{data:{id,key}}` | 404 "Unknown permission in list", 403 "Cannot grant permissions you do not hold", 409 key exists.
**PUT /roles/:id** | `roles:manage` + STEPUP | `{name, permissions[]}` full replace | 200 ok | 403 system role / escalation, 404.
**DELETE /roles/:id** | `roles:manage` + STEPUP | 200 `{data:{ok:true}}` | 403 system, 409 still assigned.
Escalation guard: cannot grant any permission you do not hold.

### Staff users `/admin/users`
**GET /** | `users:view` | `page`,`pageSize`<=100 (25) | `{data:[{id,email,fullName,status:"ACTIVE|DISABLED|...",type:"STAFF",lastLoginAt|null,createdAt,roles:["role_key",...]}],meta}` (createdAt desc). Role keys only (no ids - to map to ids call GET /admin/roles). No MFA-enrolled flag / lock state in list.
**POST /** | `users:create` + STEPUP | `{email, fullName: 1-120, password: 12-128 with upper+lower+digit, roleIds: uuid[] <=10}` | 201 `{data:{id,email,fullName,status,type,lastLoginAt,createdAt}}` (no roles in response) | 409 email exists, 403 role exceeds your perms.
**POST /:id/roles** | `roles:assign` + STEPUP | `{roleId: uuid}` | 200 ok | 403 own account / escalation, 404. **There is NO remove-role endpoint** (GAP).
**POST /:id/reset-mfa** | `users:reset_mfa` + STEPUP | - | 200 ok | 403 self / target has perms you lack.
**PATCH /:id/disable** | `users:disable` + STEPUP | - | 200 ok (revokes sessions) | 403 self. **No enable/re-enable endpoint, no edit (name/email), no GET /:id, no unlock, no force-password-reset (GAP).**

### Audit `/admin/audit-logs`
**GET /** | `audit:view` | query `action`, `actorId`, `entityType`, `entityId` (all exact-match strings), `cursor` (digits = last seen id; returns ids < cursor), `limit` 1-200 (50), `order` only 'desc' | `{data:[{id:"string bigint",actorId|null,actorType:"USER|SYSTEM",action,entityType|null,entityId|null,metadata:object|null,ip|null,requestId|null,prevHash,hash,createdAt}],meta:{nextCursor:"string"|null}}`. No date range / text search filters (GAP). Known `action` strings seen: lead.status_changed, lead.assigned, lead.reassigned, lead.partner_submission_queued, lead_workflow.replaced, pii.contact_revealed, pii.exported, application.status_changed, application.info_requested, document.uploaded/verified/rejected/infected/download_url_issued, team.created, team.member_set, routing_rule.created/updated, support.*, notification_template.changed, setting.changed, feature_flag.changed, role.created/updated/deleted, user.created/disabled/mfa_reset/role_assigned, auth.login, auth.step_up, privacy.*, export.requested/download_url_issued, analytics.backfill_requested.
**GET /verify** | `audit:verify` | **RAW (no data envelope)** `{ok:boolean,brokenAtId:string|null,checked:number}`; full-chain scan (can be slow on large tables).

### Exports `/admin/exports`
**POST /** | `data:export` (+ per-kind: LEADS->`leads:view_all`, COMMISSIONS->`commissions:view`, PAYOUTS->`payouts:view`, CONVERSIONS->`conversions:view`; else 403 "Exporting X needs Y") | throttle 10/min | body `{kind: LEADS|COMMISSIONS|PAYOUTS|CONVERSIONS (req), purpose: string 10-300 (req), filters?: {from?: ISO, to?: ISO, status?: string, vertical?: LOAN|INSURANCE|OTHER}}` | 201 `{data:{id,status:"QUEUED",containsPii:boolean}}` (containsPii only for LEADS with sensitive:view) | 429 >5 active; async; cap 200,000 rows -> job FAILED.
**GET /** | `data:export` | `{data:[{id,kind,purpose,status:"QUEUED|RUNNING|COMPLETED|FAILED|EXPIRED",containsPii,rowCount,requestedBy,createdAt,expiresAt|null,error|null}]}` last 50; own only unless `exports:view_all`. No pagination; poll for status.
**GET /:id/download-url** | `data:export` | `{data:{url,expiresInSeconds}}` CSV (filename `<kind>-<id8>.csv`) | 404/403/409 (not COMPLETED/expired; PII export needs sensitive:view at download). Exports expire 24h.

## 11. Dashboard

**GET /admin/dashboard/summary** | `dashboard:view` | query `from`,`to` (ISO8601; default last 7 days to now; from<to; max 366 days -> 400), `category` (^[a-z][a-z0-9_]{1,50}$ key), `source` (<=30), `partner` (partner publicId, 400 "Unknown partner") | resp `{data:{...}}`. Sections marked [perm] appear ONLY if caller holds that perm (so UI must treat as optional):
```
range:{from,to,timeZone:"UTC"}, filters:{category|null,source|null,partner|null}, generatedAt
staff:{total,active,lockedNow,activeSessions}                 (always)
governance:{pendingApprovals,featureFlagsEnabled}             (always)
system:{database:"ok"|"down"}                                  (always)
customers:{total,newInRange}                                   [customers:view]
security:{loginSuccess,loginFailed,mfaFailed,accountLockouts,refreshTokenReuseDetected,auditEvents}  [audit:view]
leads:{total,duplicates,awaitingAssignmentNow,slaBreached,byStatus:{STATUS:n},byCategory:{key:n},bySource:{src:n},
       leadToApplicationRate:float|null,applicationToCompletionRate:float|null}   [leads:view_all]  (awaitingAssignmentNow ignores range & filters)
applications:{byStatus:{STATUS:n},note}                        [applications:view]
partners:{submissionsByStatus:{PENDING|SENT|ACCEPTED|REJECTED|FAILED|DEAD:n},deliverySecondsP50:float|null,deliverySecondsP95,note}  [partners:view]
growth:{clicks:{raw,valid,suspectedBot},attributedLeads,qualifiedConversions:{<ConversionType>:n},reversed,rejected}  [conversions:view]
finance:{currency:"INR",estimatedMinor,confirmedHeldMinor,payableMinor,payoutsInFlightMinor,payoutsInFlightCount,paidMinor,paidCount,
         commissionsByStatus:{STATUS:{count,amountMinor}},definitions:{...}}   [finance:reports]   ALL *Minor are decimal STRINGS (bigint)
operations:{integrationHealth:{HEALTHY|DEGRADED|DOWN|IDLE|DISABLED:n},backgroundJobFailures:{FAILED|DEAD:n}}  [system:view]
notYetAvailable:[strings]   (revenue, expenses, ... - do not render as zeros)
```
Missing keys in byStatus maps mean zero. NOTE: `leads` section requires view_all - sales_agent-only users get no leads section (and dashboard:view is not in sales_agent role anyway).

## 12. Reports `/admin` (`reports:view`)
**GET /reports** -> `{data:["leads","partners","publishers","campaigns","sla","traffic-quality","operations"]}`.
**GET /reports/:name** | query `from`,`to` (ISO; default last 30 days; max **92 days** else 400 "Range too large"; from<to), `groupBy` (only for `leads`: `day`(default)|`category`|`source`, else 400) | unknown name 400 | `{data:Report}`. Every report also has `name`, `range:{from,to}`, `definitions:{timeZone:"UTC",note,...text}`. Days are UTC. Rollup-based ones are from `analytics_daily` (refreshed every 15 min for last 3 days).
- **leads**: `groupBy`, `rows:[{key,created,duplicates,slaBreached}]` (key = ISO day `YYYY-MM-DD` | category key | source; sorted by key), `funnel:{leads,contacted,withPartner,converted,lost}` (cohort of leads created in range, excl DUPLICATE; current status), `rates:{leadToApplication:float|null,applicationToCompletion:float|null}`. Chart: line/bar of rows by day; funnel bars.
- **partners**: `rows:[{partnerId,partner,submitted,delivered,accepted,rejected,failed,acceptanceRate|null,deliverySecondsP50|null,deliverySecondsP95|null}]` (submitted desc).
- **publishers**: `rows:[{id,label:"Name (pub_xxx)",validClicks,botClicks,attributedLeads,qualifiedLeads,applications,partnerConfirmed,disbursedOrIssued,reversed,rejected,clickToLead|null}]` (no ordering guarantee - sort client side).
- **campaigns**: same row shape, `label:"Name (CODE)"`.
- **sla**: `leads:{total,contacted,breached,breachRate|null,firstContactSecondsP50|null,firstContactSecondsP95|null}`, `support:{tickets,responded,breached,firstResponseSecondsP50|null}` (excludes DUPLICATE leads).
- **traffic-quality**: `rows:[{campaignId,valid,suspectedBot,suspectedBotRate|null}]` (campaignId may be a sentinel/empty string for untracked).
- **operations**: `jobs:[{queue,status,count}]`, `webhooks:[{source:"partner:*"|"payments:...",result:"APPLIED|STALE|IGNORED|REJECTED|UNPROCESSED",count}]`, `notifications:[{channel,status,count}]`, `deadLetters:[{id,queue,attempts,lastError|null,finishedAt|null}]` (20 latest).
**POST /reports/backfill** | `reports:view` + `system:view` + STEPUP | `{from: date, to: date}` (<=400 days) | **202** `{data:{queued:true}}`.
Report numbers are plain JSON numbers (counts/seconds/rates), not strings. Finance reports (liability, reconcile) live in commissions module, not here.

## 13. System / integrations
**GET /admin/system/status** | `system:view` | `{data:{database:"ok"|"down",queue:{<JobStatus>:n ...(PENDING,RUNNING,FAILED,DEAD,SUCCEEDED etc. only statuses with rows),oldestDueAgeSeconds:int,workerEnabledHere:boolean},clickBuffer:{pending,dropped},webhooks:{problemsLastHour},notifications24h:{QUEUED|SENT|FAILED|SKIPPED|DEAD:n},adapters:[{kind:"sms|email|whatsapp|payments|malware-scan|storage",provider,simulator:boolean}],productionReadiness:{environment,ok:boolean,warnings:string[]}}}`.
**GET /admin/integrations/health** | `integrations:view` | `{data:[{partner:{id,publicId,name,status},kind,adapter,mode:"SIMULATOR|SANDBOX|LIVE"(IntegrationMode),enabled,status:"HEALTHY|DEGRADED|DOWN|IDLE|DISABLED",last24h:{delivered,failed,successRate|null},lastSuccessAt|null,inboundWebhooks:{total,lastAt|null},warnings:string[]}]}` (HEALTHY >=95% success, DEGRADED >=70%, else DOWN; unpaged).
**GET /admin/webhook-events** | `integrations:view` | `source` (prefix match, <=40, e.g. `partner:` or `payments:`), `result` (APPLIED|STALE|IGNORED|REJECTED|DUPLICATE), `page`, `pageSize`<=100 (50) | `{data:[{id,source,eventId,type,signatureOk,result|null,receivedAt}],meta}` (payload not exposed; no detail endpoint). Note `UNPROCESSED` (result null) cannot be filtered.
Also public: `GET /health/live`, `/health/ready` -> RAW `{status:"ok"}`; `/metrics` (outside /api).

## 14. Gaps vs a complete admin UI (backend work needed)
G1. No `/admin/me` or `/auth/me` and no permissions/roles/user info anywhere in login/verify/refresh/JWT -> UI cannot gate nav or show current user. Highest priority.
G2. No `GET /admin/customers/:id`, customer search/filter, email (masked), or customer->leads/applications/tickets views; list returns publicId not uuid; `status` query param ignored.
G3. No staff directory for pickers: `/admin/users` needs `users:view` (assigning leads/tickets/teams needs names for sales_manager/lead_manager/support_manager who lack it). Lead `assignedUserId`, team `userId`, ticket `assignedTo`, event `actorId`, note `authorId` are bare UUIDs -> need a light `GET /admin/staff-options` (id, name, roles, open-lead load) or embedded names.
G4. Users: no GET :id, edit, enable/reactivate, remove role, unlock, MFA status, last-active; list shows role keys only (no ids).
G5. Leads: no team-wide follow-up list; no lead edit/priority change; no status-count endpoint (kanban/tabs); bulk status cannot carry evidence; detail has no email indicator (has-email) or customer link; no `publicId` lookup route (only q search); no unassign.
G6. Applications: list has no product/partner/customer names, no search other than exact reference; no staff doc upload; no cancel info-request.
G7. Teams: no rename/deactivate/delete team; no remove member; no delete rule; rule `conditions` unvalidated beyond object; member names missing.
G8. Tickets: no search/requester name/priority change; list has no `relatedRef`; detail exposes `requesterUserId` only.
G9. Audit: no date-range/search filters; no actor names; `/verify` is a full-table scan (RAW response).
G10. Feature flags: zero known keys and nothing consumes them; settings no history/diff endpoint.
G11. Webhook events: no detail/payload view, no replay; cannot filter unprocessed.
G12. Exports: list not paginated, no cancel; `filters.status` is free text.
G13. Inconsistent envelopes: `/auth/*` and `/audit-logs/verify` and `/health/*` are RAW (no `data`); POST create endpoints return 201 while action POSTs return 200; Routing-rule upsert returns 201 for updates.
G14. Notifications: no template preview/test-send, no delete.
G15. Dashboard sections silently vanish by permission (no `permissions` echo) - UI must null-check each section; sales_agent has no dashboard:view.
G16. Cursor audit `order` param accepts only 'desc'; offsets elsewhere (no cursor) - deep paging OK but counts are exact `total`.

---
## E4 addendum - eligibility rules (admin; full contract: `docs/e4-eligibility.md`)

Permissions (seeded): `eligibility:rules_view`, `eligibility:rules_manage`, `eligibility:rules_approve`.
- `GET /admin/eligibility/rule-schema`, `GET /admin/eligibility/rules?productId&status&page&pageSize`, `GET /admin/eligibility/rules/:id`, `GET /admin/eligibility/rules/:id/diff?against=:otherId` (view).
- `POST /admin/eligibility/products/:productId/rules` `{ rule?, note?, cloneFromId? }` -> 201 DRAFT; `PUT /admin/eligibility/rules/:id` (DRAFT only, 409 once submitted); `DELETE /admin/eligibility/rules/:id` (DRAFT only); `POST /admin/eligibility/rules/:id/submit` -> `{ approvalId }`; `POST /admin/eligibility/rules/:id/retire` -> `{ approvalId }` (manage).
- Approval types `eligibility_rule.activate` / `eligibility_rule.retire` in `/admin/approvals` (decider needs `approvals:decide` + `eligibility:rules_approve`, differs from requester and from the draft's author; step-up).
- `POST /admin/eligibility/sandbox` `{ rule, productId?, profile }`, `POST /admin/eligibility/replay/:publicId?mode=snapshot|current` (view; replay is audited).
- New settings: `eligibility.ranking_weights`, `eligibility.default_foir_bps`, `eligibility.sponsored_slots`, `eligibility.anonymous_ttl_hours`, `eligibility.saved_ttl_days`, `eligibility.draft_ttl_days`.
