#!/usr/bin/env bash
# Darkroom film: prep (per-beat clips from the takes), render (Remotion, silent), mix (voice + CC0 music), review frames.
#   ./render.sh                 # prep render mix frames
#   STEPS="mix frames" ./render.sh
#   FILM=v2 ./render.sh         # film v2: timeline-v2.json, composition story-v2 -> out/darkroom-demo-v2.mp4
#   FILM=v3 RENDER_MEM=5G ./render.sh   # film v3: timeline-v3.json, story-v3 -> out/darkroom-demo-v3.mp4 (RENDER_MEM: the scope cap)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here"
STEPS="${STEPS:-prep render mix frames}"
LOCK="${RENDER_LOCK:?set RENDER_LOCK to the shared render lock file}"
LIMIT=(flock "$LOCK" systemd-run --user --scope -q -p CPUQuota=300% -p MemoryMax=${RENDER_MEM:-3G} nice -n 19 ionice -c3)
if [[ -n "${FILM:-}" ]]; then
  TLF=timeline-$FILM.json COMP=story-$FILM SILENT=work/story-$FILM-silent.mp4 OUT=out/darkroom-demo-$FILM.mp4 TAG=-$FILM
else
  TLF=timeline.json COMP=story SILENT=work/story-silent.mp4 OUT=out/darkroom-demo.mp4 TAG=
fi
step() { [[ " $STEPS " == *" $1 "* ]]; }
mkdir -p out work
if step prep; then
  flock "$LOCK" python3 -I prep.py
fi
if step render; then
  # in parts of PART frames (one Remotion process each keeps memory under the cap), then joined without re-encoding
  total=$(node -e "const t=require('./film/src/'+process.argv[1]);console.log(Math.round(t.duration*t.fps))" "$TLF")
  PART=${PART:-450}
  rm -f work/part$TAG-*.mp4 work/parts$TAG.txt
  for ((s = 0; s < total; s += PART)); do
    e=$((s + PART - 1 < total - 1 ? s + PART - 1 : total - 1))
    part=$(printf "work/part$TAG-%04d.mp4" "$s")
    (cd film && "${LIMIT[@]}" node_modules/.bin/remotion render src/index.ts "$COMP" "../$part" \
      --codec h264 --crf 17 --x264-preset medium --pixel-format yuv420p --muted \
      --concurrency "${CONCURRENCY:-1}" --offthreadvideo-cache-size-in-bytes 200000000 \
      --offthreadvideo-video-threads 1 --timeout 120000 --frames "$s-$e" --log error)
    echo "file '$(basename "$part")'" >> work/parts$TAG.txt
  done
  "${LIMIT[@]}" ffmpeg -nostdin -v error -y -f concat -safe 0 -i work/parts$TAG.txt -c copy "$SILENT"
fi
if step mix; then
  "${LIMIT[@]}" python3 -I mix.py "$SILENT" work/ChillLofiR_0.mp3 "$OUT" work/mix$TAG
fi
if step frames; then
  rm -rf work/frames$TAG && mkdir -p work/frames$TAG
  "${LIMIT[@]}" ffmpeg -nostdin -v error -threads 3 -i "$OUT" -vf "fps=1/2,scale=960:-2" -q:v 3 -start_number 0 work/frames$TAG/t%02d.jpg
  ls work/frames$TAG | wc -l | xargs echo "review frames:"
fi
ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT" 2>/dev/null | xargs echo "$OUT"
