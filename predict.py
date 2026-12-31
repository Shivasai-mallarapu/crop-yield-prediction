"""CLI helper for running predictions with the saved scikit-learn pipeline."""

from __future__ import annotations

import argparse
import json
import math
import pickle
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent
BUNDLE_PATH = ROOT / "artifacts" / "model_bundle.pkl"


def predict_yield(
    state: str,
    crop: str,
    season: str,
    crop_year: int,
    annual_rainfall: float,
    area: float,
    fertilizer_per_ha: float,
    pesticide_per_ha: float,
) -> float:
    with open(BUNDLE_PATH, "rb") as f:
        bundle = pickle.load(f)

    row = pd.DataFrame(
        [
            {
                "State": state.strip(),
                "Crop": crop.strip(),
                "Season": season.strip(),
                "Crop_Year": int(crop_year),
                "Annual_Rainfall": float(annual_rainfall),
                "log_area": math.log1p(max(0.0, float(area))),
                "fertilizer_per_ha": max(0.0, float(fertilizer_per_ha)),
                "pesticide_per_ha": max(0.0, float(pesticide_per_ha)),
            }
        ]
    )
    pred_log = bundle["pipeline"].predict(row)
    return float(max(0.0, np.expm1(pred_log[0])))


def main() -> None:
    parser = argparse.ArgumentParser(description="Predict Indian crop yield (t/ha).")
    parser.add_argument("--state", required=True)
    parser.add_argument("--crop", required=True)
    parser.add_argument("--season", required=True)
    parser.add_argument("--year", type=int, default=2020)
    parser.add_argument("--rainfall", type=float, required=True, help="Annual rainfall (mm)")
    parser.add_argument("--area", type=float, required=True, help="Area (hectares)")
    parser.add_argument("--fertilizer-per-ha", type=float, default=120.0, help="kg/ha")
    parser.add_argument("--pesticide-per-ha", type=float, default=0.3, help="kg/ha")
    args = parser.parse_args()

    y = predict_yield(
        args.state,
        args.crop,
        args.season,
        args.year,
        args.rainfall,
        args.area,
        args.fertilizer_per_ha,
        args.pesticide_per_ha,
    )
    print(json.dumps({"predictedYield": round(y, 3), "unit": "tonnes/hectare"}, indent=2))


if __name__ == "__main__":
    main()
