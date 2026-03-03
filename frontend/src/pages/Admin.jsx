import { useEffect, useMemo, useState } from 'react';
import { getAdminDailyMetrics, getAdminMetrics } from '../services/api';

function MiniLineChart({ series, valueKey, label }) {
  const width = 520;
  const height = 140;
  const padding = 18;

  const values = series.map((s) => Number(s[valueKey] || 0));
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);

  const points = values.map((v, i) => {
    const x =
      padding +
      (i * (width - padding * 2)) / Math.max(1, values.length - 1);
    const y =
      padding +
      ((max - v) * (height - padding * 2)) / Math.max(1, max - min);
    return { x, y, v };
  });

  const d = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/40">
      <div className="text-sm font-semibold">{label}</div>
      <div className="mt-3 overflow-x-auto">
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="block"
        >
          <path
            d={d}
            fill="none"
            stroke="currentColor"
            className="text-sky-600 dark:text-sky-400"
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {points.map((p, idx) => (
            <circle
              key={idx}
              cx={p.x}
              cy={p.y}
              r="3"
              className="fill-sky-600 dark:fill-sky-400"
            />
          ))}
        </svg>
      </div>
      <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-600 dark:text-slate-300">
        {series.map((s) => (
          <span
            key={s.date}
            className="rounded-lg border border-slate-200 px-2 py-1 dark:border-slate-800"
          >
            {s.date}: <span className="font-semibold">{s[valueKey]}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function StatCard({ label, value, sub }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/40">
      <div className="text-xs font-medium text-slate-600 dark:text-slate-300">{label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-600 dark:text-slate-300">{sub}</div>}
    </div>
  );
}

function Admin() {
  const [metrics, setMetrics] = useState(null);
  const [daily, setDaily] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      setLoading(true);
      setError('');
      const [m, d] = await Promise.all([getAdminMetrics(), getAdminDailyMetrics(7)]);
      setMetrics(m);
      setDaily(d);
    } catch (err) {
      setError(err.message || 'Failed to load admin metrics');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const series = useMemo(() => daily?.series || [], [daily]);

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/40">
        <div className="text-sm font-semibold">Admin</div>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Loading metrics…</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">Admin Metrics</h2>
        <button
          type="button"
          onClick={load}
          className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-sm hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 dark:hover:bg-slate-900"
        >
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200">
          {error}
        </div>
      )}

      {metrics && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Total repos" value={metrics.totalRepos} />
          <StatCard label="Total chunks" value={metrics.totalChunks} />
          <StatCard label="Total queries" value={metrics.totalQueries} />
          <StatCard
            label="Total cost (USD)"
            value={(metrics.totalEstimatedCostUSD || 0).toFixed(4)}
          />
          <StatCard
            label="Cache hit rate"
            value={`${Math.round((metrics.cacheHitRate || 0) * 100)}%`}
            sub={`hits ${metrics.cacheHits || 0} · misses ${metrics.cacheMisses || 0}`}
          />
          <StatCard
            label="Avg query time"
            value={`${Math.round(metrics.avgQueryTimeMs || 0)} ms`}
          />
          <StatCard
            label="Avg embedding time"
            value={`${Math.round(metrics.avgEmbeddingTimeMs || 0)} ms`}
          />
          <StatCard
            label="Queue depth"
            value={`${metrics.queueDepth ?? '-'} waiting`}
            sub={`active ${metrics.activeJobs ?? '-'} · failed ${metrics.failedJobs ?? '-'}`}
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <MiniLineChart series={series} valueKey="queries" label="Queries per day (7d)" />
        <MiniLineChart
          series={series.map((s) => ({ ...s, costUsd: Number(s.costUsd || 0).toFixed(4) }))}
          valueKey="costUsd"
          label="Cost per day (7d)"
        />
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/40">
        <h3 className="text-sm font-semibold">System status</h3>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          Use <code className="rounded bg-slate-100 px-1 py-0.5 text-xs dark:bg-slate-950">GET /api/health</code> to
          validate DB/Redis/queue connectivity and uptime.
        </p>
      </div>
    </div>
  );
}

export default Admin;

