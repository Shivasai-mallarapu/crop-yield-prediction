import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODEL_EXPORT, predictYieldFromModel } from './modelInference.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const readStats = () => {
  const p1 = path.join(process.cwd(), 'artifacts', 'dataset_stats.json');
  const raw = fs.existsSync(p1)
    ? fs.readFileSync(p1, 'utf-8')
    : fs.readFileSync(path.join(__dirname, '..', '..', 'artifacts', 'dataset_stats.json'), 'utf-8');
  return JSON.parse(raw) as {
    states: string[];
    crops: string[];
    seasons: string[];
    yearRange: string;
    [key: string]: unknown;
  };
};

const readMetrics = () => {
  const p1 = path.join(process.cwd(), 'artifacts', 'model_metrics.json');
  const raw = fs.existsSync(p1)
    ? fs.readFileSync(p1, 'utf-8')
    : fs.readFileSync(path.join(__dirname, '..', '..', 'artifacts', 'model_metrics.json'), 'utf-8');
  return JSON.parse(raw) as Record<string, unknown>;
};

const datasetStats = readStats();
const modelMetrics = readMetrics();

export interface HistoryEntry {
  expectedYield: number;
  lowerEstimate: number;
  upperEstimate: number;
  expectedErrorMae: number;
  errorSource: 'crop_test_set' | 'overall_test_set';
  cropMedianYield: number | null;
  modelName: string;
  unit: string;
  timestamp: string;
  input: {
    state: string;
    crop: string;
    season: string;
    cropYear: number;
    rainfall: number;
    area: number;
    fertilizerPerHa: number;
    pesticidePerHa: number;
  };
  insight: string;
}

export function buildAgronomicInsight(
  crop: string,
  predicted: number,
  cropMedian: number | null,
  rainfall: number,
  stateMedianRainfall: number | undefined
): string {
  const parts: string[] = [];

  if (cropMedian !== null && cropMedian > 0) {
    const pctDiff = ((predicted - cropMedian) / cropMedian) * 100;
    if (pctDiff >= 10) {
      parts.push(
        `Predicted yield is ${pctDiff.toFixed(0)}% above the historical national median for ${crop} (${cropMedian} t/ha).`
      );
    } else if (pctDiff <= -10) {
      parts.push(
        `Predicted yield is ${Math.abs(pctDiff).toFixed(0)}% below the historical national median for ${crop} (${cropMedian} t/ha).`
      );
    } else {
      parts.push(
        `Predicted yield is close to the historical national median for ${crop} (${cropMedian} t/ha).`
      );
    }
  }

  if (stateMedianRainfall && stateMedianRainfall > 0) {
    const rainRatio = rainfall / stateMedianRainfall;
    if (rainRatio < 0.7) {
      parts.push(
        `Entered rainfall (${rainfall} mm) is notably below the state historical median (${stateMedianRainfall} mm); irrigation planning may be relevant.`
      );
    } else if (rainRatio > 1.35) {
      parts.push(
        `Entered rainfall (${rainfall} mm) is notably above the state historical median (${stateMedianRainfall} mm); drainage/excess-moisture risk should be considered.`
      );
    }
  }

  return parts.join(' ');
}

