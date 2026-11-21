import type { ReactNode } from 'react';
import { BarChart3, Lock, ShieldCheck, Sparkles } from 'lucide-react';

/** Premium split-screen shell shared by the staff and partner sign-in pages. The left panel is purely decorative. */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-screen grid-cols-1 bg-surface-alt lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <aside aria-hidden="true" className="bg-grad-hero relative hidden overflow-hidden lg:block">
        <div className="absolute -left-24 top-1/3 size-96 rounded-full bg-[#6d5efc]/30 blur-3xl" />
        <div className="absolute -bottom-24 right-0 size-96 rounded-full bg-[#12c98e]/20 blur-3xl" />
        <div
          className="absolute inset-0 opacity-[.07]"
          style={{
            backgroundImage:
              'linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)',
            backgroundSize: '44px 44px',
          }}
        />
        <div className="relative flex h-full flex-col items-center justify-center gap-5 p-12">
          <div className="glass-dark w-full max-w-sm rounded-3xl p-6 shadow-pop">
            <div className="flex items-center gap-3">
              <span className="grid size-11 place-items-center rounded-2xl bg-white/15">
                <ShieldCheck className="size-6" />
              </span>
              <div className="space-y-2">
                <div className="h-2.5 w-32 rounded-full bg-white/70" />
                <div className="h-2 w-20 rounded-full bg-white/35" />
              </div>
            </div>
            <div className="mt-6 flex h-24 items-end gap-2">
              {[40, 62, 48, 78, 58, 92, 70].map((h, i) => (
                <div
                  key={i}
                  className="flex-1 rounded-t-lg bg-gradient-to-t from-white/20 to-white/70"
                  style={{ height: `${h}%` }}
                />
              ))}
            </div>
          </div>
          <div className="grid w-full max-w-sm grid-cols-2 gap-4">
            <div className="glass-dark rounded-2xl p-4">
              <BarChart3 className="size-5 text-[#12c98e]" />
              <div className="mt-4 h-2.5 w-16 rounded-full bg-white/70" />
              <div className="mt-2 h-2 w-10 rounded-full bg-white/35" />
            </div>
            <div className="glass-dark rounded-2xl p-4">
              <Lock className="size-5 text-[#f4b740]" />
              <div className="mt-4 h-2.5 w-14 rounded-full bg-white/70" />
              <div className="mt-2 h-2 w-12 rounded-full bg-white/35" />
            </div>
          </div>
          <Sparkles className="size-5 text-white/50" />
        </div>
      </aside>
      <section className="relative grid min-w-0 place-items-center px-4 py-10 sm:px-8">
        <div
          className="absolute inset-x-0 top-0 h-48 bg-grad-brand opacity-10 lg:hidden"
          aria-hidden="true"
        />
        <div className="relative w-full max-w-md rounded-[24px] border border-line bg-surface p-6 shadow-pop sm:p-9">
          {children}
        </div>
      </section>
    </main>
  );
}
