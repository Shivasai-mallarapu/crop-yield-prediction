# Indian Crop Yield Prediction using Machine Learning

[![CI](https://github.com/Shivasai-mallarapu/crop-yield-prediction/actions/workflows/ci.yml/badge.svg)](https://github.com/Shivasai-mallarapu/crop-yield-prediction/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
![Python](https://img.shields.io/badge/Python-3.11%2B-blue.svg)
![React](https://img.shields.io/badge/React-19-61dafb.svg)

An end-to-end data science and full-stack web project that trains, evaluates, and serves a real **scikit-learn Random Forest** regression pipeline on **19,689 historical Indian state-level agricultural records (1997–2020)**.

> **Key Engineering Highlights:**
> - **Real Dataset:** Historical Government of India / Ministry of Agriculture crop records (`data/crop_yield.csv`), documented in [`data/README.md`](data/README.md).
> - **No Target Leakage:** Strictly drops `Production` from features (`Yield ≈ Production / Area`) and excludes `Coconut` (reported in nuts/ha rather than tonnes/ha).
> - **Temporal Validation:** Trains on **1997–2016** (16,165 rows) and evaluates on **unseen future years 2017–2020** (3,183 rows), alongside 5-fold cross-validation.
> - **Exact Python → TypeScript Model Serving:** Exports the trained scikit-learn tree ensemble to `artifacts/model_export.json` so Node.js / Vercel API routes run deterministic predictions with **near-zero parity error** against scikit-learn—no mock formulas, no random noise, and no Python runtime needed in production.

---

## Model Evaluation (Held-Out Future Years: 2017–2020)

All metrics are computed on the original **tonnes/hectare** scale on the held-out test set (`n = 3,183`). Training uses a `log1p(Yield)` target transform to stabilize variance across low-yield pulses and high-yield crops like Sugarcane.

| Model | 5-Fold CV R² (log) | Test R² (t/ha) | Test R² (log) | Test MAE (t/ha) | Test RMSE (t/ha) |
|---|---:|---:|---:|---:|---:|
| Median Baseline | -0.1252 ± 0.0064 | -0.0860 | -0.2038 | 3.8534 | 12.5771 |
| Ridge Regression | 0.8338 ± 0.0063 | 0.7044 | 0.8265 | 1.9772 | 6.5618 |
| Decision Tree | 0.8314 ± 0.0107 | 0.8489 | 0.7872 | 1.4716 | 4.6915 |
| **Random Forest (Selected)** | **0.8648 ± 0.0101** | **0.8481** | **0.8224** | **1.4106** | **4.7037** |
| Gradient Boosting | **0.9179 ± 0.0071** | 0.8105 | **0.8955** | 1.4579 | 5.2543 |

*Why Random Forest was selected:* Lowest overall Test MAE (**1.41 t/ha**) and strongest tonnes/ha Test R² (**0.8481**). Note the interesting trade-off: **Gradient Boosting** achieves higher **log-scale R² (0.8955)**, meaning it tracks relative percentage accuracy better on smaller-yield crops (pulses/cereals), while Random Forest edges ahead on absolute error driven by high-yield crops such as Sugarcane and Banana.

---

## Visual Analysis

![Model Comparison](reports/figures/model_comparison.png)

![Actual vs Predicted](reports/figures/actual_vs_predicted.png)

![Feature Importance](reports/figures/feature_importance.png)

![Residuals Analysis](reports/figures/residuals_analysis.png)

![EDA Overview](reports/figures/eda_overview.png)

---

## Data Cleaning & Feature Engineering

From **19,689 raw rows** down to **19,348 cleaned modeling rows**:
1. Stripped trailing whitespace in `State`, `Crop`, and `Season` (e.g., `"Whole Year "`, `"Coconut "`).
2. Excluded **165 `Coconut` rows** (measured in *nuts/ha*, median `8,486.5`, vs. *tonnes/ha* for all other crops).
3. Removed **64 extreme per-crop reporting anomalies** (values exceeding both `Q3 + 5×IQR` and `10×` the crop median, such as a `989.87` t/ha Maize entry when median Maize yield is `1.96` t/ha).
4. Removed non-positive `Area`/`Yield` rows and dropped **`Production`** to prevent target leakage.
5. Engineered domain-scaled features: `log_area = log1p(Area)`, `fertilizer_per_ha = Fertilizer / Area`, `pesticide_per_ha = Pesticide / Area` (clipped at 99.5th percentile).

---

## Project Structure

```text
├── data/
│   ├── crop_yield.csv            # Real 1997–2020 Indian agricultural dataset
│   └── README.md                 # Dataset provenance, units, and quality notes
├── artifacts/
│   ├── model_bundle.pkl          # Fitted scikit-learn Pipeline
│   ├── model_export.json         # Exact exported trees + OneHot vocabulary for Node/TS
│   ├── model_metrics.json        # Real CV + temporal hold-out evaluation metrics
│   ├── dataset_stats.json        # Real dashboard summaries
│   └── parity_samples.json       # 50 test rows verifying Python ↔ TypeScript parity
├── reports/figures/              # Generated matplotlib/seaborn evaluation plots
├── src/
│   ├── lib/modelInference.ts     # Pure-TypeScript tree-ensemble inference engine
│   ├── lib/apiApp.ts             # Shared Express API (local + Vercel)
│   ├── components/               # Dashboard, PredictionForm, Charts
│   └── types.ts
├── api/index.ts                  # Vercel serverless handler
├── server.ts                     # Local & Docker Express server
├── train_model.py                # Reproducible ML training, CV, export & plotting
├── predict.py                    # CLI prediction helper using sklearn pickle
└── tests/test_ml_pipeline.py     # Pytest unit tests
```

---

## Run Locally

### 1. Train & Test the ML Pipeline (Python)
```bash
python -m venv .venv
# Windows: .venv\Scripts\activate  |  macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python train_model.py
python -m pytest -v
```

### 2. Run the Web App (Node.js)
```bash
npm install
npm run lint
npm run build
npm run dev
```
Open `http://localhost:3000`.

### 3. CLI Prediction Check
```bash
python predict.py --state "Telangana" --crop "Rice" --season "Kharif" --rainfall 950 --area 500 --fertilizer-per-ha 130 --pesticide-per-ha 0.3
```

---

## API Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/predict` | Runs the real exported Random Forest model with input validation and returns yield + crop-specific `±MAE` error band |
| `GET` | `/api/model-metrics` | Returns real CV and temporal test-set metrics + grouped feature importances |
| `GET` | `/api/dataset-stats` | Returns real summaries computed from the cleaned dataset |
| `GET` | `/api/metadata` | Returns modeled states, crops, seasons, and historical median defaults |
| `GET` | `/api/prediction-history` | Returns recent in-memory predictions for the active session |
| `GET` | `/api/health` | Service health check and active model metadata |

---

## Author

**Shiva Sai Goud Mallarapu**  
GitHub: [Shivasai-mallarapu](https://github.com/Shivasai-mallarapu)
