export type Vertical = 'LOAN' | 'INSURANCE' | 'OTHER';
export type ProductStatus = 'DRAFT' | 'IN_REVIEW' | 'PUBLISHED' | 'ARCHIVED';

export interface AttributeSchemaItem { key: string; label: string; type: 'number' | 'text' | 'bool'; unit?: string; comparable?: boolean }
export interface ProductCategory { id: string; key: string; name: string; vertical: Vertical; parentId: string | null; sortOrder: number; active: boolean; attributeSchema: AttributeSchemaItem[]; createdAt: string; updatedAt: string }

export interface ProductAttribute { id?: string; key: string; valueNum: string | null; valueText: string | null; valueBool: boolean | null; unit: string | null; source: string | null; verifiedAt: string | null }
export interface LoanBlock {
  loanType: string; minAmountMinor: string | null; maxAmountMinor: string | null; minRateBps: number | null; maxRateBps: number | null; aprBps: number | null;
  minTenureMonths: number | null; maxTenureMonths: number | null; processingFeeBpsMin: number | null; processingFeeBpsMax: number | null; otherCharges: string | null;
  minAge: number | null; maxAge: number | null; employmentTypes: string[]; minMonthlyIncomeMinor: string | null; supportedCities: string[];
  repaymentFrequency: string | null; prepaymentTerms: string | null; foreclosureTerms: string | null; eligibilityNotes: string | null; extra: Record<string, unknown> | null;
  /** Wave-1 typed columns (kfsUrl, rateType, ...) are read generically through the field schema. */
  kfsUrl?: string | null; rateType?: string | null; benchmark?: string | null; aprMinBps?: number | null; categoryDetails?: Record<string, unknown> | null;
  [k: string]: unknown;
}
export interface InsuranceBlock {
  policyType: string; minCoverMinor: string | null; maxCoverMinor: string | null; minEntryAge: number | null; maxEntryAge: number | null; minTermYears: number | null; maxTermYears: number | null;
  premiumFrequencies: string[]; premiumNote: string | null; waitingPeriodDays: number | null; copayPercent: number | null; deductibleMinor: string | null; roomRentLimit: string | null;
  exclusions: string[]; addOns: unknown[]; claimProcess: string | null; renewalTerms: string | null; extra: Record<string, unknown> | null;
  uin?: string | null; categoryDetails?: Record<string, unknown> | null;
  [k: string]: unknown;
}
export interface Faq2 { q: string; a: string }
export type FeeKind = 'PROCESSING' | 'PREPAYMENT' | 'FORECLOSURE' | 'PART_PAYMENT' | 'LATE_PAYMENT' | 'BOUNCE' | 'CONVERSION' | 'STAMP_DUTY' | 'LEGAL' | 'VALUATION' | 'DOCUMENTATION' | 'INSURANCE' | 'CERSAI' | 'OTHER';
export interface LoanFee { id?: string; kind: FeeKind; label: string; flatMinor: string | null; percentBps: number | null; minMinor: string | null; maxMinor: string | null; gstApplicable: boolean; appliesWhen: string | null; platformFee: boolean; sortOrder: number }
export type SlabStatus = 'DRAFT' | 'ACTIVE' | 'RETIRED';
export interface RateSlab {
  id: string; version: number; status: SlabStatus; effectiveFrom: string; effectiveTo: string | null; minScore: number | null; maxScore: number | null; minIncomeMinor: string | null; employerCategory: string | null;
  minLtvBps: number | null; maxLtvBps: number | null; minAmountMinor: string | null; maxAmountMinor: string | null; minTenureMonths: number | null; maxTenureMonths: number | null; rateBps: number; feeBps: number | null;
}
export interface InsuranceRider { id?: string; key: string; label: string; description: string | null; optional: boolean; premiumNote: string | null; sortOrder: number }
export interface EligibilityRuleRow { id: string; version: number; status: 'DRAFT' | 'ACTIVE' | 'RETIRED'; effectiveFrom: string | null; rule: unknown; note: string | null; approvedAt: string | null; createdAt: string }
export interface InsurerStat { id: string; partnerId: string; year: number; csrIndividualBps: number | null; csrGroupBps: number | null; icrBps: number | null; solvencyRatioBps: number | null; source: string; sourceUrl: string | null; verifiedAt: string | null }

