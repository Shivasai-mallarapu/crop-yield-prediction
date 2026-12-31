import React from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
  Cell,
} from 'recharts';
import { FeatureImportanceItem, ModelComparisonRow } from '../types';

const BAR_COLORS = ['#059669', '#0d9488', '#2563eb', '#64748b', '#94a3b8'];

export function AccuracyChart({
  models,
  bestModel,
}: {
  models: ModelComparisonRow[];
  bestModel: string;
}) {
  return (
    <div className="h-[290px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={models} margin={{ left: -12, right: 8, bottom: 18 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
          <XAxis
            dataKey="name"
            axisLine={false}
            tickLine={false}
            interval={0}
            angle={-15}
            textAnchor="end"
            height={48}
            tick={{ fontSize: 11, fill: '#475569' }}
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 11, fill: '#64748b' }}
            domain={[0, 1]}
          />
          <Tooltip
            formatter={(value: number) => [value.toFixed(4), 'Test R²']}
            contentStyle={{
              borderRadius: '12px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.08)',
            }}
          />
          <Bar dataKey="r2" radius={[6, 6, 0, 0]} name="Test R² Score">
            {models.map((entry) => (
              <Cell
                key={entry.name}
                fill={entry.name === bestModel ? '#059669' : '#94a3b8'}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function FeatureImportanceChart({
  data,
}: {
  data: FeatureImportanceItem[];
}) {
  const formatted = data.map((d) => ({
    feature: d.feature,
    pct: Number((d.importance * 100).toFixed(1)),
  }));

  return (
    <div className="h-[290px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={formatted} layout="vertical" margin={{ left: 20, right: 16 }}>
          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9" />
          <XAxis
            type="number"
            unit="%"
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 11, fill: '#64748b' }}
          />
          <YAxis
            type="category"
            dataKey="feature"
            width={118}
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 11, fill: '#334155' }}
          />
          <Tooltip
            formatter={(value: number) => [`${value}%`, 'Relative Importance']}
            contentStyle={{
              borderRadius: '12px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.08)',
            }}
          />
          <Bar dataKey="pct" radius={[0, 6, 6, 0]}>
            {formatted.map((entry, idx) => (
              <Cell key={entry.feature} fill={BAR_COLORS[idx % BAR_COLORS.length]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function YieldTrendChart({
  data,
}: {
  data: { season: string; medianYield: number; avgYield: number; records: number }[];
}) {
  return (
    <div className="h-[260px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ left: -8, right: 12 }}>
          <defs>
            <linearGradient id="colorYield" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#059669" stopOpacity={0.28} />
              <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
          <XAxis
            dataKey="season"
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 11, fill: '#475569' }}
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 11, fill: '#64748b' }}
          />
          <Tooltip
            formatter={(value: number, name: string) => [
              `${value} t/ha`,
              name === 'medianYield' ? 'Median Yield' : 'Mean Yield',
            ]}
            contentStyle={{
              borderRadius: '12px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.08)',
            }}
          />
          <Area
            type="monotone"
            dataKey="medianYield"
            stroke="#059669"
            strokeWidth={2}
            fillOpacity={1}
            fill="url(#colorYield)"
            name="medianYield"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
