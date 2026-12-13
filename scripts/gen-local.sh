#!/usr/bin/env bash
# Start a local FLUX.2 [klein] 4B image-edit server (stable-diffusion.cpp sd-server)
# for Darkroom's generative fill. Setup (build and weights, about 7.5 GB): docs/GENERATIVE.md.
#
# Listens on 127.0.0.1:7861 (the app reads DARKROOM_GEN_URL, default
# http://127.0.0.1:7861). Runs in the foreground under a systemd user scope
# (5 GB RAM cap, nice 19); Ctrl+C or `kill <pid>` stops it.
# Log: $DARKROOM_MODELS/sd-server.log
#
# Edit request (synchronous, returns base64 PNG in .images[0]):
#   POST http://127.0.0.1:7861/sdapi/v1/txt2img
#   {"prompt": "...", "extra_images": ["<base64 png>"], "width": 512, "height": 384,
#    "steps": 4, "cfg_scale": 1, "seed": 42}
# To keep model paths out of the returned PNG's text chunks, append to the prompt:
#   <sd_cpp_extra_args>{"embed_image_metadata":false}</sd_cpp_extra_args>
set -euo pipefail

MODELS="${DARKROOM_MODELS:-$HOME/.cache/darkroom-models}"
HOST="${GEN_LOCAL_HOST:-127.0.0.1}"
PORT="${GEN_LOCAL_PORT:-7861}"

BIN="$MODELS/sd.cpp/build/bin/sd-server"
W="$MODELS/weights"
DIFFUSION="$W/flux-2-klein-4b-Q4_K_M.gguf"
LLM="$W/Qwen3-4B-Q4_K_M.gguf"
VAE="$W/flux2-vae.safetensors"
LOG="$MODELS/sd-server.log"
WORK="$MODELS/server-work"

for f in "$BIN" "$DIFFUSION" "$LLM" "$VAE"; do
  if [[ ! -e "$f" ]]; then
    echo "gen-local: missing $f (see setup notes; models dir: $MODELS)" >&2
    exit 1
  fi
done

if curl -fsS -o /dev/null --max-time 2 "http://$HOST:$PORT/v1/models" 2>/dev/null; then
  echo "gen-local: something is already listening on $HOST:$PORT" >&2
  exit 1
fi

mkdir -p "$WORK/output" "$WORK/dgl" "$WORK/models"
cd "$WORK"

# If the GPU is shared with other local jobs, set DARKROOM_GPU_LOCK to a lock file: the server holds it while it runs.
LOCK=()
if [[ -n "${DARKROOM_GPU_LOCK:-}" ]]; then
  mkdir -p "$(dirname "$DARKROOM_GPU_LOCK")"
  LOCK=(flock "$DARKROOM_GPU_LOCK")
  echo "gen-local: waiting for the GPU lock"
fi

echo "DARKROOM_GEN_URL=http://$HOST:$PORT"
echo "gen-local: starting sd-server (log: $LOG)"
exec "${LOCK[@]}" systemd-run --user --scope -p MemoryMax=5G --quiet \
  nice -n 19 "$BIN" \
  --listen-ip "$HOST" --listen-port "$PORT" \
  --model-dir "$WORK/models" \
  --output-dir "$WORK/output" \
  --dgl-dir "$WORK/dgl" \
  --diffusion-model "$DIFFUSION" \
  --llm "$LLM" \
  --vae "$VAE" \
  --cfg-scale 1.0 \
  --steps 4 \
  --sampling-method euler \
  "$@" >>"$LOG" 2>&1
