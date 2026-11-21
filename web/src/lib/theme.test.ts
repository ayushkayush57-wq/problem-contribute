import { beforeEach, describe, expect, it } from 'vitest';
import { apply, current, setTheme } from './theme';

describe('theme', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('sets data-theme on the root and remembers the choice', () => {
    setTheme('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('fin_theme')).toBe('dark');
    expect(current()).toBe('dark');
    setTheme('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('"system" forgets the stored choice and follows the device (light in jsdom)', () => {
    setTheme('dark');
    setTheme('system');
    expect(localStorage.getItem('fin_theme')).toBeNull();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('applies the stored choice on load', () => {
    localStorage.setItem('fin_theme', 'dark');
    apply();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});
