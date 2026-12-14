'use client';

import { useMemo } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface WeightChartPoint {
  week: string;
  target: number;
  actual: number | null;
  movingAvg?: number | null;
}

interface WeightTrajectoryChartProps {
  data: WeightChartPoint[];
  unitLabel?: string;
}

interface TooltipPayloadItem {
  dataKey?: string;
  name?: string;
  value?: number | null;
  color?: string;
}

function TrajectoryTooltip({
  active,
  payload,
  label,
  unitLabel,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string;
  unitLabel: string;
}) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="editorial-border rounded-sm bg-light-surface dark:bg-dark-surface px-2.5 py-1.5 shadow-sm font-mono text-label-sm tabular-nums flex flex-col gap-0.5">
      <span className="font-bold uppercase border-b border-light-border-ink/15 dark:border-dark-border-ink/25 pb-0.5 mb-0.5">
        {label}
      </span>
      {payload.map((entry) => {
        if (entry.value === null || entry.value === undefined) return null;
        return (
          <div key={String(entry.dataKey)} className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 text-light-muted dark:text-dark-muted">
              <span
                className="w-2 h-2 rounded-full inline-block shrink-0"
                style={{ backgroundColor: entry.color ?? '#5C5A54' }}
              />
              {entry.name}
            </span>
            <span className="font-bold">
              {Number(entry.value).toFixed(1)} {unitLabel}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function WeightTrajectoryChart({ data, unitLabel = 'kg' }: WeightTrajectoryChartProps) {
  const chartRows = useMemo(() => {
    const windowValues: number[] = [];
    return data.map((point) => {
      if (point.movingAvg !== undefined) {
        return point;
      }
      if (point.actual !== null && Number.isFinite(point.actual)) {
        windowValues.push(point.actual);
        if (windowValues.length > 7) windowValues.shift();
        const avg =
          Math.round((windowValues.reduce((sum, v) => sum + v, 0) / windowValues.length) * 100) /
          100;
        return { ...point, movingAvg: avg };
      }
      return { ...point, movingAvg: null };
    });
  }, [data]);

  return (
    <div className="editorial-border rounded-sm bg-light-canvas dark:bg-dark-canvas p-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] uppercase text-light-muted dark:text-dark-muted">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 border-t-2 border-dashed border-[#5C5A54] inline-block" />
            Target
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#D9381E] inline-block" />
            Raw Points
          </span>
          <span className="inline-flex items-center gap-1.5 text-light-success dark:text-dark-success font-bold">
            <span className="w-3.5 h-0.5 bg-[#1C6E42] dark:bg-[#34D399] inline-block" />
            7-Day Moving Avg
          </span>
        </div>
        <span className="tabular-nums">{unitLabel.toUpperCase()}</span>
      </div>

      <div className="h-60 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chartRows} margin={{ top: 8, right: 10, left: -14, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
            <XAxis
              dataKey="week"
              interval="preserveStartEnd"
              minTickGap={16}
              tick={{ fontSize: 10, fontFamily: 'JetBrains Mono' }}
            />
            <YAxis
              domain={['auto', 'auto']}
              width={44}
              tick={{ fontSize: 10, fontFamily: 'JetBrains Mono' }}
            />
            <Tooltip content={<TrajectoryTooltip unitLabel={unitLabel} />} />
            <Line
              type="monotone"
              dataKey="target"
              name="Target"
              stroke="#5C5A54"
              strokeDasharray="4 4"
              strokeWidth={1.75}
              dot={false}
            />
            <Line
              type="monotone"
              dataKey="actual"
              name="Raw"
              stroke="#D9381E"
              strokeWidth={1.75}
              strokeOpacity={0.75}
              connectNulls
              dot={{ r: 3.5, fill: '#D9381E', stroke: '#141413', strokeWidth: 1.25 }}
              activeDot={{ r: 5 }}
            />
            <Line
              type="monotone"
              dataKey="movingAvg"
              name="7D Avg"
              stroke="#1C6E42"
              strokeWidth={2.75}
              connectNulls
              dot={false}
              activeDot={{ r: 4.5, fill: '#1C6E42' }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
