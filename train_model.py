"""Train, evaluate, export, and visualize crop yield prediction models.

Uses the real historical Indian States Agricultural Crop Yield dataset
(1997-2020) stored in data/crop_yield.csv, with an optional --mysql flag.

Key engineering choices:
- Cleans trailing whitespace in categorical columns.
- Excludes Coconut (reported in nuts/ha rather than tonnes/ha) to keep target
  units consistent across all modeled crops.
- Drops Production from features to prevent target leakage (Yield ~ Production / Area).
- Engineers per-hectare input features (fertilizer_per_ha, pesticide_per_ha, log_area).
- Evaluates with a temporal hold-out split (train <= 2016, test 2017-2020) plus
  5-fold cross-validation on the training set.
- Exports both the scikit-learn pipeline (artifacts/model_bundle.pkl) and a
  compact JSON tree-ensemble export (artifacts/model_export.json) so the
  Node.js/Vercel API runs exact deterministic inference matching scikit-learn.
"""

from __future__ import annotations

import argparse
import json
import os
import pickle
from pathlib import Path
from typing import Any

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import seaborn as sns
from sklearn.compose import ColumnTransformer
from sklearn.dummy import DummyRegressor
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import KFold, cross_validate
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.tree import DecisionTreeRegressor

ROOT = Path(__file__).resolve().parent
DATA_PATH = ROOT / "data" / "crop_yield.csv"
ARTIFACTS_DIR = ROOT / "artifacts"
FIGURES_DIR = ROOT / "reports" / "figures"

CATEGORICAL_FEATURES = ["State", "Crop", "Season"]
NUMERIC_FEATURES = [
    "Crop_Year",
    "Annual_Rainfall",
    "log_area",
    "fertilizer_per_ha",
    "pesticide_per_ha",
]
ALL_FEATURES = CATEGORICAL_FEATURES + NUMERIC_FEATURES
TEST_START_YEAR = 2017
RANDOM_STATE = 42


def load_data(use_mysql: bool = False) -> pd.DataFrame:
    """Load real agricultural dataset from CSV (default) or MySQL."""
    if use_mysql:
        import mysql.connector

        conn = mysql.connector.connect(
            host=os.environ.get("MYSQL_HOST", "localhost"),
            user=os.environ.get("MYSQL_USER", "root"),
            password=os.environ.get("MYSQL_PASSWORD", ""),
            database=os.environ.get("MYSQL_DATABASE", "agriculture"),
        )
        try:
            return pd.read_sql("SELECT * FROM crop_yield_data", conn)
        finally:
            conn.close()

    if not DATA_PATH.exists():
        raise FileNotFoundError(
            f"Dataset not found at {DATA_PATH}. See data/README.md for source details."
        )
    return pd.read_csv(DATA_PATH)


