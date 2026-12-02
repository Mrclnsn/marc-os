import { useCallback, useState } from 'react';
import { areAmountsHidden, setAmountsHidden } from './money';

/**
 * Per-browser choice to hide amounts (stored in localStorage; private windows simply start visible).
 * The class on <html> blurs input fields and chart axes; the formatters in money.ts mask the rest.
 */
const KEY = 'hb-hide-amounts';

function apply(v: boolean) {
  setAmountsHidden(v);
  document.documentElement.classList.toggle('amounts-hidden', v);
}

function initial(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function useHideAmounts(): [boolean, () => void] {
  const [hidden, setHidden] = useState(() => {
    const v = initial();
    apply(v);
    return v;
  });
  const toggle = useCallback(() => {
    const v = !areAmountsHidden();
    apply(v);
    try {
      localStorage.setItem(KEY, v ? '1' : '0');
    } catch {
      /* not stored: still applies to this page */
    }
    setHidden(v);
  }, []);
  return [hidden, toggle];
}
