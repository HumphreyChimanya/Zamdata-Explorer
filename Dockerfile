FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
RUN python scripts/fetch_assets.py
RUN useradd --create-home app && chown -R app /app
USER app
# Demo deployment: builds the clearly-marked DEMO bulletins and ingests them at start-up.
# For real bulletins, set DEMO_DATA=0 and mount data/raw with the PDFs.
ENV DEMO_DATA=1 PORT=8000
CMD ["sh", "-c", "if [ \"$DEMO_DATA\" = 1 ]; then python scripts/make_demo_bulletins.py; fi && python -m zamdata.ingest 'data/raw/*.pdf' && exec uvicorn zamdata.api:app --host 0.0.0.0 --port ${PORT}"]
