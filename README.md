# FactShield AI (SAMI)

[![CI](https://github.com/Quantum1663/Factshield_ai/actions/workflows/ci.yml/badge.svg)](https://github.com/Quantum1663/Factshield_ai/actions/workflows/ci.yml)

FactShield AI, also referred to in the codebase as SAMI (Social Integrity System), is an AI-assisted fact-checking and propaganda detection platform. It combines a local XLM-Roberta classifier, retrieval-augmented generation (RAG), Groq-hosted LLM reasoning, and explainable AI to analyze text, images, and videos.

## Repository Layout

```text
factshield/
  backend/              FastAPI API, ML pipeline, training scripts, tests
  frontend-v3/          Next.js frontend (static export served by the backend)
  docs/                 Project report, technical reference, user manual
  presentation-output/  Final project presentation
  .env.example          Template for the backend's runtime configuration
```

Additional design notes live in [factshield/ARCHITECTURE.md](factshield/ARCHITECTURE.md) and [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md). More detail is in the [technical reference](factshield/docs/TECHNICAL_REFERENCE.md), the [user manual](factshield/docs/USER_MANUAL.md) and the [project report](factshield/docs/PROJECT_REPORT.md).

## Demo

![FactShield verification view on desktop](factshield/frontend-v3/verification-desktop.png)

<details>
<summary>Mobile view</summary>

<img src="factshield/frontend-v3/verification-mobile.png" alt="FactShield verification view on mobile" width="320">

</details>

<!-- TODO: add a link to a hosted demo or a short screen recording (GIF/MP4) of a claim being verified end to end. -->

## Results

Pipeline ablation on the labeled evaluation set. Reproduce with `python evaluate_pipeline.py` from `factshield/backend` (the full pipeline needs `GROQ_API_KEY`).

| Configuration | Accuracy | Precision | Recall | F1-Score |
| :--- | :--- | :--- | :--- | :--- |
| 1. Local classifier only | TBD | TBD | TBD | TBD |
| 2. Classifier + local RAG | TBD | TBD | TBD | TBD |
| 3. Full SAMI pipeline (classifier + RAG + LLM reasoning) | TBD | TBD | TBD | TBD |

<!-- TODO: replace TBD with the numbers printed by evaluate_pipeline.py, and note the dataset and sample size used. -->

## Features

- Local multi-label claim classification with XLM-Roberta
- Evidence retrieval with FAISS and reranking
- Multi-agent LLM reasoning via Groq
- Explainable AI token attribution
- OCR support for images
- OCR plus transcription support for videos
- Background task tracking with SQLite

## Quick Start With Docker

The fastest way to run everything (backend, AI pipeline and the built frontend) is Docker:

```bash
cd factshield
cp .env.example .env      # then set GROQ_API_KEY in .env
docker compose up --build
```

Open [http://localhost:8000](http://localhost:8000). The first start downloads the embedding models and builds a starter FAISS index, which takes a few minutes. Task history, the index and downloaded models are kept in Docker volumes between restarts.

## Prerequisites

- Python 3.10+
- Node.js 20+ and `npm` to build the frontend
- `pip`
- Tesseract OCR on your system `PATH` for image/video OCR
- FFmpeg available for video workflows recommended
- Optional: a trained classifier in `factshield/backend/factshield_model/` (see below)
- A Groq API key for the reasoning stage

## Setup

1. Create and activate a virtual environment.
2. Install dependencies:

```bash
pip install -r factshield/requirements.txt
```

3. Create the runtime env file from the example:

```bash
cp factshield/.env.example factshield/.env
```

On Windows PowerShell:

```powershell
Copy-Item factshield\.env.example factshield\.env
```

4. Fill in `GROQ_API_KEY` in `factshield/.env`.
5. Optional: put the trained classifier in `factshield/backend/factshield_model/`.

## Required Model Files

The backend loads the fine-tuned classifier from the first of these that exists:

1. The folder in `FACTSHIELD_MODEL_PATH`
2. `factshield/backend/factshield_model/`
3. The Hugging Face Hub repo in `FACTSHIELD_MODEL_ID`

If none is available, the backend still starts and runs in retrieval + LLM-only mode: verdicts come from evidence retrieval and LLaMA reasoning, and token attributions are skipped. `/neural-stats` reports `classifier_available: false` in that case. The default location is:

```text
factshield/backend/factshield_model/
```

This directory should contain the trained Hugging Face model artifacts such as `config.json`, tokenizer files, and model weights.

If you do not already have the model, train it first:

```bash
cd factshield/backend
python training/train_classifier.py
```

## Environment Variables

The backend reads configuration from `factshield/.env`.

| Variable | Required | Purpose |
|---|---|---|
| `GROQ_API_KEY` | Yes for LLM reasoning | API key used by `models/reasoning.py` |
| `WHISPER_DEVICE` | No | Faster-Whisper device, defaults to `cpu` |
| `WHISPER_COMPUTE_TYPE` | No | Faster-Whisper compute type, defaults to `int8` |
| `GROQ_VISION_MODEL` | No | Groq vision model for image analysis |
| `FACTSHIELD_MODEL_PATH` | No | Folder containing the fine-tuned classifier |
| `FACTSHIELD_MODEL_ID` | No | Hugging Face Hub repo id to download the classifier from |
| `CORS_ORIGINS` | No | Comma-separated origins allowed to call the API |

## Running The App

Start the backend:

```bash
cd factshield/backend
uvicorn app:app --reload
```

The API serves the static export of the Next.js frontend from `factshield/frontend-v3/out/`. Build it once (Node.js 20+):

```bash
cd factshield/frontend-v3
npm install
npm run build
```

For frontend development with hot reload, run `npm run dev` in `factshield/frontend-v3` instead. It talks to the API at `NEXT_PUBLIC_API_URL` (default `http://localhost:8000`).

Once the backend is running, open:

- [http://127.0.0.1:8000](http://127.0.0.1:8000)
- [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs)

## Running Tests

```bash
cd factshield/backend
pytest tests/ -v
```

The retrieval tests need a FAISS index. Build a small one first with `python -c "from rebuild_db import rebuild_database; rebuild_database(limit=100)"`. CI runs the same steps on every push and pull request (see `.github/workflows/ci.yml`), plus a frontend lint and build.

## Notes

- CORS is currently open for development.
- The in-memory cache and rate limiter reset on process restart.
- Runtime files such as `factshield/backend/data/tasks.db` are created on startup and are not committed.
