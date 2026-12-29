"""Download the Kokoro model and two British voices (about 330 MB, Apache 2.0) to a folder."""

import os
import sys
import urllib.request

import numpy as np

# Pinned to one revision, so a rebuild gets the same files.
SOURCE = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231"
VOICES = ("bf_emma", "bm_george")


def fetch(name, target):
    urllib.request.urlretrieve(f"{SOURCE}/{name}", target + ".part")
    os.replace(target + ".part", target)


def main():
    folder = sys.argv[1]
    os.makedirs(folder, exist_ok=True)
    voices = {}
    for voice in VOICES:
        path = os.path.join(folder, voice + ".bin")
        fetch(f"voices/{voice}.bin", path)
        voices[voice] = np.fromfile(path, dtype=np.float32).reshape(-1, 1, 256)
        os.remove(path)
    np.savez(os.path.join(folder, "voices.npz"), **voices)
    fetch("onnx/model.onnx", os.path.join(folder, "model.onnx"))


if __name__ == "__main__":
    main()