export type FieldType = 'text' | 'textarea' | 'int' | 'money' | 'percent' | 'bool' | 'enum' | 'list' | 'intlist' | 'url' | 'date';
export interface FieldDef { key: string; label: string; type: FieldType; unit?: string; required?: boolean; help?: string; options?: { value: string; label: string }[]; min?: number; max?: number }
export interface FieldSection { key: string; label: string; target: 'loan' | 'insurance' | 'categoryDetails'; fields: FieldDef[] }
export interface CategoryFieldSchema { categoryKey: string; vertical: Vertical; schemaKey: string | null; defaultType: string | null; sections: FieldSection[] }
export interface ServerReadiness { ready: boolean; problems: string[] }

export interface PartnerRef { id: string; publicId: string; displayName: string; type: string; status: string }
export interface Product {
  id: string; publicId: string; slug: string; categoryId: string; partnerId: string; name: string; summary: string | null; description: string | null; benefits: string[];
  status: ProductStatus; enabled: boolean; isSample?: boolean; sortOrder: number; dataSource: string | null; lastVerifiedAt: string | null; publishAt: string | null; publishedAt: string | null;
  metaTitle: string | null; metaDescription: string | null; faqs: Faq2[]; disclaimers: string[]; documentsRequired: string[]; partnerApplyUrl: string | null; version: number;
  submittedBy: string | null; createdBy: string | null; updatedBy: string | null; createdAt: string; updatedAt: string;
  loan: LoanBlock | null; insurance: InsuranceBlock | null; attributes: ProductAttribute[]; category: ProductCategory; partner: PartnerRef;
  loanFees: LoanFee[]; rateSlabs: RateSlab[]; riders: InsuranceRider[]; eligibilityRules: EligibilityRuleRow[];
}
export interface ProductRow extends Omit<Product, 'loan' | 'insurance' | 'attributes' | 'category' | 'partner'> { category: { key: string; vertical: Vertical }; partner: { displayName: string } }
export interface ProductRevision { id: string; version: number; changedBy: string | null; reason: string | null; createdAt: string }

export type PartnerType = 'LENDER' | 'INSURER' | 'DISTRIBUTOR' | 'LEAD_BUYER' | 'AFFILIATE_NETWORK' | 'SERVICE_PROVIDER';
export type PartnerStatus = 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'SUSPENDED' | 'REJECTED' | 'ARCHIVED';
export type LenderKind = 'BANK' | 'NBFC' | 'FINTECH' | 'HFC' | 'INSURER' | 'OTHER';
export interface LenderProfile {
  lenderKind?: LenderKind | null; rbiLicenceNo?: string | null; irdaiRegNo?: string | null; description?: string | null; websiteUrl?: string | null; cities?: string[]; logoMediaId?: string | null;
  grievanceOfficerName?: string | null; grievanceOfficerEmail?: string | null; grievanceOfficerPhone?: string | null; customerCarePhone?: string | null; customerCareEmail?: string | null; customerCareUrl?: string | null;
  ratingValue?: string | number | null; ratingCount?: number | null; ratingSource?: string | null; ratingAsOf?: string | null;
}
export interface Partner extends LenderProfile { id: string; publicId: string; legalName: string; displayName: string; type: PartnerType; status: PartnerStatus; contactName: string | null; contactEmail: string | null; contactPhone: string | null; coverage: string[]; internalNotes: string | null; approvedAt: string | null; statusReason: string | null; createdAt: string; updatedAt: string }
export interface PartnerContract { id: string; partnerId: string; reference: string; effectiveFrom: string; effectiveTo: string | null; terms: Record<string, unknown> | null; documentRef: string | null; createdBy: string | null; createdAt: string }
export type IntegrationMode = 'SIMULATOR' | 'SANDBOX' | 'LIVE';
export interface Integration { id: string; kind: string; adapter: string; mode: IntegrationMode; enabled: boolean; config: Record<string, unknown> | null; activatedAt: string | null; updatedAt: string }
export interface PartnerOffer { id: string; partnerId: string; productId: string; approved: boolean; dailyCap: number | null; terms: Record<string, unknown> | null; createdAt: string; product: { slug: string; name: string } }
export interface PartnerDetail extends Partner { contracts: PartnerContract[]; integrations: Integration[]; offers: PartnerOffer[] }

