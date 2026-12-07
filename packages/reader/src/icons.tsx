const s = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const Icon = {
  back: (
    <svg {...s}>
      <path d="M15 18l-6-6 6-6" />
    </svg>
  ),
  /* 自适应：单页与双页之间的自动布局 */
  auto: (
    <svg {...s}>
      <rect x="2.5" y="5" width="9" height="14" rx="1.6" />
      <path d="M14.5 8.5h7v7h-7z" strokeDasharray="2.4 2.2" />
    </svg>
  ),
  single: (
    <svg {...s}>
      <rect x="6" y="3" width="12" height="18" rx="1.5" />
    </svg>
  ),
  double: (
    <svg {...s}>
      <rect x="2.5" y="4" width="9" height="16" rx="1.2" />
      <rect x="12.5" y="4" width="9" height="16" rx="1.2" />
    </svg>
  ),
  scroll: (
    <svg {...s}>
      <rect x="7" y="2" width="10" height="9" rx="1" />
      <rect x="7" y="13" width="10" height="9" rx="1" />
    </svg>
  ),
  fitPage: (
    <svg {...s}>
      <rect x="6" y="3" width="12" height="18" rx="1.5" />
      <path d="M12 7v10M9.5 9.5L12 7l2.5 2.5M9.5 14.5L12 17l2.5-2.5" />
    </svg>
  ),
  bookmark: (
    <svg {...s}>
      <path d="M6 3.5h12a1 1 0 011 1V21l-7-4.2L5 21V4.5a1 1 0 011-1z" />
    </svg>
  ),
  bookmarkOn: (
    <svg {...s} fill="currentColor">
      <path d="M6 3.5h12a1 1 0 011 1V21l-7-4.2L5 21V4.5a1 1 0 011-1z" />
    </svg>
  ),
  fitWidth: (
    <svg {...s}>
      <path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4" />
    </svg>
  ),
  fullscreen: (
    <svg {...s}>
      <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" />
    </svg>
  ),
  sun: (
    <svg {...s}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8" />
    </svg>
  ),
  edit: (
    <svg {...s}>
      <path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />
    </svg>
  ),
};