function toFiniteNumber(val: unknown): number | null {
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function createApiApp() {
  const app = express();
  app.use(express.json());

  // Session-local recent history (explicitly resets on server restart / serverless cold start)
  const predictionHistory: HistoryEntry[] = [];

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      modelName: MODEL_EXPORT.modelName,
      rowsTrainedOn: MODEL_EXPORT.trainingInfo.finalRows,
    });
  });

  app.get('/api/metadata', (_req, res) => {
    res.json({
      states: datasetStats.states,
      crops: datasetStats.crops,
      seasons: datasetStats.seasons,
      yearRange: datasetStats.yearRange,
      globalDefaults: MODEL_EXPORT.globalDefaults,
      cropDefaults: MODEL_EXPORT.cropDefaults,
      stateMedianRainfall: MODEL_EXPORT.stateMedianRainfall,
    });
  });

  app.get('/api/model-metrics', (_req, res) => {
    res.json(modelMetrics);
  });

  app.get('/api/dataset-stats', (_req, res) => {
    res.json(datasetStats);
  });

  app.get('/api/prediction-history', (_req, res) => {
    res.json(predictionHistory.slice(-10).reverse());
  });

  app.post('/api/predict', (req, res) => {
    const body = req.body ?? {};
    const state = typeof body.state === 'string' ? body.state.trim() : '';
    const crop = typeof body.crop === 'string' ? body.crop.trim() : '';
    const season = typeof body.season === 'string' ? body.season.trim() : '';
    const rainfall = toFiniteNumber(body.rainfall);
    const area = toFiniteNumber(body.area);
    const cropYear =
      body.cropYear !== undefined ? toFiniteNumber(body.cropYear) : MODEL_EXPORT.globalDefaults.cropYear;
    const fertilizerPerHa =
      body.fertilizerPerHa !== undefined && body.fertilizerPerHa !== ''
        ? toFiniteNumber(body.fertilizerPerHa)
        : undefined;
    const pesticidePerHa =
      body.pesticidePerHa !== undefined && body.pesticidePerHa !== ''
        ? toFiniteNumber(body.pesticidePerHa)
        : undefined;

    if (!state || !crop || !season) {
      return res.status(400).json({ error: 'state, crop, and season are required strings.' });
    }
    if (rainfall === null || rainfall < 0 || rainfall > 10000) {
      return res.status(400).json({ error: 'rainfall must be a number between 0 and 10000 mm.' });
    }
    if (area === null || area <= 0 || area > 50000000) {
      return res.status(400).json({ error: 'area must be a positive number of hectares.' });
    }
    if (cropYear === null || cropYear < 1990 || cropYear > 2035) {
      return res.status(400).json({ error: 'cropYear must be between 1990 and 2035.' });
    }
    if (fertilizerPerHa !== undefined && (fertilizerPerHa === null || fertilizerPerHa < 0 || fertilizerPerHa > 5000)) {
      return res.status(400).json({ error: 'fertilizerPerHa must be between 0 and 5000 kg/ha.' });
    }
    if (pesticidePerHa !== undefined && (pesticidePerHa === null || pesticidePerHa < 0 || pesticidePerHa > 100)) {
      return res.status(400).json({ error: 'pesticidePerHa must be between 0 and 100 kg/ha.' });
    }

    const pred = predictYieldFromModel({
      state,
      crop,
      season,
      cropYear,
      annualRainfall: rainfall,
      area,
      fertilizerPerHa: fertilizerPerHa ?? undefined,
      pesticidePerHa: pesticidePerHa ?? undefined,
    });

    const insight = buildAgronomicInsight(
      crop,
      pred.predictedYield,
      pred.cropMedianYield,
      rainfall,
      MODEL_EXPORT.stateMedianRainfall[state]
    );

    const entry: HistoryEntry = {
      expectedYield: pred.predictedYield,
      lowerEstimate: pred.lowerEstimate,
      upperEstimate: pred.upperEstimate,
      expectedErrorMae: pred.expectedErrorMae,
      errorSource: pred.errorSource,
      cropMedianYield: pred.cropMedianYield,
      modelName: pred.modelName,
      unit: pred.unit,
      timestamp: new Date().toISOString(),
      input: {
        state,
        crop,
        season,
        cropYear: pred.usedDefaults.cropYear,
        rainfall,
        area,
        fertilizerPerHa: pred.usedDefaults.fertilizerPerHa,
        pesticidePerHa: pred.usedDefaults.pesticidePerHa,
      },
      insight,
    };

    predictionHistory.push(entry);
    res.json(entry);
  });

  return app;
}
