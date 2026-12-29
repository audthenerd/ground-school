#!/bin/sh
# Run the service with the Python environment and model that README.md installs.
# They live outside the repository: a virtual environment inside it links to a
# file outside the project, which makes `next build` fail.
home="$HOME/.ground-school-voice"
KOKORO_MODEL_DIR="$home/model" exec "$home/venv/bin/python" "$(dirname "$0")/server.py" --load
