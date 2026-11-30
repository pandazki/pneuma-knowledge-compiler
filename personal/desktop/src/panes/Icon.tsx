import type { ReactNode } from 'react';

const paths = {
  book: <><rect x="4" y="3" width="12" height="14" rx="1.5" /><path d="M7.5 3v14M10.5 7h2.5" /></>,
  fold: <><rect x="3" y="3" width="14" height="14" rx="1.5" /><path d="M9 3v14m0-7h8" /></>,
  search: <><circle cx="8.5" cy="8.5" r="5" /><path d="m12 12 4 4" /></>,
  plus: <path d="M10 4v12M4 10h12" />,
  close: <path d="m5.5 5.5 9 9m0-9-9 9" />,
  external: <><path d="M11 4h5v5m0-5-7.5 7.5" /><path d="M13 11v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4" /></>,
  sync: <><path d="M15.8 8A6 6 0 0 0 5 6.3L3 9m0-4v4h4m-2.8 3A6 6 0 0 0 15 13.7l2-2.7m0 4v-4h-4" /></>,
  settings: <><path d="M4 5h12M4 10h12M4 15h12" /><path d="M7 3.5v3m6 2v3m-5 2v3" /></>,
  power: <><path d="M10 3v6M6 5.5a6 6 0 1 0 8 0" /></>,
  next: <path d="m7.5 5 5 5-5 5" />,
  check: <path d="m4 10 4 4 8-8" />,
  alert: <><path d="M10 7v4m0 2.75v.25" /><path d="m8.65 4.15-5.25 9.1A1.5 1.5 0 0 0 4.7 15.5h10.6a1.5 1.5 0 0 0 1.3-2.25l-5.25-9.1a1.55 1.55 0 0 0-2.7 0Z" /></>,
} satisfies Record<string, ReactNode>;

export default function Icon({ name }: { name: keyof typeof paths }) {
  return <svg className="icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.35"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