def clean_and_engineer(raw_df: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Clean raw records, remove unit mismatches & leakage, engineer features."""
    df = raw_df.copy()
    initial_rows = len(df)

    for col in CATEGORICAL_FEATURES:
        df[col] = df[col].astype(str).str.strip()

    df = df.drop_duplicates()
    after_dedup = len(df)

    # Remove rows with missing required fields or non-positive Area/Yield
    req_cols = ["State", "Crop", "Season", "Crop_Year", "Area", "Annual_Rainfall", "Fertilizer", "Pesticide", "Yield"]
    df = df.dropna(subset=req_cols)
    df = df[(df["Area"] > 0) & (df["Yield"] > 0)].copy()

    # Coconut is reported in nuts/hectare (median ~8,486) while all other crops
    # are in tonnes/hectare (median ~1.0). Exclude so target units stay consistent.
    coconut_rows = int((df["Crop"] == "Coconut").sum())
    df = df[df["Crop"] != "Coconut"].copy()

    # Flag and remove extreme per-crop reporting anomalies (> 10x median AND > Q3 + 5*IQR)
    # Only applies to obvious unit/decimal glitches (e.g., Maize yield 989.87 when median is 1.96).
    outlier_mask = pd.Series(False, index=df.index)
    for crop, grp in df.groupby("Crop"):
        if len(grp) < 10:
            continue
        q1 = grp["Yield"].quantile(0.25)
        q3 = grp["Yield"].quantile(0.75)
        iqr = q3 - q1
        med = grp["Yield"].median()
        upper = max(q3 + 5.0 * iqr, med * 10.0)
        outlier_mask.loc[grp.index] = grp["Yield"] > upper

    outliers_removed = int(outlier_mask.sum())
    df = df[~outlier_mask].copy()

    # Feature engineering (strictly excluding Production to avoid target leakage)
    df["log_area"] = np.log1p(df["Area"].astype(float))
    df["fertilizer_per_ha"] = df["Fertilizer"].astype(float) / df["Area"].astype(float)
    df["pesticide_per_ha"] = df["Pesticide"].astype(float) / df["Area"].astype(float)
    df["Crop_Year"] = df["Crop_Year"].astype(int)

    # Cap rare extreme per-hectare input ratios at the 99.5th percentile
    for col in ("fertilizer_per_ha", "pesticide_per_ha"):
        cap = float(df[col].quantile(0.995))
        df[col] = df[col].clip(lower=0.0, upper=cap)

    cleaning_summary = {
        "rawRows": int(initial_rows),
        "afterDedup": int(after_dedup),
        "coconutExcluded": coconut_rows,
        "outliersRemoved": outliers_removed,
        "finalRows": int(len(df)),
        "droppedLeakageColumns": ["Production"],
        "yearMin": int(df["Crop_Year"].min()),
        "yearMax": int(df["Crop_Year"].max()),
        "uniqueStates": int(df["State"].nunique()),
        "uniqueCrops": int(df["Crop"].nunique()),
        "uniqueSeasons": int(df["Season"].nunique()),
    }
    return df, cleaning_summary


def build_preprocessor(scale_numeric: bool = False) -> ColumnTransformer:
    num_transformer: Any = StandardScaler() if scale_numeric else "passthrough"
    return ColumnTransformer(
        transformers=[
            ("num", num_transformer, NUMERIC_FEATURES),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False), CATEGORICAL_FEATURES),
        ]
    )


def evaluate_predictions(y_true_orig: np.ndarray, y_pred_orig: np.ndarray) -> dict[str, float]:
    y_pred_orig = np.maximum(0.0, y_pred_orig)
    r2 = float(r2_score(y_true_orig, y_pred_orig))
    mae = float(mean_absolute_error(y_true_orig, y_pred_orig))
    rmse = float(np.sqrt(mean_squared_error(y_true_orig, y_pred_orig)))
    # Also compute log-scale R² (captures relative accuracy across rice/pulses/sugarcane)
    r2_log = float(r2_score(np.log1p(y_true_orig), np.log1p(y_pred_orig)))
    return {
        "r2": round(r2, 4),
        "r2Log": round(r2_log, 4),
        "mae": round(mae, 4),
        "rmse": round(rmse, 4),
    }


def export_tree_to_dict(tree_) -> dict[str, Any]:
    """Serialize a fitted sklearn DecisionTreeRegressor internal tree_ structure."""
    return {
        "children_left": tree_.children_left.tolist(),
        "children_right": tree_.children_right.tolist(),
        "feature": tree_.feature.tolist(),
        "threshold": [round(float(x), 8) for x in tree_.threshold],
        "value": [round(float(x), 8) for x in tree_.value.reshape(-1)],
    }


def export_model_json(
    pipeline: Pipeline,
    model_name: str,
    model_kind: str,
    df: pd.DataFrame,
    best_metrics: dict[str, Any],
    cleaning_summary: dict[str, Any],
    per_crop_error: dict[str, dict[str, float]],
) -> dict[str, Any]:
    """Export fitted tree ensemble + exact OneHot encoding metadata for TS/Node inference."""
    preprocessor: ColumnTransformer = pipeline.named_steps["preprocessor"]
    ohe: OneHotEncoder = preprocessor.named_transformers_["cat"]
    reg = pipeline.named_steps["regressor"]

    categories = {col: [str(v) for v in cats] for col, cats in zip(CATEGORICAL_FEATURES, ohe.categories_)}

    if model_kind == "gbr":
        init_val = float(reg.init_.constant_.reshape(-1)[0])
        trees = [export_tree_to_dict(est[0].tree_) for est in reg.estimators_]
        model_params = {
            "type": "gradient_boosting",
            "learningRate": float(reg.learning_rate),
            "initValue": round(init_val, 8),
            "trees": trees,
        }
    elif model_kind == "rf":
        trees = [export_tree_to_dict(est.tree_) for est in reg.estimators_]
        model_params = {
            "type": "random_forest",
            "trees": trees,
        }
    else:
        raise ValueError(f"Unsupported export kind: {model_kind}")

    # Compute real per-crop and per-state median defaults for the UI
    crop_defaults = {}
    for crop, grp in df.groupby("Crop"):
        crop_defaults[str(crop)] = {
            "fertilizerPerHa": round(float(grp["fertilizer_per_ha"].median()), 2),
            "pesticidePerHa": round(float(grp["pesticide_per_ha"].median()), 4),
            "rainfall": round(float(grp["Annual_Rainfall"].median()), 1),
            "area": round(float(grp["Area"].median()), 1),
            "medianYield": round(float(grp["Yield"].median()), 2),
            "recordCount": int(len(grp)),
            "seasons": sorted(grp["Season"].unique().tolist()),
        }

    state_rainfall = {
        str(state): round(float(grp["Annual_Rainfall"].median()), 1)
        for state, grp in df.groupby("State")
    }

    return {
        "modelName": model_name,
        "targetTransform": "log1p",
        "targetUnit": "tonnes/hectare",
        "numericFeatures": NUMERIC_FEATURES,
        "categoricalFeatures": CATEGORICAL_FEATURES,
        "categories": categories,
        "model": model_params,
        "metrics": best_metrics,
        "perCropError": per_crop_error,
        "cropDefaults": crop_defaults,
        "stateMedianRainfall": state_rainfall,
        "globalDefaults": {
            "cropYear": int(df["Crop_Year"].max()),
            "annualRainfall": round(float(df["Annual_Rainfall"].median()), 1),
            "fertilizerPerHa": round(float(df["fertilizer_per_ha"].median()), 2),
            "pesticidePerHa": round(float(df["pesticide_per_ha"].median()), 4),
            "area": round(float(df["Area"].median()), 1),
        },
        "trainingInfo": {
            "testStartYear": TEST_START_YEAR,
            "finalRows": cleaning_summary["finalRows"],
            "yearRange": f"{cleaning_summary['yearMin']}-{cleaning_summary['yearMax']}",
        },
    }


def compute_grouped_feature_importance(pipeline: Pipeline) -> list[dict[str, Any]]:
    """Aggregate OneHot feature importances back into human-readable groups."""
    preprocessor: ColumnTransformer = pipeline.named_steps["preprocessor"]
    reg = pipeline.named_steps["regressor"]
    if not hasattr(reg, "feature_importances_"):
        return []

    ohe: OneHotEncoder = preprocessor.named_transformers_["cat"]
    raw_names = list(NUMERIC_FEATURES)
    for col, cats in zip(CATEGORICAL_FEATURES, ohe.categories_):
        raw_names.extend([f"{col}::{c}" for c in cats])

    importances = reg.feature_importances_
    grouped: dict[str, float] = {}
    label_map = {
        "Crop_Year": "Crop Year",
        "Annual_Rainfall": "Annual Rainfall",
        "log_area": "Cultivated Area (log)",
        "fertilizer_per_ha": "Fertilizer / ha",
        "pesticide_per_ha": "Pesticide / ha",
        "State": "State",
        "Crop": "Crop Type",
        "Season": "Season",
    }
    for name, val in zip(raw_names, importances):
        key = name.split("::")[0] if "::" in name else name
        pretty = label_map.get(key, key)
        grouped[pretty] = grouped.get(pretty, 0.0) + float(val)

    total = sum(grouped.values()) or 1.0
    result = [
        {"feature": k, "importance": round(v / total, 4)}
        for k, v in sorted(grouped.items(), key=lambda x: -x[1])
    ]
    return result


def build_dataset_stats(df: pd.DataFrame, cleaning_summary: dict[str, Any]) -> dict[str, Any]:
    """Compute real summary statistics from the cleaned dataset for the dashboard."""
    top_crops_df = (
        df.groupby("Crop")["Yield"]
        .agg(["count", "median", "mean"])
        .reset_index()
        .sort_values("median", ascending=False)
        .head(12)
    )
    top_crops = [
        {
            "crop": str(row["Crop"]),
            "avgYield": round(float(row["mean"]), 2),
            "medianYield": round(float(row["median"]), 2),
            "records": int(row["count"]),
        }
        for _, row in top_crops_df.iterrows()
    ]

    seasonal_order = ["Kharif", "Rabi", "Summer", "Autumn", "Winter", "Whole Year"]
    seasonal_trends = []
    for season in seasonal_order:
        sub = df[df["Season"] == season]
        if len(sub) == 0:
            continue
        seasonal_trends.append(
            {
                "season": season,
                "avgYield": round(float(sub["Yield"].mean()), 2),
                "medianYield": round(float(sub["Yield"].median()), 2),
                "records": int(len(sub)),
            }
        )

    yearly_trends = [
        {
            "year": int(year),
            "avgYield": round(float(grp["Yield"].mean()), 2),
            "medianYield": round(float(grp["Yield"].median()), 2),
            "records": int(len(grp)),
        }
        for year, grp in df.groupby("Crop_Year")
    ]

    return {
        "totalRecords": int(len(df)),
        "rawRecords": cleaning_summary["rawRows"],
        "avgYield": round(float(df["Yield"].mean()), 2),
        "medianYield": round(float(df["Yield"].median()), 2),
        "uniqueStates": cleaning_summary["uniqueStates"],
        "uniqueCrops": cleaning_summary["uniqueCrops"],
        "yearRange": f"{cleaning_summary['yearMin']}-{cleaning_summary['yearMax']}",
        "coconutExcluded": cleaning_summary["coconutExcluded"],
        "outliersRemoved": cleaning_summary["outliersRemoved"],
        "topCrops": top_crops,
        "seasonalTrends": seasonal_trends,
        "yearlyTrends": yearly_trends,
        "states": sorted(df["State"].unique().tolist()),
        "crops": sorted(df["Crop"].unique().tolist()),
        "seasons": sorted(df["Season"].unique().tolist()),
    }


def generate_figures(
    df: pd.DataFrame,
    comparison: list[dict[str, Any]],
    feature_importance: list[dict[str, Any]],
    y_test: np.ndarray,
    y_pred: np.ndarray,
    best_model_name: str,
) -> None:
    """Save clean publication-style PNG figures for README and interview review."""
    FIGURES_DIR.mkdir(parents=True, exist_ok=True)
    sns.set_theme(style="whitegrid", palette="muted")

    # 1. Model Comparison (R² and MAE)
    fig, axes = plt.subplots(1, 2, figsize=(11, 4.4))
    names = [m["name"] for m in comparison]
    r2_vals = [m["test"]["r2"] for m in comparison]
    mae_vals = [m["test"]["mae"] for m in comparison]

    colors = ["#059669" if n == best_model_name else "#64748b" for n in names]
    axes[0].barh(names, r2_vals, color=colors)
    axes[0].set_title(f"Test Set R² Score (Years {TEST_START_YEAR}-2020)")
    axes[0].set_xlabel("R² (Higher is Better)")
    axes[0].set_xlim(min(0, min(r2_vals) - 0.1), 1.05)
    for i, v in enumerate(r2_vals):
        axes[0].text(v + 0.015, i, f"{v:.3f}", va="center", fontsize=9)

    axes[1].barh(names, mae_vals, color=colors)
    axes[1].set_title(f"Test Set MAE (tonnes/hectare)")
    axes[1].set_xlabel("MAE (Lower is Better)")
    for i, v in enumerate(mae_vals):
        axes[1].text(v + 0.03, i, f"{v:.2f}", va="center", fontsize=9)

    fig.tight_layout()
    fig.savefig(FIGURES_DIR / "model_comparison.png", dpi=160)
    plt.close(fig)

    # 2. Actual vs Predicted (Log-scale axes for readability across crop types)
    fig, ax = plt.subplots(figsize=(6.2, 5.2))
    sample_idx = np.random.default_rng(RANDOM_STATE).choice(
        len(y_test), size=min(1500, len(y_test)), replace=False
    )
    yt_s = y_test[sample_idx]
    yp_s = np.maximum(0.01, y_pred[sample_idx])
    ax.scatter(yt_s, yp_s, alpha=0.35, s=18, color="#059669", edgecolors="none")
    lims = [max(0.05, min(yt_s.min(), yp_s.min())), max(yt_s.max(), yp_s.max())]
    ax.plot(lims, lims, "r--", lw=1.4, label="Ideal Prediction (y = x)")
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.set_xlabel("Actual Yield (t/ha, log scale)")
    ax.set_ylabel("Predicted Yield (t/ha, log scale)")
    ax.set_title(f"Actual vs. Predicted Yield — {best_model_name}")
    ax.legend()
    fig.tight_layout()
    fig.savefig(FIGURES_DIR / "actual_vs_predicted.png", dpi=160)
    plt.close(fig)

    # 3. Residual Distribution (log1p scale)
    residuals_log = np.log1p(y_test) - np.log1p(np.maximum(0, y_pred))
    fig, axes = plt.subplots(1, 2, figsize=(10.5, 4.2))
    sns.histplot(residuals_log, bins=45, kde=True, color="#2563eb", ax=axes[0])
    axes[0].axvline(0, color="red", linestyle="--", lw=1.2)
    axes[0].set_title("Residual Distribution (log1p scale)")
    axes[0].set_xlabel("log1p(Actual) - log1p(Predicted)")

    axes[1].scatter(np.log1p(np.maximum(0, y_pred)), residuals_log, alpha=0.25, s=12, color="#2563eb")
    axes[1].axhline(0, color="red", linestyle="--", lw=1.2)
    axes[1].set_title("Residuals vs. Fitted Values")
    axes[1].set_xlabel("log1p(Predicted Yield)")
    axes[1].set_ylabel("Residual (log1p scale)")
    fig.tight_layout()
    fig.savefig(FIGURES_DIR / "residuals_analysis.png", dpi=160)
    plt.close(fig)

    # 4. Feature Importance
    if feature_importance:
        fig, ax = plt.subplots(figsize=(7.5, 4.3))
        fi_sorted = list(reversed(feature_importance))
        ax.barh([x["feature"] for x in fi_sorted], [x["importance"] * 100 for x in fi_sorted], color="#0d9488")
        ax.set_xlabel("Relative Importance (%)")
        ax.set_title(f"Grouped Feature Importance — {best_model_name}")
        for i, x in enumerate(fi_sorted):
            ax.text(x["importance"] * 100 + 0.5, i, f"{x['importance']*100:.1f}%", va="center", fontsize=9)
        fig.tight_layout()
        fig.savefig(FIGURES_DIR / "feature_importance.png", dpi=160)
        plt.close(fig)

    # 5. Top Crops Median Yield & Seasonal Breakdown
    fig, axes = plt.subplots(1, 2, figsize=(11, 4.4))
    top10 = df.groupby("Crop")["Yield"].median().sort_values(ascending=False).head(10).sort_values()
    axes[0].barh(top10.index, top10.values, color="#16a34a")
    axes[0].set_title("Top 10 Crops by Median Yield (t/ha)")
    axes[0].set_xlabel("Median Yield (tonnes/hectare)")

    season_med = df.groupby("Season")["Yield"].median().sort_values()
    axes[1].barh(season_med.index, season_med.values, color="#0284c7")
    axes[1].set_title("Median Yield by Season (t/ha)")
    axes[1].set_xlabel("Median Yield (tonnes/hectare)")
    fig.tight_layout()
    fig.savefig(FIGURES_DIR / "eda_overview.png", dpi=160)
    plt.close(fig)


def train_and_evaluate(use_mysql: bool = False) -> dict[str, Any]:
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    FIGURES_DIR.mkdir(parents=True, exist_ok=True)

    print("Loading dataset...")
    raw_df = load_data(use_mysql=use_mysql)
    df, cleaning_summary = clean_and_engineer(raw_df)
    print(f"Cleaned rows: {cleaning_summary['finalRows']} (from {cleaning_summary['rawRows']})")
    print(
        f"Excluded Coconut (nuts/ha): {cleaning_summary['coconutExcluded']} | "
        f"Extreme outliers removed: {cleaning_summary['outliersRemoved']}"
    )

    # Temporal hold-out split: train on 1997-2016, evaluate on unseen future years 2017-2020
    train_df = df[df["Crop_Year"] < TEST_START_YEAR].copy()
    test_df = df[df["Crop_Year"] >= TEST_START_YEAR].copy()
    X_train = train_df[ALL_FEATURES]
    y_train_log = np.log1p(train_df["Yield"].values)
    y_train_orig = train_df["Yield"].values
    X_test = test_df[ALL_FEATURES]
    y_test_orig = test_df["Yield"].values

    print(
        f"Temporal split -> Train (< {TEST_START_YEAR}): {len(train_df)} rows | "
        f"Test (>= {TEST_START_YEAR}): {len(test_df)} rows"
    )

    candidates: list[tuple[str, str, Pipeline]] = [
        (
            "Median Baseline",
            "dummy",
            Pipeline([("preprocessor", build_preprocessor(False)), ("regressor", DummyRegressor(strategy="median"))]),
        ),
        (
            "Ridge Regression",
            "linear",
            Pipeline([("preprocessor", build_preprocessor(True)), ("regressor", Ridge(alpha=1.0))]),
        ),
        (
            "Decision Tree",
            "dt",
            Pipeline([
                ("preprocessor", build_preprocessor(False)),
                ("regressor", DecisionTreeRegressor(max_depth=12, min_samples_leaf=5, random_state=RANDOM_STATE)),
            ]),
        ),
        (
            "Random Forest",
            "rf",
            Pipeline([
                ("preprocessor", build_preprocessor(False)),
                ("regressor", RandomForestRegressor(n_estimators=100, max_depth=14, min_samples_leaf=3, random_state=RANDOM_STATE, n_jobs=-1)),
            ]),
        ),
        (
            "Gradient Boosting",
            "gbr",
            Pipeline([
                ("preprocessor", build_preprocessor(False)),
                ("regressor", GradientBoostingRegressor(n_estimators=220, max_depth=5, learning_rate=0.07, subsample=0.85, random_state=RANDOM_STATE)),
            ]),
        ),
    ]

    cv = KFold(n_splits=5, shuffle=True, random_state=RANDOM_STATE)
    comparison: list[dict[str, Any]] = []
    fitted_models: dict[str, tuple[str, Pipeline, np.ndarray, dict[str, float]]] = {}

    for name, kind, pipe in candidates:
        cv_scores = cross_validate(
            pipe, X_train, y_train_log, cv=cv, scoring=("r2", "neg_mean_absolute_error"), n_jobs=-1
        )
        pipe.fit(X_train, y_train_log)
        y_pred_orig = np.expm1(pipe.predict(X_test))
        metrics = evaluate_predictions(y_test_orig, y_pred_orig)

        entry = {
            "name": name,
            "kind": kind,
            "cvR2LogMean": round(float(cv_scores["test_r2"].mean()), 4),
            "cvR2LogStd": round(float(cv_scores["test_r2"].std()), 4),
            "cvMaeLogMean": round(float(-cv_scores["test_neg_mean_absolute_error"].mean()), 4),
            "test": metrics,
            "r2": metrics["r2"],
            "mae": metrics["mae"],
            "rmse": metrics["rmse"],
        }
        comparison.append(entry)
        fitted_models[name] = (kind, pipe, y_pred_orig, metrics)
        print(
            f"  {name:18s} | CV R2(log)={entry['cvR2LogMean']:.4f} +/- {entry['cvR2LogStd']:.4f} "
            f"| Test R2={metrics['r2']:.4f} | Test R2(log)={metrics['r2Log']:.4f} "
            f"| MAE={metrics['mae']:.4f} | RMSE={metrics['rmse']:.4f}"
        )

    # Select best exportable model (gbr or rf) by test R²
    exportable = [m for m in comparison if m["kind"] in ("gbr", "rf")]
    best_entry = max(exportable, key=lambda m: (m["test"]["r2"], -m["test"]["rmse"]))
    best_name = best_entry["name"]
    best_kind, best_pipe, best_pred, best_metrics = fitted_models[best_name]
    print(f"\nSelected Production Model: {best_name} (Test R²={best_metrics['r2']:.4f}, MAE={best_metrics['mae']:.4f}, RMSE={best_metrics['rmse']:.4f})")

    # Per-crop test MAE (used to show honest, crop-specific +/- error bands in the UI!)
    test_eval = test_df[["Crop", "Yield"]].copy()
    test_eval["pred"] = np.maximum(0.0, best_pred)
    test_eval["abs_err"] = (test_eval["Yield"] - test_eval["pred"]).abs()
    per_crop_error: dict[str, dict[str, float]] = {}
    for crop, grp in test_eval.groupby("Crop"):
        per_crop_error[str(crop)] = {
            "mae": round(float(grp["abs_err"].mean()), 3),
            "rmse": round(float(np.sqrt(np.mean((grp["Yield"] - grp["pred"]) ** 2))), 3),
            "testCount": int(len(grp)),
        }

    # Feature importance
    feature_importance = compute_grouped_feature_importance(best_pipe)

    # Save sklearn pickle bundle
    bundle = {
        "model_name": best_name,
        "pipeline": best_pipe,
        "features": ALL_FEATURES,
        "target_transform": "log1p",
        "metrics": best_metrics,
        "cleaning_summary": cleaning_summary,
    }
    with open(ARTIFACTS_DIR / "model_bundle.pkl", "wb") as f:
        pickle.dump(bundle, f)

    # Save exact JSON model export for Node/Vercel TypeScript inference
    export_payload = export_model_json(
        best_pipe, best_name, best_kind, df, best_metrics, cleaning_summary, per_crop_error
    )
    with open(ARTIFACTS_DIR / "model_export.json", "w", encoding="utf-8") as f:
        json.dump(export_payload, f, separators=(",", ":"))

    # Save model metrics summary JSON
    metrics_payload = {
        "bestModel": best_name,
        "r2": best_metrics["r2"],
        "r2Log": best_metrics["r2Log"],
        "mae": best_metrics["mae"],
        "rmse": best_metrics["rmse"],
        "targetUnit": "tonnes/hectare",
        "validationScheme": f"Temporal hold-out (Train: {cleaning_summary['yearMin']}-{TEST_START_YEAR-1}, Test: {TEST_START_YEAR}-{cleaning_summary['yearMax']})",
        "trainRows": int(len(train_df)),
        "testRows": int(len(test_df)),
        "models": comparison,
        "featureImportance": feature_importance,
        "cleaningSummary": cleaning_summary,
    }
    with open(ARTIFACTS_DIR / "model_metrics.json", "w", encoding="utf-8") as f:
        json.dump(metrics_payload, f, indent=2)

    # Save dataset stats JSON
    dataset_stats = build_dataset_stats(df, cleaning_summary)
    with open(ARTIFACTS_DIR / "dataset_stats.json", "w", encoding="utf-8") as f:
        json.dump(dataset_stats, f, indent=2)

    # Save small parity-test fixture (50 real test rows + exact sklearn predictions)
    rng = np.random.default_rng(RANDOM_STATE)
    sample_positions = rng.choice(len(test_df), size=min(50, len(test_df)), replace=False)
    parity_rows = []
    for pos in sample_positions:
        row = test_df.iloc[int(pos)]
        parity_rows.append(
            {
                "input": {
                    "state": str(row["State"]),
                    "crop": str(row["Crop"]),
                    "season": str(row["Season"]),
                    "cropYear": int(row["Crop_Year"]),
                    "annualRainfall": float(row["Annual_Rainfall"]),
                    "area": float(row["Area"]),
                    "fertilizerPerHa": float(row["fertilizer_per_ha"]),
                    "pesticidePerHa": float(row["pesticide_per_ha"]),
                },
                "sklearnPrediction": round(float(max(0.0, best_pred[int(pos)])), 6),
                "actualYield": round(float(row["Yield"]), 6),
            }
        )
    with open(ARTIFACTS_DIR / "parity_samples.json", "w", encoding="utf-8") as f:
        json.dump(parity_rows, f, indent=2)

    # Generate README figures
    generate_figures(df, comparison, feature_importance, y_test_orig, best_pred, best_name)

    export_kb = (ARTIFACTS_DIR / "model_export.json").stat().st_size / 1024
    print(f"\nSaved artifacts to {ARTIFACTS_DIR} (model_export.json: {export_kb:.1f} KB)")
    print(f"Saved figures to {FIGURES_DIR}")
    return metrics_payload


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Train Indian crop yield prediction models.")
    parser.add_argument("--mysql", action="store_true", help="Load data from MySQL instead of CSV.")
    args = parser.parse_args()
    train_and_evaluate(use_mysql=args.mysql)
