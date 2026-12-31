export interface PredictionInput {
  state: string;
  crop: string;
  season: string;
  cropYear: number;
  rainfall: number;
  area: number;
  fertilizerPerHa: number;
  pesticidePerHa: number;
}

export interface PredictionResult {
  expectedYield: number;
  lowerEstimate: number;
  upperEstimate: number;
  expectedErrorMae: number;
  errorSource: 'crop_test_set' | 'overall_test_set';
  cropMedianYield: number | null;
  modelName: string;
  unit: string;
  timestamp: string;
  input: PredictionInput;
  insight: string;
}

export interface ModelComparisonRow {
  name: string;
  kind: string;
  cvR2LogMean: number;
  cvR2LogStd: number;
  cvMaeLogMean: number;
  r2: number;
  mae: number;
  rmse: number;
  test: {
    r2: number;
    r2Log: number;
    mae: number;
    rmse: number;
  };
}

export interface FeatureImportanceItem {
  feature: string;
  importance: number;
}

export interface CleaningSummary {
  rawRows: number;
  afterDedup: number;
  coconutExcluded: number;
  outliersRemoved: number;
  finalRows: number;
  droppedLeakageColumns: string[];
  yearMin: number;
  yearMax: number;
  uniqueStates: number;
  uniqueCrops: number;
  uniqueSeasons: number;
}

export interface ModelMetrics {
  bestModel: string;
  r2: number;
  r2Log: number;
  mae: number;
  rmse: number;
  targetUnit: string;
  validationScheme: string;
  trainRows: number;
  testRows: number;
  models: ModelComparisonRow[];
  featureImportance: FeatureImportanceItem[];
  cleaningSummary: CleaningSummary;
}

export interface DatasetStats {
  totalRecords: number;
  rawRecords: number;
  avgYield: number;
  medianYield: number;
  uniqueStates: number;
  uniqueCrops: number;
  yearRange: string;
  coconutExcluded: number;
  outliersRemoved: number;
  topCrops: { crop: string; avgYield: number; medianYield: number; records: number }[];
  seasonalTrends: { season: string; avgYield: number; medianYield: number; records: number }[];
  yearlyTrends: { year: number; avgYield: number; medianYield: number; records: number }[];
  states: string[];
  crops: string[];
  seasons: string[];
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

export interface AppMetadata {
  states: string[];
  crops: string[];
  seasons: string[];
  yearRange: string;
  globalDefaults: {
    cropYear: number;
    annualRainfall: number;
    fertilizerPerHa: number;
    pesticidePerHa: number;
    area: number;
  };
  cropDefaults: Record<string, CropDefault>;
  stateMedianRainfall: Record<string, number>;
}
