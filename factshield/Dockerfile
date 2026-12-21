# syntax=docker/dockerfile:1

# ---- Stage 1: build the Next.js frontend as a static export ----
FROM node:20-alpine AS frontend
WORKDIR /app/frontend-v3
COPY frontend-v3/package.json frontend-v3/package-lock.json ./
RUN npm ci
COPY frontend-v3/ ./
# Empty API URL = call the API on the same origin that serves the page.
ENV NEXT_PUBLIC_API_URL=""
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# ---- Stage 2: FastAPI backend that also serves the built frontend ----
FROM python:3.11-slim AS backend

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HF_HOME=/app/.cache/huggingface

RUN apt-get update \
    && apt-get install -y --no-install-recommends tesseract-ocr ffmpeg libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt ./
# CPU-only PyTorch keeps the image a few GB smaller than the default CUDA build.
RUN pip install --index-url https://download.pytorch.org/whl/cpu torch \
    && pip install -r requirements.txt

COPY backend/ ./backend/
COPY .env.example ./.env.example
COPY --from=frontend /app/frontend-v3/out ./frontend-v3/out
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

# Run as an unprivileged user (uid 1000, which Hugging Face Spaces also expects)
# that owns the folders the app writes to: the database, FAISS index and model cache.
RUN useradd --create-home --uid 1000 app \
    && mkdir -p /app/backend/data /app/.cache/huggingface \
    && chown -R app:app /app
USER app

WORKDIR /app/backend
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/system-status')" || exit 1

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
