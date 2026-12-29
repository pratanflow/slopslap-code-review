/** A hand that slaps, without a box around it. The same drawing as app/icon.svg. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 32 32">
      <g fill="none" stroke="#f97316" strokeLinecap="round" strokeLinejoin="round">
        <g strokeWidth="3.6" transform="rotate(24 19 17)">
          <path d="M13 17V7.6M17.7 16V4.2M22.4 16V5.4M27.1 18V9.8M13 22 8.6 16"/>
          <path d="M13 17h14.1v4.5a6.5 6.5 0 0 1-6.5 6.5h-1.1a6.5 6.5 0 0 1-6.5-6.5z" fill="#f97316"/>
        </g>
        <path strokeWidth="2.4" d="M3 10.5h2.4M1.7 16.5h4M2.8 22.5h3.6"/>
      </g>
    </svg>
  );
}
