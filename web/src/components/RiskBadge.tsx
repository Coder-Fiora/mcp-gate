import React from 'react';

const STYLES: Record<string, string> = {
  allow: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  succeeded: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  ok: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  approval: 'bg-amber-50 text-amber-700 border-amber-200',
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  executing: 'bg-sky-50 text-sky-700 border-sky-200',
  deny: 'bg-rose-50 text-rose-700 border-rose-200',
  policy_denied: 'bg-rose-50 text-rose-700 border-rose-200',
  approval_rejected: 'bg-rose-50 text-rose-700 border-rose-200',
  rejected: 'bg-rose-50 text-rose-700 border-rose-200',
  blocked: 'bg-rose-50 text-rose-700 border-rose-200',
  tool_error: 'bg-rose-50 text-rose-700 border-rose-200',
  transport_error: 'bg-rose-50 text-rose-700 border-rose-200',
  failed: 'bg-rose-50 text-rose-700 border-rose-200',
  error: 'bg-rose-50 text-rose-700 border-rose-200',
  expired: 'bg-zinc-100 text-zinc-600 border-zinc-200',
  cancelled: 'bg-zinc-100 text-zinc-600 border-zinc-200',
  timeout: 'bg-zinc-100 text-zinc-600 border-zinc-200',
  rate_limited: 'bg-orange-50 text-orange-700 border-orange-200',
  circuit_open: 'bg-orange-50 text-orange-700 border-orange-200',
};

export const RiskBadge: React.FC<{ value: string }> = ({ value }) => {
  const cls = STYLES[value] ?? 'bg-zinc-100 text-zinc-700 border-zinc-200';
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded border ${cls}`}>
      {value}
    </span>
  );
};
