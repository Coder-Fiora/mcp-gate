import React from 'react';

interface Props {
  raw: string | null | undefined;
  emptyLabel?: string;
}

export const JsonViewer: React.FC<Props> = ({ raw, emptyLabel = '—' }) => {
  if (!raw) {
    return <div className="text-xs text-zinc-400 italic">{emptyLabel}</div>;
  }

  let formatted = raw;
  try {
    formatted = JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    // Keep raw string
  }

  const parts = formatted.split(/(\[REDACTED(?::[A-Z_]+)?\])/g);

  return (
    <pre className="bg-zinc-950 text-zinc-100 rounded-md p-3 text-xs overflow-x-auto leading-relaxed border border-zinc-800">
      {parts.map((part, idx) =>
        part.startsWith('[REDACTED') ? (
          <span key={idx} className="bg-amber-500/20 text-amber-300 px-1 rounded font-semibold">
            {part}
          </span>
        ) : (
          <React.Fragment key={idx}>{part}</React.Fragment>
        ),
      )}
    </pre>
  );
};
