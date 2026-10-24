import { z } from 'zod';

export const passwordSchema = z.string().min(12, 'At least 12 characters').max(128, 'At most 128 characters')
  .regex(/[a-z]/, 'Add a lowercase letter').regex(/[A-Z]/, 'Add an uppercase letter').regex(/\d/, 'Add a digit');

const optionalHttpUrl = z.string().trim().refine((v) => v === '' || /^https?:\/\/[^\s]+$/i.test(v), 'Enter a valid http(s) URL');
const httpsUrl = z.string().trim().regex(/^https:\/\/[^\s]+$/i, 'Must be an https:// URL').max(500);

export const socialProfileSchema = z.object({
  platform: z.string().trim().min(2, 'Platform is required').max(40),
  url: httpsUrl,
  followers: z.string().trim().refine((v) => v === '' || (/^\d{1,10}$/.test(v) && Number(v) <= 1e9), 'Whole number up to 1,000,000,000'),
});

export const registerSchema = z.object({
  type: z.enum(['AFFILIATE', 'INFLUENCER']),
  email: z.string().trim().email('Enter a valid email').max(254),
  password: passwordSchema,
  displayName: z.string().trim().min(2, 'At least 2 characters').max(120),
  legalName: z.string().trim().refine((v) => v === '' || (v.length >= 2 && v.length <= 200), '2 to 200 characters'),
  phone: z.string().trim().regex(/^[+0-9][0-9 ()-]{7,17}$/, 'Enter a valid phone number'),
  orgType: z.string().trim().max(60),
  website: optionalHttpUrl,
  contentCategory: z.string().trim().max(60),
  trafficSources: z.string().max(700),
  promoMethods: z.string().max(700),
  socialProfiles: z.array(socialProfileSchema).max(10),
  acceptTerms: z.boolean().refine((v) => v, 'You must accept the publisher terms'),
}).superRefine((v, ctx) => {
  if (v.type === 'INFLUENCER' && v.socialProfiles.length < 1) ctx.addIssue({ code: 'custom', path: ['socialProfiles'], message: 'Influencers must add at least one social profile' });
});
export type RegisterValues = z.infer<typeof registerSchema>;

const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 10).map((x) => x.slice(0, 60));
export function buildRegisterBody(v: RegisterValues, termsVersion: string) {
  return {
    type: v.type, email: v.email.trim(), password: v.password, displayName: v.displayName.trim(), phone: v.phone.trim(),
    ...(v.legalName.trim() ? { legalName: v.legalName.trim() } : {}),
    ...(v.orgType.trim() ? { orgType: v.orgType.trim() } : {}),
    ...(v.website.trim() ? { website: v.website.trim() } : {}),
    ...(v.contentCategory.trim() ? { contentCategory: v.contentCategory.trim() } : {}),
    ...(list(v.trafficSources).length ? { trafficSources: list(v.trafficSources) } : {}),
    ...(list(v.promoMethods).length ? { promoMethods: list(v.promoMethods) } : {}),
    ...(v.socialProfiles.length ? { socialProfiles: v.socialProfiles.map((s) => ({ platform: s.platform.trim(), url: s.url.trim(), ...(s.followers.trim() ? { followers: Number(s.followers) } : {}) })) } : {}),
    acceptTerms: true, termsVersion,
  };
}

export const loginSchema = z.object({ email: z.string().trim().email('Enter a valid email'), password: z.string().min(1, 'Enter your password').max(200) });
export const forgotSchema = z.object({ email: z.string().trim().email('Enter a valid email') });
export const resetSchema = z.object({ newPassword: passwordSchema, confirm: z.string() }).refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1, 'Enter your current password').max(200), newPassword: passwordSchema, confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'Passwords do not match' })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ['newPassword'], message: 'Must differ from the current password' });

export const payoutProfileSchema = z.object({
  method: z.enum(['BANK', 'UPI']),
  beneficiaryName: z.string().trim().min(2, 'At least 2 characters').max(100),
  account: z.string().trim(), ifsc: z.string().trim(), upi: z.string().trim(),
  panLast4: z.string().trim().refine((v) => v === '' || /^[A-Za-z0-9]{4}$/.test(v), 'Exactly 4 letters or digits'),
  password: z.string().min(1, 'Enter your password to confirm').max(200),
}).superRefine((v, ctx) => {
  if (v.method === 'BANK') {
    if (!/^\d{9,18}$/.test(v.account)) ctx.addIssue({ code: 'custom', path: ['account'], message: '9 to 18 digits' });
    if (!/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/.test(v.ifsc)) ctx.addIssue({ code: 'custom', path: ['ifsc'], message: 'Invalid IFSC (e.g. HDFC0001234)' });
  } else if (!/^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9]{2,32}$/.test(v.upi)) ctx.addIssue({ code: 'custom', path: ['upi'], message: 'Invalid UPI ID (name@bank)' });
});
export const contentSchema = z.object({
  participationId: z.string().min(1, 'Choose a campaign'),
  kind: z.enum(['POST', 'REEL', 'VIDEO', 'ARTICLE', 'STORY', 'OTHER']),
  contentRef: z.string().trim().min(3, 'At least 3 characters').max(2000),
  disclosureIncluded: z.boolean().refine((v) => v, 'The required advertising disclosure must be included'),
});
export const publishedUrlSchema = z.object({ url: httpsUrl });
export const ticketSchema = z.object({
  subject: z.string().trim().min(5, 'At least 5 characters').max(150),
  category: z.enum(['GENERAL', 'APPLICATION', 'PAYOUT', 'ACCOUNT', 'TECHNICAL', 'PRIVACY']),
  body: z.string().trim().min(5, 'At least 5 characters').max(5000),
  relatedRef: z.string().trim().refine((v) => v === '' || /^[A-Za-z0-9_-]{3,40}$/.test(v), '3-40 letters, digits, _ or -'),
});
export const replySchema = z.object({ body: z.string().trim().min(1, 'Write a message').max(5000) });
