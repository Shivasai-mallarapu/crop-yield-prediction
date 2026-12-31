import React, { useEffect, useRef, useState } from 'react';
import { AppMetadata, DatasetStats, ModelMetrics, PredictionResult } from '../types';
import PredictionForm from './PredictionForm';
import { AccuracyChart, FeatureImportanceChart, YieldTrendChart } from './Charts';
import {
  TrendingUp,
  Database,
  Award,
  History,
  Info,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { format } from 'date-fns';

export default function Dashboard() {
  const [lastPrediction, setLastPrediction] = useState<PredictionResult | null>(null);
  const [stats, setStats] = useState<DatasetStats | null>(null);
  const [metrics, setMetrics] = useState<ModelMetrics | null>(null);
  const [metadata, setMetadata] = useState<AppMetadata | null>(null);
  const [history, setHistory] = useState<PredictionResult[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const loadAll = async () => {
      try {
        const [statsRes, metricsRes, metaRes, histRes] = await Promise.all([
          fetch('/api/dataset-stats'),
          fetch('/api/model-metrics'),
          fetch('/api/metadata'),
          fetch('/api/prediction-history'),
        ]);
        if (!statsRes.ok || !metricsRes.ok || !metaRes.ok || !histRes.ok) {
          throw new Error('Failed to load model artifacts from API.');
        }
        setStats(await statsRes.json());
        setMetrics(await metricsRes.json());
        setMetadata(await metaRes.json());
        setHistory(await histRes.json());
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Unable to connect to API.');
      }
    };
    loadAll();
  }, []);

  useEffect(() => {
    if (lastPrediction && resultRef.current) {
      resultRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [lastPrediction]);

  const refreshHistory = async () => {
    const res = await fetch('/api/prediction-history');
    if (res.ok) setHistory(await res.json());
  };

  const handleNewPrediction = (result: PredictionResult) => {
    setLastPrediction(result);
    setHistory((prev) => [result, ...prev].slice(0, 10));
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] p-4 md:p-8">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold text-slate-900 tracking-tight">
              Indian Crop Yield Prediction
            </h1>
            <p className="text-slate-600 text-sm mt-1">
              Historical agricultural data ({stats?.yearRange ?? '...'}) &bull; Trained scikit-learn model served deterministically
            </p>
          </div>
          <div className="px-4 py-2 bg-white rounded-xl shadow-sm border border-slate-200/80 flex items-center gap-2 self-start md:self-auto">
            <div className="w-2 h-2 bg-emerald-500 rounded-full" />
            <span className="text-xs font-semibold text-slate-700">
              Active Model: {metrics?.bestModel ?? 'Loading...'}
            </span>
          </div>
        </header>

        {loadError && (
          <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-4 flex items-center gap-2 text-sm">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {loadError}
          </div>
        )}

        {/* KPI Cards — 100% computed from real dataset and held-out test set */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            title="Cleaned Records"
            value={stats ? stats.totalRecords.toLocaleString() : '...'}
            subtitle={
              stats
                ? `${stats.uniqueStates} states, ${stats.uniqueCrops} crops (${stats.yearRange})`
                : ''
            }
            icon={<Database className="w-5 h-5" />}
          />
          <StatCard
            title="Median Yield"
            value={stats ? `${stats.medianYield} t/ha` : '...'}
            subtitle={stats ? `Mean: ${stats.avgYield} t/ha (excl. Coconut)` : ''}
            icon={<TrendingUp className="w-5 h-5" />}
          />
          <StatCard
            title="Test Set R² Score"
            value={metrics ? metrics.r2.toFixed(4) : '...'}
            subtitle={
              metrics
                ? `Log-scale R²: ${metrics.r2Log.toFixed(4)} | n=${metrics.testRows.toLocaleString()}`
                : ''
            }
            icon={<Award className="w-5 h-5" />}
          />
          <StatCard
            title="Test MAE / RMSE"
            value={metrics ? `${metrics.mae.toFixed(2)} t/ha` : '...'}
            subtitle={metrics ? `RMSE: ${metrics.rmse.toFixed(2)} t/ha` : ''}
            icon={<Info className="w-5 h-5" />}
          />
        </div>

        {/* Main Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Predictor & Result */}
          <div className="lg:col-span-5 space-y-5">
            {metadata && (
              <PredictionForm metadata={metadata} onPrediction={handleNewPrediction} />
            )}

            {lastPrediction && (
              <div ref={resultRef} className="space-y-4">
                <div className="bg-emerald-700 rounded-2xl p-6 text-white shadow-md">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-emerald-100 text-xs font-bold uppercase tracking-wider">
                      Predicted Yield
                    </span>
                    <CheckCircle2 className="w-5 h-5 text-emerald-200" />
                  </div>
                  <div className="text-4xl font-extrabold tracking-tight">
                    {lastPrediction.expectedYield}{' '}
                    <span className="text-lg font-medium opacity-85">t/ha</span>
                  </div>
                  <p className="text-emerald-100 text-xs mt-2">
                    Typical error band (&plusmn;MAE):{' '}
                    <strong>
                      {lastPrediction.lowerEstimate} – {lastPrediction.upperEstimate} t/ha
                    </strong>{' '}
                    ({lastPrediction.errorSource === 'crop_test_set' ? `${lastPrediction.input.crop} test MAE` : 'overall test MAE'}: &plusmn;{lastPrediction.expectedErrorMae} t/ha)
                  </p>
                  <div className="mt-4 pt-4 border-t border-white/20 grid grid-cols-3 gap-2 text-xs">
                    <div className="bg-white/10 p-2.5 rounded-lg">
                      <p className="opacity-70 uppercase text-[10px] font-bold">Crop</p>
                      <p className="font-semibold truncate">{lastPrediction.input.crop}</p>
                    </div>
                    <div className="bg-white/10 p-2.5 rounded-lg">
                      <p className="opacity-70 uppercase text-[10px] font-bold">State</p>
                      <p className="font-semibold truncate">{lastPrediction.input.state}</p>
                    </div>
                    <div className="bg-white/10 p-2.5 rounded-lg">
                      <p className="opacity-70 uppercase text-[10px] font-bold">Season</p>
                      <p className="font-semibold truncate">{lastPrediction.input.season}</p>
                    </div>
                  </div>
                </div>

                {lastPrediction.insight && (
                  <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200/80">
                    <div className="flex items-center gap-2 mb-2">
                      <Info className="w-4 h-4 text-blue-600" />
                      <h3 className="text-sm font-semibold text-slate-900">
                        Historical Context
                      </h3>
                    </div>
                    <p className="text-slate-600 text-sm leading-relaxed">
                      {lastPrediction.insight}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Real Evaluation Charts */}
          <div className="lg:col-span-7 space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <ChartCard
                title="Model Comparison (Test R²)"
                subtitle={metrics?.validationScheme ?? 'Temporal hold-out split'}
              >
                {metrics && (
                  <AccuracyChart models={metrics.models} bestModel={metrics.bestModel} />
                )}
              </ChartCard>

              <ChartCard
                title="Feature Importance"
                subtitle={`Grouped importances — ${metrics?.bestModel ?? ''}`}
              >
                {metrics && <FeatureImportanceChart data={metrics.featureImportance} />}
              </ChartCard>
            </div>

            <ChartCard
              title="Median Yield by Season"
              subtitle="Computed directly from cleaned Indian agricultural records"
            >
              {stats && <YieldTrendChart data={stats.seasonalTrends} />}
            </ChartCard>

            {/* Prediction History */}
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200/80 p-6">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-emerald-600" />
                  <h2 className="text-base font-semibold text-slate-900">
                    Recent Session Predictions
                  </h2>
                </div>
                <button
                  onClick={refreshHistory}
                  className="text-xs text-emerald-700 font-semibold hover:underline"
                >
                  Refresh
                </button>
              </div>

              {history.length === 0 ? (
                <p className="text-sm text-slate-500 py-4">
                  No predictions in this session yet. Submit the form to run the trained model.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm min-w-[480px]">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] uppercase text-slate-400">
                        <th className="pb-2.5 font-semibold">Time</th>
                        <th className="pb-2.5 font-semibold">Crop</th>
                        <th className="pb-2.5 font-semibold">State</th>
                        <th className="pb-2.5 font-semibold">Season</th>
                        <th className="pb-2.5 font-semibold text-right">Predicted</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {history.map((item, i) => (
                        <tr key={`${item.timestamp}-${i}`} className="hover:bg-slate-50">
                          <td className="py-2.5 text-slate-500">
                            {format(new Date(item.timestamp), 'HH:mm:ss')}
                          </td>
                          <td className="py-2.5 font-semibold text-slate-900">
                            {item.input.crop}
                          </td>
                          <td className="py-2.5 text-slate-600">{item.input.state}</td>
                          <td className="py-2.5 text-slate-600">{item.input.season}</td>
                          <td className="py-2.5 font-bold text-emerald-700 text-right">
                            {item.expectedYield} t/ha
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer note explaining methodology transparently */}
        <footer className="text-xs text-slate-500 border-t border-slate-200 pt-4 pb-6">
          <strong>Methodology Note:</strong> Trained on historical Indian state-level crop data
          ({stats?.rawRecords?.toLocaleString() ?? '...'} raw rows; {stats?.coconutExcluded ?? 0}{' '}
          Coconut rows in nuts/ha and {stats?.outliersRemoved ?? 0} extreme reporting anomalies
          excluded for unit consistency). Production is dropped from features to prevent target
          leakage. History resets on server restart. Not intended for agronomic/financial decisions.
        </footer>
      </div>
    </div>
  );
}

function StatCard({
  title,
  value,
  subtitle,
  icon,
}: {
  title: string;
  value: string;
  subtitle: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200/80">
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
          {title}
        </span>
        <div className="w-8 h-8 bg-emerald-50 rounded-lg flex items-center justify-center text-emerald-600">
          {icon}
        </div>
      </div>
      <div className="text-2xl font-bold text-slate-900">{value}</div>
      {subtitle && <p className="text-xs text-slate-500 mt-1">{subtitle}</p>}
    </div>
  );
}

function ChartCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-white rounded-2xl p-5 shadow-sm border border-slate-200/80">
      <div className="mb-4">
        <h3 className="text-base font-semibold text-slate-900">{title}</h3>
        <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
      </div>
      {children}
    </div>
  );
}
