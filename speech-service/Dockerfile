# Kokoro narration service. The voice model is baked in, so the running
# container needs no internet access.
FROM python:3.13-slim-bookworm

WORKDIR /app
COPY requirements.txt fetch_model.py ./
RUN pip install --no-cache-dir -r requirements.txt && python fetch_model.py /app/model
COPY server.py ./

ENV KOKORO_HOST=0.0.0.0
RUN useradd --system speech
USER speech
EXPOSE 13305
CMD ["python", "server.py"]
