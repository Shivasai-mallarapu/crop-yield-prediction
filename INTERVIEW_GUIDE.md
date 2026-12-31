# Interview Study Guide — Crop Yield Prediction

Use this guide to explain every decision in your own words with confidence.

## 1. 30-Second Elevator Pitch
> "I built an end-to-end crop yield prediction project using 19,689 historical Indian state-level records from 1997 to 2020. I cleaned unit mismatches and extreme reporting errors, engineered per-hectare fertilizer and pesticide intensity features, prevented target leakage by dropping `Production`, and evaluated five scikit-learn models on a temporal hold-out split (2017–2020). My Random Forest model achieved a **0.848 test R²** and **1.41 t/ha MAE**, beating the baseline by over 63%. To deploy without needing a Python server on Vercel, I exported the trained trees to JSON and wrote a pure-TypeScript inference engine verified against scikit-learn."

## 2. Key Engineering Decisions (And Why Interviewers Love Them)

1. **Why did you drop `Production`?**
   - `Yield = Production / Area`. Keeping `Production` as an input feature would be **target leakage**—the model would get ~0.99 R² by cheating with division instead of actually learning agricultural patterns.
2. **Why did you exclude `Coconut`?**
   - In Indian agricultural statistics, Coconut yield is measured in **nuts/hectare** (median ~8,486), while grain/pulse/oilseed crops are in **tonnes/hectare** (median ~1.0). Mixing both scales wrecks MSE/RMSE loss and hides errors on food grains.
3. **Why did you engineer `fertilizer_per_ha` and `pesticide_per_ha`?**
   - Raw `Fertilizer` and `Pesticide` are totals across the entire cultivated area, so they mostly track farm size (`Area`). Dividing by `Area` turns them into **input intensity**, which is much more meaningful and less collinear.
4. **Why a temporal split (1997–2016 train, 2017–2020 test) instead of random 80/20?**
   - In forecasting, random splits leak future trends into training. Evaluating on **future unseen years** mirrors real-world deployment.
5. **Why `log1p(Yield)` as the training target?**
   - Yield is heavily right-skewed (pulses ≈ 0.5 t/ha vs. Sugarcane ≈ 53 t/ha). Log-transforming stabilizes variance so smaller crops aren't drowned out during tree splits. Predictions are converted back with `expm1()`.
6. **Why did you replace "Confidence %" with "± MAE Error Band"?**
   - Standard regression models do **not** output a classification probability/confidence %. Showing the crop's actual held-out test MAE (`± MAE`) is statistically honest.
7. **Why compare Random Forest vs. Gradient Boosting?**
   - **Random Forest** got the best tonnes/ha Test R² (**0.8481**) and lowest MAE (**1.41 t/ha**), while **Gradient Boosting** got the best log-scale R² (**0.8955** and 5-fold CV **0.9179**). Knowing *why* (GBR is stronger proportionally across small crops; RF handles high-yield variance better on 2017–2020) shows real ML maturity!
8. **How does the web app stay fast on Vercel without Python?**
   - `train_model.py` serializes every fitted tree's split arrays (`feature`, `threshold`, `children_left`, `children_right`, `value`) and OneHot categories into `artifacts/model_export.json`. `src/lib/modelInference.ts` runs those exact trees in TypeScript, and we verified parity against scikit-learn across 50 held-out test rows.

## 3. Honest Limitations You Should Mention Proactively
- Data is **state-level aggregated**, not field/soil-level (missing soil pH, NPK, temperature, and irrigation share—good future additions!).
- `Annual_Rainfall` is annual, whereas seasonal rainfall would better model Kharif vs. Rabi performance.
- Session prediction history is stored in memory (resets on cold start); connecting PostgreSQL/Supabase would persist user logs.
- Not validated for real-world agronomic or financial decisions.
