import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FormattedReply } from './ChatPanel';

describe('FormattedReply', () => {
  it('renders bullets, nested bullets, numbered lists and bold without interpreting HTML', () => {
    const { container } = render(
      <FormattedReply
        text={
          'Intro line.\n- **Alpha Loan** (Bank A): 10%\n  - Tenure: 12 months\n- Beta\n\n1. First\n2. Second\n<b>not html</b>'
        }
      />,
    );
    expect(screen.getByText('Alpha Loan').tagName).toBe('STRONG');
    expect(container.querySelectorAll('ul > li').length).toBe(3); // 2 top-level + 1 nested
    expect(container.querySelectorAll('ol > li').length).toBe(2);
    expect(container.querySelector('b')).toBeNull();
    expect(screen.getByText('<b>not html</b>')).toBeTruthy();
  });
});
