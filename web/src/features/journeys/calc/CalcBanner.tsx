import { Breadcrumbs } from '@/features/public/components/ui';
import '@/features/public/pages/product-list.css';
import '@/features/public/pages/home-mock.css';

/** Artwork per calculator group (same 3D-style images as the homepage tiles). */
const GROUP_IMG: Record<string, string> = {
  loans: '/offers/emi-calculator.png',
  compare: '/explore-img/ln-compare.png',
  property: '/offers/home-loan.png',
  tax: '/explore-img/pl-eligibility.png',
  cover: '/offers/term-insurance.png',
};

/** Compact themed banner for the calculator hub and each calculator (matches the loan list pages). */
export function CalcBanner({
  title,
  blurb,
  group = 'loans',
  crumbs,
}: {
  title: string;
  blurb: string;
  group?: string;
  crumbs: { name: string; to?: string }[];
}) {
  return (
    <section
      className="pl-banner relative isolate overflow-hidden text-white print:bg-none print:text-black"
      style={{ background: 'linear-gradient(120deg, #060c2b 0%, #0c1c5c 45%, #1f4fc9 100%)' }}
    >
      <span aria-hidden className="ex-grid absolute inset-0 -z-10 print:hidden" />
      <span aria-hidden className="absolute -right-24 -top-24 -z-10 size-[26rem] rounded-full border border-white/10" />
      <span aria-hidden className="absolute -bottom-32 left-1/3 -z-10 size-[24rem] rounded-full bg-[#5fd3ff] opacity-25 blur-3xl" />
      <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-6 px-4 sm:px-6 lg:grid-cols-[1.5fr_0.5fr]">
        <div className="py-7 lg:py-9">
          <div className="pl-crumbs no-print">
            <Breadcrumbs items={crumbs} />
          </div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight !text-white sm:text-4xl lg:text-[2.6rem]">
            {title}
          </h1>
          <p className="mt-2 max-w-2xl text-base leading-relaxed text-white/80">{blurb}</p>
        </div>
        <div className="relative hidden h-full min-h-[200px] lg:block" aria-hidden>
          <span className="absolute left-1/2 top-1/2 size-[220px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#5fd3ff] opacity-30 blur-2xl" />
          <span className="hc-c0 absolute left-1/2 top-1/2 grid size-[180px] -translate-x-1/2 -translate-y-1/2 rotate-3 place-items-center overflow-hidden rounded-[28px] shadow-[0_20px_44px_rgb(2_8_30/.4)] ring-4 ring-white/20">
            <img src={GROUP_IMG[group] ?? GROUP_IMG.loans} alt="" className="size-[86%] object-contain" />
          </span>
        </div>
      </div>
    </section>
  );
}
