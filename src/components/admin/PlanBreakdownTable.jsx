import React from 'react';
import { PLAN_PROVIDERS as PROVIDERS } from '@/lib/planProviders';

export default function PlanBreakdownTable({ data, totals }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-[11px]">
        <thead>
          <tr className="text-muted-foreground uppercase tracking-wider text-[9px]">
            <th className="text-left font-medium py-1 pr-2">Plan</th>
            <th className="text-right font-medium py-1 px-1">Users</th>
            {PROVIDERS.map((p) => (
              <th key={p.key} className="text-right font-medium py-1 px-1 whitespace-nowrap">
                {p.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={row.id} className="border-t border-border/30">
              <td className="py-1 pr-2 text-foreground whitespace-nowrap">{row.name}</td>
              <td className="py-1 px-1 text-right text-foreground font-medium">{row.total}</td>
              {PROVIDERS.map((p) => (
                <td key={p.key} className={`py-1 px-1 text-right ${row[p.key] ? 'text-foreground' : 'text-muted-foreground/40'}`}>
                  {row[p.key] || '—'}
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-t border-border/60">
            <td className="py-1 pr-2 text-foreground font-heading uppercase tracking-wider">Total</td>
            <td className="py-1 px-1 text-right text-primary font-semibold">{totals.total}</td>
            {PROVIDERS.map((p) => (
              <td key={p.key} className="py-1 px-1 text-right text-foreground font-medium">
                {totals[p.key] || '—'}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}