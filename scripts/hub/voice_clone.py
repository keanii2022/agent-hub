"""Speaks lines in the owner's own voice with Chatterbox, kept loaded between lines.

The hub starts this once and talks to it over stdin/stdout, one JSON line each way:
  in:  {"text": "...", "clip": "/path/to/clip.wav", "exaggeration": 0.5, "cfg_weight": 0.5, "temperature": 0.8}
  out: {"sampleRate": 24000, "samples": "<base64 float32 little-endian>"} or {"error": "..."}
Loading the model takes seconds; a fresh process per line would pay that every time.
"""

import base64
import json
import os
import sys

import mlx.core as mx
import numpy as np
from mlx_audio.tts.utils import load_model
from mlx_audio.utils import load_audio

MODEL = "mlx-community/chatterbox-fp16"

model = load_model(model_path=MODEL)
clips: dict = {}


def conditionals_of(clip: str, exaggeration: float):
    # A clip's voice is worked out once; that's most of a short line's cost.
    key = (clip, os.path.getmtime(clip), exaggeration)
    if key not in clips:
        audio = load_audio(clip, sample_rate=model.sample_rate)
        clips[key] = model.prepare_conditionals(audio, model.sample_rate, exaggeration)
    return clips[key]


def speak(ask: dict) -> dict:
    exaggeration = float(ask.get("exaggeration", 0.5))
    conds = conditionals_of(ask["clip"], exaggeration)
    parts = [np.array(result.audio, dtype=np.float32) for result in model.generate(text=ask["text"], conds=conds, exaggeration=exaggeration, cfg_weight=float(ask.get("cfg_weight", 0.5)), temperature=float(ask.get("temperature", 0.8)), verbose=False)]
    samples = np.concatenate(parts) if parts else np.zeros(1, dtype=np.float32)
    return {"sampleRate": model.sample_rate, "samples": base64.b64encode(samples.astype("<f4").tobytes()).decode()}


print(json.dumps({"ready": True}), flush=True)
for line in sys.stdin:
    try:
        answer = speak(json.loads(line))
    except Exception as error:  # one bad line must not take the voice down
        answer = {"error": str(error)}
    print(json.dumps(answer), flush=True)
    mx.clear_cache()
