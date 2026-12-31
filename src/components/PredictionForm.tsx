import React, { useEffect, useState } from 'react';
import { AppMetadata, PredictionInput, PredictionResult } from '../types';
import {
  Sprout,
  CloudRain,
  Map,
  Loader2,
  FlaskConical,
  AlertCircle,
  Calendar,
  Bug,
} from 'lucide-react';

interface PredictionFormProps {
  metadata: AppMetadata;
  onPrediction: (result: PredictionResult) => void;
}

export default function PredictionForm({ metadata, onPrediction }: PredictionFormProps) {
  const initialCrop = metadata.crops.includes('Rice') ? 'Rice' : metadata.crops[0];
  const initialState = metadata.states.includes('Telangana')
    ? 'Telangana'
    : metadata.states[0];
  const initialCropDefaults = metadata.cropDefaults[initialCrop];

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formData, setFormData] = useState<PredictionInput>({
    state: initialState,
    crop: initialCrop,
    season: initialCropDefaults?.seasons?.[0] ?? metadata.seasons[0],
    cropYear: metadata.globalDefaults.cropYear,
    rainfall:
      metadata.stateMedianRainfall[initialState] ??
      initialCropDefaults?.rainfall ??
      metadata.globalDefaults.annualRainfall,
    area: initialCropDefaults?.area ?? metadata.globalDefaults.area,
    fertilizerPerHa:
      initialCropDefaults?.fertilizerPerHa ?? metadata.globalDefaults.fertilizerPerHa,
    pesticidePerHa:
      initialCropDefaults?.pesticidePerHa ?? metadata.globalDefaults.pesticidePerHa,
  });

  // Update recommended defaults when the user picks a different crop
  useEffect(() => {
    const def = metadata.cropDefaults[formData.crop];
    if (!def) return;
    setFormData((prev) => ({
      ...prev,
      season: def.seasons.includes(prev.season) ? prev.season : def.seasons[0],
      fertilizerPerHa: def.fertilizerPerHa,
      pesticidePerHa: def.pesticidePerHa,
      area: def.area,
    }));
  }, [formData.crop, metadata.cropDefaults]);

  const handleStateChange = (newState: string) => {
    const stateRain = metadata.stateMedianRainfall[newState];
    setFormData((prev) => ({
      ...prev,
      state: newState,
      rainfall: stateRain ?? prev.rainfall,
    }));
  };

  const validate = () => {
    if (formData.area <= 0) {
      setError('Area must be greater than 0 hectares.');
      return false;
    }
    if (formData.rainfall < 0 || formData.rainfall > 10000) {
      setError('Annual rainfall must be between 0 and 10,000 mm.');
      return false;
    }
    if (formData.fertilizerPerHa < 0 || formData.pesticidePerHa < 0) {
      setError('Fertilizer and pesticide rates cannot be negative.');
      return false;
    }
    setError(null);
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    setLoading(true);
    try {
      const response = await fetch('/api/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error || 'Failed to compute prediction.');
      }

      onPrediction(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Prediction request failed.');
    } finally {
      setLoading(false);
    }
  };

  const availableSeasons =
    metadata.cropDefaults[formData.crop]?.seasons ?? metadata.seasons;

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-200/80 p-6">
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-2">
          <Sprout className="w-5 h-5 text-emerald-600" />
          <h2 className="text-lg font-semibold text-slate-900">Yield Predictor</h2>
        </div>
        <span className="text-[11px] font-medium text-slate-500">Defaults = historical medians</span>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              State
            </label>
            <select
              className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none text-sm font-medium"
              value={formData.state}
              onChange={(e) => handleStateChange(e.target.value)}
            >
              {metadata.states.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Crop ({metadata.crops.length} modeled)
            </label>
            <select
              className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none text-sm font-medium"
              value={formData.crop}
              onChange={(e) => setFormData({ ...formData, crop: e.target.value })}
            >
              {metadata.crops.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Season
            </label>
            <select
              className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none text-sm font-medium"
              value={formData.season}
              onChange={(e) => setFormData({ ...formData, season: e.target.value })}
            >
              {availableSeasons.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Crop Year
            </label>
            <div className="relative">
              <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="number"
                min={1997}
                max={2035}
                className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none text-sm font-medium"
                value={formData.cropYear}
                onChange={(e) =>
                  setFormData({ ...formData, cropYear: Number(e.target.value) })
                }
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Annual Rainfall (mm)
            </label>
            <div className="relative">
              <CloudRain className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="number"
                step="0.1"
                className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none text-sm font-medium"
                value={formData.rainfall}
                onChange={(e) =>
                  setFormData({ ...formData, rainfall: Number(e.target.value) })
                }
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Area (Hectares)
            </label>
            <div className="relative">
              <Map className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="number"
                step="0.1"
                className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none text-sm font-medium"
                value={formData.area}
                onChange={(e) => setFormData({ ...formData, area: Number(e.target.value) })}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Fertilizer (kg/ha)
            </label>
            <div className="relative">
              <FlaskConical className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="number"
                step="0.1"
                className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none text-sm font-medium"
                value={formData.fertilizerPerHa}
                onChange={(e) =>
                  setFormData({ ...formData, fertilizerPerHa: Number(e.target.value) })
                }
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Pesticide (kg/ha)
            </label>
            <div className="relative">
              <Bug className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="number"
                step="0.01"
                className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 outline-none text-sm font-medium"
                value={formData.pesticidePerHa}
                onChange={(e) =>
                  setFormData({ ...formData, pesticidePerHa: Number(e.target.value) })
                }
              />
            </div>
          </div>
        </div>

        {error && (
          <div className="flex items-center gap-2 text-red-700 text-xs font-semibold bg-red-50 p-3 rounded-xl border border-red-200">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-3.5 rounded-xl shadow-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Predict Yield (t/ha)'}
        </button>
      </form>
    </div>
  );
}
