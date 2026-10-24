import { motion, useReducedMotion } from 'motion/react';
import type { ReactNode } from 'react';

/** Opacity/transform-only reveal; renders statically under prefers-reduced-motion. */
export function Reveal({ children, index = 0, className, as = 'div' }: { children: ReactNode; index?: number; className?: string; as?: 'div' | 'li' | 'section' }) {
  const reduce = useReducedMotion();
  if (reduce) { const S = as; return <S className={className}>{children}</S>; }
  const Tag = as === 'li' ? motion.li : as === 'section' ? motion.section : motion.div;
  return (
    <Tag className={className} initial={{ opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-40px' }} transition={{ duration: 0.4, delay: Math.min(index, 8) * 0.05, ease: 'easeOut' }}>
      {children}
    </Tag>
  );
}
