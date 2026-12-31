"""Unit tests verifying data cleaning, leakage prevention, and model artifacts."""

import json
import pickle
from pathlib import Path

import numpy as np
import pandas as pd

import train_model

ROOT = Path(__file__).resolve().parent.parent
ARTIFACTS = ROOT / "artifacts"


def test_clean_and_engineer_excludes_coconut_and_strips_whitespace():
    raw = pd.read_csv(ROOT / "data" / "crop_yield.csv")
    cleaned, summary = train_model.clean_and_engineer(raw)

    assert "Coconut" not in cleaned["Crop"].values
    assert summary["coconutExcluded"] > 0
    assert (cleaned["Crop"] == cleaned["Crop"].str.strip()).all()
    assert (cleaned["Season"] == cleaned["Season"].str.strip()).all()
    assert (cleaned["Area"] > 0).all()
    assert (cleaned["Yield"] > 0).all()
    assert "fertilizer_per_ha" in cleaned.columns
    assert "pesticide_per_ha" in cleaned.columns
    assert "log_area" in cleaned.columns


def test_production_column_excluded_from_model_features():
    assert "Production" not in train_model.ALL_FEATURES
    assert "Yield" not in train_model.ALL_FEATURES


def test_artifacts_exist_and_beat_baseline():
    metrics_path = ARTIFACTS / "model_metrics.json"
    export_path = ARTIFACTS / "model_export.json"
    stats_path = ARTIFACTS / "dataset_stats.json"
    bundle_path = ARTIFACTS / "model_bundle.pkl"

    assert metrics_path.exists()
    assert export_path.exists()
    assert stats_path.exists()

    metrics = json.loads(metrics_path.read_text(encoding="utf-8"))
    by_name = {m["name"]: m for m in metrics["models"]}

    assert "Median Baseline" in by_name
    best_name = metrics["bestModel"]
    assert by_name[best_name]["test"]["r2"] > by_name["Median Baseline"]["test"]["r2"]
    assert by_name[best_name]["test"]["mae"] < by_name["Median Baseline"]["test"]["mae"]
    assert metrics["trainRows"] > 10000
    assert metrics["testRows"] > 1000


def test_saved_sklearn_bundle_predicts_positive_finite_values():
    bundle_path = ARTIFACTS / "model_bundle.pkl"
    if not bundle_path.exists():
        import pytest
        pytest.skip("model_bundle.pkl is gitignored; run python train_model.py to regenerate.")
    with open(bundle_path, "rb") as f:
        bundle = pickle.load(f)

    samples = json.loads((ARTIFACTS / "parity_samples.json").read_text(encoding="utf-8"))
    assert len(samples) >= 20

    rows = []
    for s in samples[:10]:
        inp = s["input"]
        rows.append(
            {
                "State": inp["state"],
                "Crop": inp["crop"],
                "Season": inp["season"],
                "Crop_Year": inp["cropYear"],
                "Annual_Rainfall": inp["annualRainfall"],
                "log_area": np.log1p(inp["area"]),
                "fertilizer_per_ha": inp["fertilizerPerHa"],
                "pesticide_per_ha": inp["pesticidePerHa"],
            }
        )
    df_in = pd.DataFrame(rows)
    preds = np.maximum(0.0, np.expm1(bundle["pipeline"].predict(df_in)))

    assert np.all(np.isfinite(preds))
    assert np.all(preds >= 0)
    for pred, s in zip(preds, samples[:10]):
        assert abs(float(pred) - float(s["sklearnPrediction"])) < 1e-4
