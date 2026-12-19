import type { SVGProps } from 'react';

type IconName = 'overview' | 'contacts' | 'campaigns' | 'wallet' | 'reports' | 'settings' | 'plus' | 'arrow' | 'menu' | 'close' | 'sparkle' | 'upload' | 'chevron';

const paths: Record<IconName, string> = {
  overview: 'M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z',
  contacts: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m7-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm13 10v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  campaigns: 'M22 2 11 13m11-11-7 20-4-9-9-4 20-7Z',
  wallet: 'M20 8V5a2 2 0 0 0-2-2H5a3 3 0 0 0 0 6h15v10a2 2 0 0 1-2 2H5a3 3 0 0 1-3-3V6m18 5h-5a2 2 0 0 0 0 4h5v-4Z',
  reports: 'M3 3v18h18M18 17V9m-5 8V5m-5 12v-4',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0-6v2m0 16v2m10-10h-2M4 12H2m17.07-7.07-1.41 1.41M6.34 17.66l-1.41 1.41m14.14 0-1.41-1.41M6.34 6.34 4.93 4.93',
  plus: 'M12 5v14m-7-7h14',
  arrow: 'M7 17 17 7M7 7h10v10',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'm18 6-12 12M6 6l12 12',
  sparkle: 'm12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Zm7 12 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4m14-7-5-5-5 5m5-5v12',
  chevron: 'm6 9 6 6 6-6',
};

export function Icon({ name, size = 20, ...props }: SVGProps<SVGSVGElement> & { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}><path d={paths[name]} /></svg>;
}
