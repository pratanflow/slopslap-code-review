/** The severities, worst first, with the same look on every page. */
export const SEVERITIES = [
  { id: 'critical', label: 'Critical', tone: 'rose', className: 'bg-rose-600' },
  { id: 'high', label: 'High', tone: 'rose', className: 'bg-rose-400' },
  { id: 'medium', label: 'Medium', tone: 'amber', className: 'bg-amber-400' },
  { id: 'low', label: 'Low', tone: 'zinc', className: 'bg-zinc-400' },
] as const;
