# Dataset Documentation

## Source & Provenance
- **File:** `crop_yield.csv` (1.62 MB)
- **Domain:** Historical state-level agricultural crop production and climate statistics across India (1997–2020).
- **Mirror Used:** Public GitHub mirror (`Drashti16N/Crop_yield_prediction`, mirroring the widely used Indian States Agricultural Crop Yield dataset originally compiled from official Government of India / Ministry of Agriculture & Farmers Welfare records via `data.gov.in` and Kaggle).

## Columns & Units
| Column | Description | Notes |
|---|---|---|
| `Crop` | Crop name | Trailing whitespace stripped during cleaning |
| `Crop_Year` | Harvest year (integer) | 1997–2020 |
| `Season` | Cropping season (`Kharif`, `Rabi`, `Whole Year`, `Summer`, `Autumn`, `Winter`) | Trailing whitespace stripped during cleaning |
| `State` | Indian state name | 30 states |
| `Area` | Cultivated area (hectares) | Used to derive per-hectare input intensity |
| `Production` | Total output | **Dropped from features** to prevent target leakage (`Yield ≈ Production / Area`) |
| `Annual_Rainfall` | Annual state rainfall (mm) | Numeric feature |
| `Fertilizer` | Total fertilizer applied (kg) | Transformed to `fertilizer_per_ha = Fertilizer / Area` |
| `Pesticide` | Total pesticide applied (kg) | Transformed to `pesticide_per_ha = Pesticide / Area` |
| `Yield` | Target variable (production per unit area) | Tonnes/hectare for most crops |

## Known Data Quality Findings (Interview Highlights)
1. **Trailing Whitespace:** `Crop` and `Season` contain trailing spaces (e.g. `"Whole Year "`, `"Coconut "`), cleaned via `.str.strip()`.
2. **Unit Inconsistency (`Coconut`):** In Indian agricultural statistics, Coconut yield is reported in **nuts/hectare** (values > 5,000), whereas grain/pulse/oilseed crops are in **tonnes/hectare** (typically < 100). Mixing Coconut into a single MSE/RMSE regression objective massively distorts error metrics, so `Coconut` is explicitly excluded from the default tonnage-yield model (and documented cleanly).
3. **Target Leakage Prevention:** `Production` is strictly excluded from training features because `Yield` is directly derived from `Production / Area`.
4. **Input Normalization:** Raw `Fertilizer` and `Pesticide` totals scale strongly with `Area`; engineering `fertilizer_per_ha` and `pesticide_per_ha` reduces collinearity and makes the model interpretable for individual farm inputs.
5. **Temporal Validation Split:** In addition to 5-fold cross-validation on training years, the pipeline evaluates on a **held-out test split** so reported R², MAE, and RMSE reflect genuine unseen performance.
