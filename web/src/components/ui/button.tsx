import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from '@radix-ui/react-slot';
import { Loader2 } from 'lucide-react';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

const variants = cva(
  'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-all duration-200 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50 select-none whitespace-nowrap',
  {
    variants: {
      variant: {
        primary:
          'bg-gradient-to-r from-brand to-violet text-white shadow-[0_6px_18px_rgb(34_80_244/.3)] hover:-translate-y-0.5 hover:shadow-[0_10px_28px_rgb(34_80_244/.42)] hover:brightness-110',
        accent:
          'bg-gradient-to-r from-accent-deep to-accent-deep text-white shadow-[0_6px_18px_rgb(5_122_85/.3)] hover:-translate-y-0.5 hover:shadow-[0_10px_28px_rgb(5_122_85/.4)] hover:brightness-110',
        outline:
          'border border-line bg-surface text-ink shadow-sm hover:border-brand/40 hover:bg-surface-blue',
        ghost: 'text-ink hover:bg-surface-blue',
        danger: 'bg-danger text-white shadow-sm hover:brightness-110',
        link: 'text-brand underline-offset-4 hover:underline px-0',
      },
      size: {
        sm: 'h-9 px-4 text-sm',
        md: 'h-11 px-6 text-sm',
        lg: 'h-12 px-8 text-base',
        icon: 'h-11 w-11',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);
export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof variants> {
  asChild?: boolean;
  loading?: boolean;
}
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, loading, children, disabled, ...p }, ref) => {
    const C = asChild ? Slot : 'button';
    return (
      <C
        ref={ref}
        className={cn(variants({ variant, size }), className)}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...p}
      >
        {asChild ? (
          children
        ) : (
          <>
            {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {children}
          </>
        )}
      </C>
    );
  },
);
Button.displayName = 'Button';
