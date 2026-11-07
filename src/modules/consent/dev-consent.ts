import { ServiceUnavailableException } from '@nestjs/common';
import { Env } from '../../config/env';
import { ConsentService } from './consent.service';

/**
 * The current consent text for a purpose. In production a missing text is a configuration error (counsel must publish
 * it via /admin/consent-versions): we refuse rather than invent wording. In development/test a clearly marked
 * placeholder is published on first use so the flows can be exercised.
 */
export async function currentConsentText(
  consent: ConsentService,
  env: Env,
  purpose: string,
  devText: string,
) {
  const cur = await consent.currentVersion(purpose);
  if (cur) return cur;
  if (env.NODE_ENV === 'production')
    throw new ServiceUnavailableException(`Consent text for ${purpose} has not been published`);
  await consent.publishVersion(purpose, `[DEV PLACEHOLDER, not legal text] ${devText}`, new Date());
  const created = await consent.currentVersion(purpose);
  if (!created) throw new ServiceUnavailableException('Consent text unavailable');
  return created;
}

export const CREDIT_CONSENT_PURPOSE = 'CREDIT_BUREAU_SOFTPULL';
export const CREDIT_CONSENT_DEV_TEXT =
  'I authorise Fincaploan to obtain my credit information report from a credit information company by a soft enquiry, using the PAN, date of birth, name and mobile number I provide, to show me my score and report, send me monitoring alerts and, only if I choose, to check offers. A soft enquiry does not affect my credit score. I can withdraw this consent at any time, and my stored report will then be deleted.';

export const KYC_CONSENT_PURPOSE = 'KYC_VERIFICATION';
export const KYC_CONSENT_DEV_TEXT =
  'I consent to Fincaploan and its verification partners verifying my identity using my PAN, DigiLocker documents, a video call and a bank account check for this application. Only masked identifiers are kept for display.';

export const AA_CONSENT_PURPOSE = 'ACCOUNT_AGGREGATOR_ANALYSIS';
export const AA_CONSENT_DEV_TEXT =
  'I consent to Fincaploan requesting my bank statements through an RBI-registered Account Aggregator for this application. Only derived figures (income, EMI obligations, bounces, average balance) are kept; I can revoke this consent at any time.';
