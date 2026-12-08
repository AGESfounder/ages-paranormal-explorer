import React from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { PLAN_PROVIDERS as PROVIDERS } from '@/lib/planProviders';

export default function PlanBreakdownChart({ data }) {
  return (
    <>
      <div className="w-full h-[240px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            layout="vertical"
            margin={{ top: 4, right: 10, bottom: 0, left: 0 }}
            barSize={18}
          >
            <CartesianGrid horizontal={false} stroke="hsl(215 30% 17%)" strokeDasharray="2 4" />
            <XAxis
              type="number"
              allowDecimals={false}
              tick={{ fontSize: 10, fill: '#7588a3' }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              type="category"
              dataKey="name"
              width={82}
              tick={{ fontSize: 11, fill: '#e2ebf3' }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }}
              contentStyle={{
                background: 'hsl(222 47% 8%)',
                border: '1px solid hsl(215 30% 17%)',
                borderRadius: 8,
                fontSize: 12,
                color: '#e2ebf3',
              }}
              labelStyle={{ color: '#e2ebf3', fontSize: 12 }}
              itemStyle={{ fontSize: 11 }}
            />
            {PROVIDERS.map((p, i) => (
              <Bar
                key={p.key}
                dataKey={p.key}
                name={p.label}
                stackId="plans"
                fill={p.color}
                radius={i === PROVIDERS.length - 1 ? [0, 4, 4, 0] : 0}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2">
        {PROVIDERS.map((p) => (
          <span key={p.key} className="flex items-center gap-1 text-[10px] text-muted-foreground">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: p.color }} />
            {p.label}
          </span>
        ))}
      </div>
    </>
  );
}