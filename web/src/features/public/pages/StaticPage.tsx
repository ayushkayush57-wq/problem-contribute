import { CmsPage } from './Content';

const TITLES: Record<string, string> = { about: 'About us', 'privacy-policy': 'Privacy policy', terms: 'Terms', contact: 'Contact' };
/** Thin pages: render the CMS page of the same slug, or an honest "coming soon" state. */
export default function StaticPage({ slug }: { slug: keyof typeof TITLES }) {
  return <CmsPage slug={slug} fallbackTitle={TITLES[slug]} />;
}
