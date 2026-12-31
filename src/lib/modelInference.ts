import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadJsonArtifact<T>(filename: string): T {
  const candidates = [
    path.resolve(process.cwd(), 'artifacts', filename),
    path.resolve(__dirname, '..', '..', 'artifacts', filename),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return JSON.parse(fs.readFileSync(candidate, 'utf-8')) as T;
    }
  }
  throw new Error(`Artifact not found: ${filename} (searched: ${candidates.join(', ')})`);
}

const modelExportData = loadJsonArtifact<ModelExport>('model_export.json');

export interface SerializedTree {
  children_left: number[];
  children_right: number[];
  feature: number[];
  threshold: number[];
  value: number[];
}

export interface CropDefault {
  fertilizerPerHa: number;
  pesticidePerHa: number;
  rainfall: number;
  area: number;
  medianYield: number;
  recordCount: number;
  seasons: string[];
}

export interface ModelExport {
  modelName: string;
  targetTransform: 'log1p' | 'none';
  targetUnit: string;
  numericFeatures: string[];
  categoricalFeatures: string[];
  categories: Record<string, string[]>;
  model:
    | {
        type: 'gradient_boosting';
        learningRate: number;
        initValue: number;
        trees: SerializedTree[];
      }
    | {
        type: 'random_forest';
        trees: SerializedTree[];
      };
  metrics: {
    r2: number;
    r2Log: number;
    mae: number;
    rmse: number;
  };
  perCropError: Record<string, { mae: number; rmse: number; testCount: number }>;
  cropDefaults: Record<string, CropDefault>;
  stateMedianRainfall: Record<string, number>;
  globalDefaults: {
    cropYear: number;
    annualRainfall: number;
    fertilizerPerHa: number;
    pesticidePerHa: number;
    area: number;
  };
  trainingInfo: {
    testStartYear: number;
    finalRows: number;
    yearRange: string;
  };
}

export interface InferenceRequest {
  state: string;
  crop: string;
  season: string;
  cropYear?: number;
  annualRainfall: number;
  area: number;
  fertilizerPerHa?: number;
  pesticidePerHa?: number;
}

export interface InferenceResponse {
  predictedYield: number;
  expectedErrorMae: number;
  lowerEstimate: number;
  upperEstimate: number;
  unit: string;
  modelName: string;
  errorSource: 'crop_test_set' | 'overall_test_set';
  cropMedianYield: number | null;
  usedDefaults: {
    cropYear: number;
    fertilizerPerHa: number;
    pesticidePerHa: number;
  };
}

export const MODEL_EXPORT = modelExportData as unknown as ModelExport;

// Precompute feature index maps for fast O(depth) tree evaluation
const CAT_OFFSET: Record<string, number> = {};
const CAT_INDEX: Record<string, Map<string, number>> = {};

let offset = MODEL_EXPORT.numericFeatures.length;
for (const col of MODEL_EXPORT.categoricalFeatures) {
  CAT_OFFSET[col] = offset;
  const map = new Map<string, number>();
  const cats = MODEL_EXPORT.categories[col] || [];
  cats.forEach((cat, idx) => map.set(cat, idx));
  CAT_INDEX[col] = map;
  offset += cats.length;
}
const TOTAL_FEATURES = offset;

function evalTree(tree: SerializedTree, x: Float64Array): number {
  let node = 0;
  while (tree.children_left[node] !== -1) {
    const featIdx = tree.feature[node];
    if (x[featIdx] <= tree.threshold[node]) {
      node = tree.children_left[node];
    } else {
      node = tree.children_right[node];
    }
  }
  return tree.value[node];
}

function buildFeatureVector(req: InferenceRequest): {
  vector: Float64Array;
  cropYear: number;
  fertilizerPerHa: number;
  pesticidePerHa: number;
} {
  const cropDef = MODEL_EXPORT.cropDefaults[req.crop];
  const cropYear = req.cropYear ?? MODEL_EXPORT.globalDefaults.cropYear;
  const fertilizerPerHa =
    req.fertilizerPerHa ?? cropDef?.fertilizerPerHa ?? MODEL_EXPORT.globalDefaults.fertilizerPerHa;
  const pesticidePerHa =
    req.pesticidePerHa ?? cropDef?.pesticidePerHa ?? MODEL_EXPORT.globalDefaults.pesticidePerHa;

  const x = new Float64Array(TOTAL_FEATURES);

  // Numeric features in exact order used by sklearn ColumnTransformer
  const numMap: Record<string, number> = {
    Crop_Year: cropYear,
    Annual_Rainfall: req.annualRainfall,
    log_area: Math.log1p(Math.max(0, req.area)),
    fertilizer_per_ha: Math.max(0, fertilizerPerHa),
    pesticide_per_ha: Math.max(0, pesticidePerHa),
  };

  MODEL_EXPORT.numericFeatures.forEach((name, idx) => {
    x[idx] = numMap[name] ?? 0;
  });

  // OneHot-encoded categorical features (unknown categories remain all 0s, matching handle_unknown='ignore')
  const catValues: Record<string, string> = {
    State: req.state.trim(),
    Crop: req.crop.trim(),
    Season: req.season.trim(),
  };

  for (const col of MODEL_EXPORT.categoricalFeatures) {
    const val = catValues[col];
    const idx = CAT_INDEX[col]?.get(val);
    if (idx !== undefined) {
      x[CAT_OFFSET[col] + idx] = 1;
    }
  }

  return { vector: x, cropYear, fertilizerPerHa, pesticidePerHa };
}

export function predictYieldFromModel(req: InferenceRequest): InferenceResponse {
  const { vector, cropYear, fertilizerPerHa, pesticidePerHa } = buildFeatureVector(req);

  let rawPred = 0;
  if (MODEL_EXPORT.model.type === 'gradient_boosting') {
    rawPred = MODEL_EXPORT.model.initValue;
    const lr = MODEL_EXPORT.model.learningRate;
    for (const tree of MODEL_EXPORT.model.trees) {
      rawPred += lr * evalTree(tree, vector);
    }
  } else {
    const trees = MODEL_EXPORT.model.trees;
    let sum = 0;
    for (const tree of trees) {
      sum += evalTree(tree, vector);
    }
    rawPred = trees.length > 0 ? sum / trees.length : 0;
  }

  const predicted =
    MODEL_EXPORT.targetTransform === 'log1p'
      ? Math.max(0, Math.expm1(rawPred))
      : Math.max(0, rawPred);

  const cropErr = MODEL_EXPORT.perCropError[req.crop.trim()];
  const expectedErrorMae =
    cropErr && cropErr.testCount >= 5 ? cropErr.mae : MODEL_EXPORT.metrics.mae;
  const errorSource =
    cropErr && cropErr.testCount >= 5 ? 'crop_test_set' : 'overall_test_set';

  const cropDef = MODEL_EXPORT.cropDefaults[req.crop.trim()];

  return {
    predictedYield: Number(predicted.toFixed(3)),
    expectedErrorMae: Number(expectedErrorMae.toFixed(3)),
    lowerEstimate: Number(Math.max(0, predicted - expectedErrorMae).toFixed(3)),
    upperEstimate: Number((predicted + expectedErrorMae).toFixed(3)),
    unit: MODEL_EXPORT.targetUnit,
    modelName: MODEL_EXPORT.modelName,
    errorSource,
    cropMedianYield: cropDef ? cropDef.medianYield : null,
    usedDefaults: {
      cropYear,
      fertilizerPerHa: Number(fertilizerPerHa.toFixed(2)),
      pesticidePerHa: Number(pesticidePerHa.toFixed(4)),
    },
  };
}
