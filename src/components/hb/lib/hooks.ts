import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get } from './api';
import type { Meta } from './types';

/** Categories, IB tags and own accounts (from Firefly via the backend). */
export function useMeta() {
  return useQuery({ queryKey: ['meta'], queryFn: () => get<Meta>('/api/hb/meta'), staleTime: 5 * 60_000 });
}

const MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const DAYS = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];

export function monthName(ym: string): string {
  const [y, m] = ym.split('-');
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

/** "19 okt", or "Ma 19 okt" with weekday. */
export function shortDate(iso: string, weekday = false): string {
  const d = new Date(`${iso}T12:00:00`);
  const s = `${d.getDate()} ${MONTHS[d.getMonth()]!.slice(0, 3)}`;
  return weekday ? `${DAYS[d.getDay()]!.replace(/^./, (c) => c.toUpperCase())} ${s}` : s;
}

export function capitalize(s: string): string {
  return s.replace(/^./, (c) => c.toUpperCase());
}


/** True on phone-width screens (same breakpoint as the CSS). */
export function useIsPhone(): boolean {
  const q = '(max-width: 760px)';
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setPhone(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return phone;
}
