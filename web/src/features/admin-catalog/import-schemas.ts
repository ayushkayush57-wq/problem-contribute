/** Hardcoded from docs/_parts/C section 4: the backend exposes no column metadata endpoint. */
export type ImportKind = 'PARTNERS' | 'PRODUCTS' | 'INSURANCE_PRODUCTS';
export interface ImportColumn { name: string; required: boolean | string; rule: string; example: string }
export interface ImportSchema { kind: ImportKind; label: string; templateFilename: string; summary: string; columns: ImportColumn[]; notes: string[]; extraColumnPattern?: RegExp; extraColumnsHint?: string }

const PARTNER_TYPES = 'LENDER, INSURER, DISTRIBUTOR, LEAD_BUYER, AFFILIATE_NETWORK, SERVICE_PROVIDER';

export const IMPORT_SCHEMAS: Record<ImportKind, ImportSchema> = {
  PARTNERS: {
    kind: 'PARTNERS', label: 'Partners', templateFilename: 'partners-import-template.csv',
    summary: 'Creates partners as DRAFT. A contract and contact email are still needed before review.',
    columns: [
      { name: 'legalName', required: true, rule: '2 to 200 characters', example: 'Example Finance Pvt Ltd' },
      { name: 'displayName', required: true, rule: '2 to 100 characters', example: 'Example Finance' },
      { name: 'type', required: true, rule: PARTNER_TYPES, example: 'LENDER' },
      { name: 'contactEmail', required: false, rule: 'Valid email', example: 'ops@example.test' },
      { name: 'contactPhone', required: false, rule: '8 to 15 digits, optional leading +', example: '+911234567890' },
      { name: 'coverage', required: false, rule: 'Separate items with ;  (up to 50 items)', example: 'IN' },
      { name: 'internalNotes', required: false, rule: 'Up to 2000 characters', example: '' },
    ],
    notes: ['A row whose legal name and type already exist is rejected; repeats inside the file are marked Duplicate.', 'Contact name cannot be imported.'],
  },
  PRODUCTS: {
    kind: 'PRODUCTS', label: 'Products', templateFilename: 'products-import-template.csv',
    summary: 'Creates products as DRAFT. Only a subset of fields can be imported; finish the rest in the product editor.',
    columns: [
      { name: 'categoryKey', required: true, rule: 'Key of an existing category', example: 'personal_loan' },
      { name: 'partnerPublicId', required: true, rule: 'Partner public id (prt_...)', example: 'prt_xxxxxxxx' },
      { name: 'name', required: true, rule: '3 to 150 characters', example: 'Example Personal Loan' },
      { name: 'slug', required: false, rule: 'Lowercase kebab-case, up to 90; blank = auto', example: '' },
      { name: 'summary', required: false, rule: 'Up to 400 characters', example: 'Unsecured loan' },
      { name: 'dataSource', required: true, rule: '3 to 300 characters', example: 'Partner rate card 2026-01' },
      { name: 'lastVerifiedAt', required: true, rule: 'YYYY-MM-DD or ISO datetime with offset', example: '2026-01-15' },
      { name: 'disclaimers', required: false, rule: 'Separate items with ;', example: 'Rates are indicative' },
      { name: 'documentsRequired', required: false, rule: 'Separate items with ;', example: 'pan;salary_slip' },
      { name: 'loanType', required: 'Loan categories', rule: 'Up to 60 characters', example: 'PERSONAL' },
      { name: 'minAmountMinor', required: false, rule: 'Integer paise (rupees x 100), 0 to 1e13; min <= max', example: '5000000' },
      { name: 'maxAmountMinor', required: false, rule: 'Integer paise', example: '500000000' },
      { name: 'minRateBps', required: false, rule: 'Integer bps (10.5% = 1050), 0 to 10000; min <= max', example: '1050' },
      { name: 'maxRateBps', required: false, rule: 'Integer bps', example: '2400' },
      { name: 'minTenureMonths', required: false, rule: 'Integer 1 to 480', example: '12' },
      { name: 'maxTenureMonths', required: false, rule: 'Integer 1 to 480', example: '60' },
      { name: 'policyType', required: 'Insurance categories', rule: 'Up to 60 characters', example: '' },
      { name: 'minCoverMinor', required: false, rule: 'Integer paise', example: '' },
      { name: 'maxCoverMinor', required: false, rule: 'Integer paise', example: '' },
      { name: 'waitingPeriodDays', required: false, rule: 'Integer 0 to 3650', example: '' },
      { name: 'exclusions', required: false, rule: 'Separate items with ;', example: '' },
    ],
    notes: [
      'Loan categories must leave policyType, minCoverMinor and maxCoverMinor empty; insurance categories must leave loanType, minRateBps and maxRateBps empty.',
      'Categories with vertical OTHER cannot be imported meaningfully (rows fail at commit).',
      'Not importable: description, benefits, FAQs, APR, fees, ages, cities, attributes, SEO fields, apply URL and other insurance fields.',
      'Partner status and type compatibility are only checked at commit.',
    ],
  },
  INSURANCE_PRODUCTS: {
    kind: 'INSURANCE_PRODUCTS', label: 'Insurance products', templateFilename: 'insurance-products-import-template.csv',
    summary: 'Creates insurance products as DRAFT through the normal product service (revisions and audit included). Publishing still needs review, an approved partner, exclusions, a disclaimer and fresh verification.',
    columns: [
      { name: 'categoryKey', required: true, rule: 'Key of an active INSURANCE category (loan categories are rejected)', example: 'health_insurance' },
      { name: 'partnerPublicId', required: true, rule: 'Partner public id (prt_...); partner type must be INSURER or DISTRIBUTOR', example: 'prt_xxxxxxxx' },
      { name: 'name', required: true, rule: '3 to 150 characters; unique per partner', example: 'EXAMPLE ONLY Family Health Plan' },
      { name: 'slug', required: false, rule: 'Lowercase kebab-case, up to 90; blank = auto; must be unused', example: '' },
      { name: 'summary', required: false, rule: 'Up to 400 characters', example: 'Example summary' },
      { name: 'description', required: false, rule: 'Up to 10000 characters', example: '' },
      { name: 'policyType', required: true, rule: '2 to 60 characters (e.g. HEALTH, TERM_LIFE, MOTOR)', example: 'HEALTH' },
      { name: 'minCoverMinor', required: false, rule: 'Integer paise (rupees x 100), 0 to 1e13; min <= max', example: '50000000' },
      { name: 'maxCoverMinor', required: false, rule: 'Integer paise', example: '1000000000' },
      { name: 'minEntryAge', required: false, rule: 'Integer 0 to 100; min <= max', example: '18' },
      { name: 'maxEntryAge', required: false, rule: 'Integer 0 to 100', example: '65' },
      { name: 'minTermYears', required: false, rule: 'Integer 1 to 100; min <= max', example: '1' },
      { name: 'maxTermYears', required: false, rule: 'Integer 1 to 100', example: '1' },
      { name: 'premiumFrequencies', required: false, rule: 'Separate items with ; (up to 12, each up to 40 chars)', example: 'MONTHLY;YEARLY' },
      { name: 'premiumNote', required: false, rule: 'Indicative text only, up to 1000. Never enter a quoted premium', example: 'Indicative only' },
      { name: 'waitingPeriodDays', required: false, rule: 'Integer 0 to 3650', example: '30' },
      { name: 'copayPercent', required: false, rule: 'Integer 0 to 100', example: '10' },
      { name: 'deductibleMinor', required: false, rule: 'Integer paise', example: '' },
      { name: 'roomRentLimit', required: false, rule: 'Up to 500 characters', example: 'Single private room' },
      { name: 'exclusions', required: false, rule: 'Separate items with ; (up to 100). Publishing needs at least one', example: 'Cosmetic surgery' },
      { name: 'claimProcess', required: false, rule: 'Up to 3000 characters', example: '' },
      { name: 'renewalTerms', required: false, rule: 'Up to 2000 characters', example: '' },
      { name: 'documentsRequired', required: false, rule: 'Separate items with ; (up to 40)', example: 'id_proof;address_proof' },
      { name: 'disclaimers', required: false, rule: 'Separate items with ; (up to 20). Publishing needs at least one', example: 'This is not a quote' },
      { name: 'benefits', required: false, rule: 'Separate items with ; (up to 30)', example: 'Day-care procedures' },
      { name: 'partnerApplyUrl', required: false, rule: 'https:// URL only, no credentials', example: 'https://insurer.example.test/apply' },
      { name: 'metaTitle', required: false, rule: 'Up to 70 characters', example: '' },
      { name: 'metaDescription', required: false, rule: 'Up to 170 characters', example: '' },
      { name: 'dataSource', required: true, rule: '3 to 300 characters: where the numbers came from', example: 'EXAMPLE insurer brochure' },
      { name: 'lastVerifiedAt', required: true, rule: 'YYYY-MM-DD or ISO datetime with offset; not in the future', example: '2026-01-15' },
    ],
    extraColumnPattern: /^attr_[a-z][a-z0-9_]{1,50}$/,
    extraColumnsHint: 'Optional attr_<key> columns (for example attr_network_hospitals) set comparable attributes. The key must be declared in the category attribute schema; values follow its type (number, text, true/false). Up to 60 such columns.',
    notes: [
      'Not every column is needed for every category; leave a cell empty when the value is unknown. Empty means absent, never zero.',
      'Never fabricate premiums: premiumNote is indicative text, and premiums are not importable as numbers.',
      'Duplicates: the same partner and name (or slug) twice in the file is marked Duplicate; a name already used by the same partner, or a slug already in use, is Invalid.',
      'Text cells starting with = + - or @ are rejected (spreadsheet formula injection protection).',
      'Not importable: FAQs, add-ons, free-form extra data. Finish those in the product editor.',
      'Excel files are not accepted: in Excel or LibreOffice use File > Save As > CSV (UTF-8).',
    ],
  },
};
export const requiredColumns = (k: ImportKind) => IMPORT_SCHEMAS[k].columns.filter((c) => c.required === true).map((c) => c.name);
export const allColumns = (k: ImportKind) => IMPORT_SCHEMAS[k].columns.map((c) => c.name);
export const expectedColumns = (k: ImportKind) => ({ required: requiredColumns(k), all: allColumns(k), extra: IMPORT_SCHEMAS[k].extraColumnPattern });
export const UNSUPPORTED_IMPORT_KINDS = ['Leads', 'Commissions', 'Payouts', 'Conversions', 'Categories', 'Content'];
