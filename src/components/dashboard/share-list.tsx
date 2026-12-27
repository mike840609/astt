import type { ReactNode } from "react";

/** Ranked rows of a label and its value, split by hairlines. */
export function ShareList({
  rows,
}: {
  rows: { key: string; label: string; value?: ReactNode; share: ReactNode }[];
}) {
  return (
    <ul>
      {rows.map(({ key, label, value, share }) => (
        <li
          key={key}
          className="flex min-h-10 items-center gap-3 border-b border-border py-2 text-sm last:border-b-0"
        >
          <span className="min-w-0 flex-1 truncate" title={label}>
            {label}
          </span>
          {value !== undefined && (
            <span className="shrink-0 text-muted-foreground tabular-nums">{value}</span>
          )}
          <span className="w-13 shrink-0 text-right tabular-nums">{share}</span>
        </li>
      ))}
    </ul>
  );
}
