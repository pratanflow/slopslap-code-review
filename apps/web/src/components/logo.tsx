/** A hand that slaps. The same drawing as app/icon.svg. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill="#f97316"/>
      <g fill="none" stroke="#09090b" strokeLinecap="round">
        <g strokeWidth="3.3" transform="rotate(16 18 17)">
          <path d="M13.2 16V9.6M17 15V7.4M20.8 15.500V8.400M24.600 17V11.400M9 16.600l4 4.600"/>
          <path d="M13.200 15.500v4.200a5.200 5.200 0 0 0 5.200 5.200h1a5.200 5.200 0 0 0 5.200-5.200v-3.200" />
          <path d="M15 17h8v5h-7z" fill="#09090b" strokeLinejoin="round"/>
        </g>
        <path strokeWidth="2" d="M4.500 12.500c.4-2.200 1.400-4 3-5.500M4.800 18.500v-1"/>
      </g>
    </svg>
  );
}
