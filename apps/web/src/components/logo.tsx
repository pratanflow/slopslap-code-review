import { useId } from 'react';

/** How far each layer of the dark side is from the front. Together they look like one thick shape. */
const SIDE = [1.7, 1.3, 0.9, 0.45];

/** A hand that slaps, with light from above and a thick side. The same drawing as app/icon.svg. */
export function Logo({ className }: { className?: string }) {
  // The logo can be on a page twice, and a hidden one must not take the colors from the other.
  const light = useId();
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 32 32">
      <linearGradient id={light} gradientUnits="userSpaceOnUse" x1="14" y1="3" x2="20" y2="30">
        <stop stopColor="#ffa24d" />
        <stop offset="1" stopColor="#ee5f0c" />
      </linearGradient>
      <g fill="none" strokeLinecap="round" strokeLinejoin="round" transform="translate(-.3 -.9) scale(.96)">
        <path stroke="#f97316" strokeWidth="2.4" d="M3 10.5h2.4M1.7 16.5h4M2.8 22.5h3.6" />
        {SIDE.map((distance) => (
          <g key={distance} transform={`translate(${distance} ${distance})`}>
            <Hand color="#9a3412" />
          </g>
        ))}
        <Hand color={`url(#${light})`} />
      </g>
    </svg>
  );
}

function Hand({ color }: { color: string }) {
  return (
    <g stroke={color} strokeWidth="3.6" transform="rotate(24 19 17)">
      <path d="M13 17V7.6M17.7 16V4.2M22.4 16V5.4M27.1 18V9.8M13 22 8.6 16" />
      <path d="M13 17h14.1v4.5a6.5 6.5 0 0 1-6.5 6.5h-1.1a6.5 6.5 0 0 1-6.5-6.5z" fill={color} />
    </g>
  );
}
