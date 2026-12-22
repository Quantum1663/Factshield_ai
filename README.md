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

![A FactShield fact-check report: verdict, evidence with citations, and Captum word attributions (sample data)](factshield/frontend-v3/verification-desktop.png)

<details>
<summary>Mobile view</summary>

<img src="factshield/frontend-v3/verification-mobile.png" alt="FactShield verification view on mobile" width="320">

</details>

<!-- TODO: add a short screen recording (GIF/MP4) of a claim being verified end to end. -->

## Results

### Classifier (held-out test set)

XLM-RoBERTa base fine-tuned for 2 epochs on 43,748 examples and tested on 14,343 examples it never saw. Produced by `training/train_multitask.py`; the full breakdown is in [`factshield/docs/results/classifier_eval_results.json`](factshield/docs/results/classifier_eval_results.json). The trained model is published at [huggingface.co/quantum16663/factshield-xlmr](https://huggingface.co/quantum16663/factshield-xlmr).

**Fake-news detection (fake = positive class)**

| Test slice | Examples | Accuracy | Precision | Recall | F1 | Macro F1 |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **All sources** | 11,973 | **0.888** | 0.897 | 0.793 | 0.842 | **0.877** |
| English | 9,230 | 0.858 | 0.846 | 0.693 | 0.762 | 0.830 |
| Hindi | 2,743 | 0.988 | 0.981 | 0.997 | 0.989 | 0.988 |
| IFND (Indian news) | 3,993 | 0.963 | 0.956 | 0.929 | 0.942 | 0.958 |
| FEVER | 3,996 | 0.829 | 0.808 | 0.566 | 0.665 | 0.775 |
| LIAR (political statements) | 1,241 | 0.610 | 0.562 | 0.399 | 0.467 | 0.580 |

**Hate-speech detection (hate = positive class)**

| Test slice | Examples | Accuracy | Precision | Recall | F1 | Macro F1 |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Hate speech set | 2,370 | 0.759 | 0.745 | 0.667 | 0.704 | 0.750 |

Notes:
- LIAR is the hardest set: short political statements with no context, where text-only models typically score around 60 to 70% on the true/false split. This is where FactShield's retrieval and LLM reasoning stages are meant to add the most.
- The Hindi and IFND scores are high partly because those sets contain style and topic cues that separate real from fake articles, so they likely overstate accuracy on new, unseen sources.
- Recall on fake claims (0.79 overall) is lower than precision, so the classifier misses some fake claims rather than flagging real ones. The backend sends low-confidence claims to live search and the LLM.

### Full pipeline ablation

Reproduce with `python evaluate_pipeline.py` from `factshield/backend` (the full pipeline needs `GROQ_API_KEY`).

| Configuration | Accuracy | Precision | Recall | F1-Score |
| :--- | :--- | :--- | :--- | :--- |
| 1. Local classifier only | TBD | TBD | TBD | TBD |
| 2. Classifier + local RAG | TBD | TBD | TBD | TBD |
| 3. Full SAMI pipeline (classifier + RAG + LLM reasoning) | TBD | TBD | TBD | TBD |

<!-- TODO: fill in from evaluate_pipeline.py with the trained model and a GROQ_API_KEY. -->

## Features

- Local multi-task XLM-Roberta classifier (real/fake in English and Hindi, hate/safe)
- Evidence retrieval with FAISS and reranking
- Multi-agent LLM reasoning via Groq
- Explainable AI token attribution with Captum Integrated Gradients
- OCR support for images
- OCR plus transcription support for videos
- Live streaming of the agents' debate over Server-Sent Events, with numbered citations back to the evidence
- User accounts (scrypt-hashed passwords, JWT sign-in) with a private history per user
- PostgreSQL storage via SQLAlchemy (SQLite fallback for zero-config local runs)

## Quick Start With Docker

The fastest way to run everything (backend, AI pipeline and the built frontend) is Docker:

```bash
cd factshield
cp .env.example .env      # then set GROQ_API_KEY in .env
docker compose up --build
```

Open [http://localhost:8000](http://localhost:8000). Compose starts PostgreSQL 16 next to the app. The first start downloads the embedding models and builds a starter FAISS index, which takes a few minutes. The database, the index and downloaded models are kept in Docker volumes between restarts. Set `JWT_SECRET` in `.env` so sign-ins survive restarts.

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

If none is available, the backend still starts and runs in retrieval + LLM-only mode: verdicts come from evidence retrieval and LLM reasoning, and token attributions are skipped. `/neural-stats` reports `classifier_available: false` in that case. The default location is:

```text
factshield/backend/factshield_model/
```

This directory should contain the trained Hugging Face model artifacts such as `config.json`, tokenizer files, and model weights.

## Training The Classifier

The easiest way is the Colab notebook, which runs on a free T4 GPU and uploads the model to your Hugging Face account:

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/Quantum1663/Factshield_ai/blob/main/factshield/notebooks/train_factshield_colab.ipynb)

Then set `FACTSHIELD_MODEL_ID=<your-username>/factshield-xlmr` in `factshield/.env`.

To train locally on a GPU instead:

```bash
cd factshield/backend
python training/build_labeled_dataset.py   # downloads and merges the datasets below
python training/train_multitask.py --push-to-hub <your-username>/factshield-xlmr
```

The model is trained on two tasks at once. Each example only contributes to the task it is labeled for, so fact-check claims teach real vs. fake and hate-speech posts teach hate vs. safe.

| Source | Language | Task | Used |
| :--- | :--- | :--- | :--- |
| [LIAR](https://huggingface.co/datasets/ComplexDataLab/Misinfo_Datasets) (via Misinfo_Datasets) | English | Real / fake | All |
| [FEVER](https://huggingface.co/datasets/ComplexDataLab/Misinfo_Datasets) (via Misinfo_Datasets) | English | Real / fake | 20k sample |
| [IFND](https://huggingface.co/datasets/ComplexDataLab/Misinfo_Datasets), Indian news (via Misinfo_Datasets) | English | Real / fake | 20k sample |
| [LlamaLens-Hindi fake news](https://huggingface.co/datasets/QCRI/LlamaLens-Hindi) (CC BY-NC-SA 4.0) | Hindi | Real / fake | All |
| Bundled `data/clean_dataset.json` | English | Hate / safe | All |

`training/train_classifier.py` is the original single-dataset trainer, kept for reference.

## Environment Variables

The backend reads configuration from `factshield/.env`.

| Variable | Required | Purpose |
|---|---|---|
| `GROQ_API_KEY` | Yes for LLM reasoning | API key used by `models/reasoning.py` |
| `WHISPER_DEVICE` | No | Faster-Whisper device, defaults to `cpu` |
| `WHISPER_COMPUTE_TYPE` | No | Faster-Whisper compute type, defaults to `int8` |
| `GROQ_REASONING_MODEL` | No | Groq model for the four debate agents, defaults to `openai/gpt-oss-120b` |
| `GROQ_VISION_MODEL` | No | Groq vision model for image analysis, defaults to `qwen/qwen3.6-27b` |
| `FACTSHIELD_MODEL_PATH` | No | Folder containing the fine-tuned classifier |
| `FACTSHIELD_MODEL_ID` | No | Hugging Face Hub repo id to download the classifier from |
| `CORS_ORIGINS` | No | Comma-separated origins allowed to call the API |
| `DATABASE_URL` | No | PostgreSQL URL (`postgresql://user:pass@host/db`). Without it, a SQLite file at `backend/data/factshield.db` is used |
| `JWT_SECRET` | Yes in production | Secret that signs sign-in tokens. Without it a random one is used and everyone is signed out on restart |
| `JWT_TTL_DAYS` | No | How long a sign-in lasts, defaults to 7 |

## Accounts And Data

Anyone can check a claim without an account; those checks land in a shared public history. Signed-in users get a private history that only they can open (`GET /reports` and `/reports/{id}` are filtered by owner).

| Endpoint | Purpose |
|---|---|
| `POST /auth/register` | Create an account, returns a token |
| `POST /auth/login` | Sign in (rate limited per email), returns a token |
| `GET /auth/me` | The signed-in user and how many checks they have saved |

Send the token as `Authorization: Bearer <token>` on any request, including `POST /verify/stream`. Tables are created on startup. An old `backend/data/tasks.db` from earlier versions is imported once and renamed to `tasks.db.imported`.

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

## Deploying

`.github/workflows/deploy-cloudrun.yml` deploys to Google Cloud Run when run by hand from the Actions tab. Cloud Build builds the same Dockerfile with the classifier, embedding models and a starter FAISS index baked in (`PREBUILD_MODELS=1`), so a cold start takes seconds rather than minutes. The service scales to zero when idle, which keeps demo traffic inside Cloud Run's free tier.

One-time setup in Google Cloud:

1. Create a project (with billing enabled) and note its project id.
2. IAM & Admin > Service accounts > Create a service account with the roles Cloud Run Admin, Cloud Build Editor, Artifact Registry Admin, Service Account User, Storage Admin and Service Usage Admin. Create a JSON key for it.

Then add these repository secrets under Settings > Secrets and variables > Actions:

| Secret | Purpose |
|---|---|
| `GCP_SA_KEY` | The service account's JSON key (required) |
| `GCP_PROJECT_ID` | The Google Cloud project id (required) |
| `GROQ_API_KEY` | Groq key for the AI agents |
| `JWT_SECRET` | Long random string so sign-ins survive restarts |
| `DATABASE_URL` | Hosted Postgres, for example a free [Neon](https://neon.tech) database. Without it, data is lost whenever the instance stops |

The workflow prints the live URL in the run summary. A Hugging Face Spaces workflow (`deploy-space.yml`, run by hand) is kept for accounts with a PRO plan.

## Running Tests

```bash
cd factshield/backend
pytest tests/ -v
```

Tests use a throwaway SQLite database. To run them against PostgreSQL, set `TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/factshield_test`; CI does this with a Postgres 16 service.

The retrieval tests need a FAISS index. Build a small one first with `python -c "from rebuild_db import rebuild_database; rebuild_database(limit=100)"`. CI runs the same steps on every push and pull request (see `.github/workflows/ci.yml`), plus a frontend lint and build.

## Notes

- CORS is currently open for development.
- The in-memory cache and rate limiter reset on process restart.
- Runtime files such as `factshield/backend/data/factshield.db` are created on startup and are not committed.