export type ImportJobStatus = 'UPLOADED' | 'VALIDATING' | 'PREVIEW_READY' | 'COMMITTING' | 'COMPLETED' | 'FAILED' | 'ROLLED_BACK' | 'CANCELLED';
export interface ImportJob { id: string; kind: string; status: ImportJobStatus; filename: string; totalRows: number; validRows: number; invalidRows: number; appliedRows: number; failedRows: number; error: string | null; createdBy: string; createdByEmail: string | null; createdByName: string | null; committedBy: string | null; committedByEmail: string | null; committedByName: string | null; createdAt: string; updatedAt: string }
export interface ImportHistoryEntry { id: string; action: string; actorType: string; actorId: string | null; actorEmail: string | null; actorName: string | null; metadata: Record<string, unknown> | null; createdAt: string }
export type ImportRowStatus = 'VALID' | 'INVALID' | 'DUPLICATE' | 'APPLIED' | 'FAILED';
export interface ImportRow { id: string; jobId: string; rowNumber: number; status: ImportRowStatus; errors: string[]; data: Record<string, unknown>; entityId: string | null }

export type ExportKind = 'LEADS' | 'COMMISSIONS' | 'PAYOUTS' | 'CONVERSIONS';
export interface ExportJob { id: string; kind: ExportKind; purpose: string; status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'EXPIRED'; containsPii: boolean; rowCount: number | null; requestedBy: string; createdAt: string; expiresAt: string | null; error: string | null }
export interface SignedUrl { url: string; expiresInSeconds: number }

export type ContentType = 'PAGE' | 'ARTICLE' | 'LANDING' | 'GLOSSARY' | 'COMPARISON' | 'CATEGORY';
export type ContentStatus = 'DRAFT' | 'IN_REVIEW' | 'SCHEDULED' | 'PUBLISHED' | 'ARCHIVED';
export interface ContentRow { id: string; publicId: string; type: ContentType; slug: string; title: string; status: ContentStatus; publishAt: string | null; updatedAt: string; noindex: boolean }
export interface Author { id: string; slug: string; name: string; bio: string | null; credentials: string | null; createdAt: string }
export interface ContentPage {
  id: string; publicId: string; type: ContentType; slug: string; title: string; excerpt: string | null; bodyMarkdown: string; authorId: string | null; status: ContentStatus; publishAt: string | null; publishedAt: string | null;
  metaTitle: string | null; metaDescription: string | null; canonicalPath: string | null; ogTitle: string | null; ogDescription: string | null; ogImageMediaId: string | null; noindex: boolean;
  parentSlug: string | null; relatedSlugs: string[]; containsFinancialClaims: boolean; sources: string[]; submittedBy: string | null; reviewedBy: string | null; reviewedAt: string | null;
  version: number; createdBy: string | null; updatedBy: string | null; createdAt: string; updatedAt: string; author?: Author | null;
}
export interface FaqItem { id: string; question: string; answer: string; category: string | null; sortOrder: number; published: boolean; updatedBy: string | null; createdAt: string; updatedAt: string }
export interface Redirect { id: string; fromPath: string; toPath: string; statusCode: number; active: boolean; createdBy: string | null; createdAt: string }
export interface MediaItem { id: string; url: string; mime: string; altText: string }
