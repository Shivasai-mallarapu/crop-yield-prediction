# Deployment Guide — Indian Crop Yield Prediction

## Local Development

1. **Install Node dependencies:**
   ```bash
   npm install
   ```
2. **Start the full-stack server (Express API + Vite frontend):**
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

3. **Build and run in production mode locally:**
   ```bash
   npm run build
   npm start
   ```

## Retraining the Model (Optional)

All trained artifacts are already committed under `artifacts/`, so the web app runs out of the box without Python. To retrain from `data/crop_yield.csv`:

```bash
pip install -r requirements.txt
python train_model.py
python -m pytest -v
```

## Deploying to Vercel

1. Import the GitHub repository in Vercel.
2. **Framework Preset:** `Vite`
3. **Build Command:** `npm run build`
4. **Output Directory:** `dist`
5. `vercel.json` routes `/api/(.*)` to `api/index.ts` (which serves deterministic inference from `artifacts/model_export.json`) and SPA routes to `/index.html`.

> **Note:** No `GEMINI_API_KEY` or external database is required for the default deployment. In-memory prediction history resets on serverless cold starts.

## Docker Deployment

```bash
docker build -t crop-yield-prediction .
docker run -p 3000:3000 crop-yield-prediction
```
