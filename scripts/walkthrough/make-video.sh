#!/bin/bash
# Makes docs/walkthrough/hub-walkthrough.mp4: speaks e2e/walkthrough/script.ts with the Mac's
# own voice, records the phone walkthrough held to those lengths, then lays each clip on the
# moment its scene started. Runs on the invented test hub only.
set -euo pipefail
cd "$(dirname "$0")/../.."
VOICE="${VOICE:-Samantha}"
RATE="${RATE:-182}"
BUILD=docs/walkthrough/build
FFMPEG=$(command -v ffmpeg || echo /opt/homebrew/bin/ffmpeg)
mkdir -p "$BUILD/voice"

echo "1/3 voice ($VOICE)"
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning --import ./scripts/hub/find-typescript.ts \
  -e 'import("./e2e/walkthrough/script.ts").then(({SCENES}) => { for (const s of SCENES) console.log(s.id + "\t" + s.say) })' > "$BUILD/lines.tsv"
printf '{' > "$BUILD/durations.json"
first=1
while IFS=$'\t' read -r id line; do
  say -v "$VOICE" -r "$RATE" -o "$BUILD/voice/$id.aiff" "$line"
  seconds=$(afinfo "$BUILD/voice/$id.aiff" | awk '/estimated duration/ {print $3}')
  [ $first = 1 ] && first=0 || printf ',' >> "$BUILD/durations.json"
  printf '"%s":%s' "$id" "$seconds" >> "$BUILD/durations.json"
done < "$BUILD/lines.tsv"
printf '}\n' >> "$BUILD/durations.json"

echo "2/3 screen"
[ "${SKIP_SCREEN:-}" = 1 ] && echo "(reusing the last recording)" || \
  WALKTHROUGH=1 npx playwright test e2e/walkthrough/walkthrough.spec.ts --workers=1 --reporter=line

echo "3/3 mix"
# Scene starts come from the video's corner tags, not the wall clock (the recording drifts).
"$FFMPEG" -loglevel error -i "$BUILD/screen.webm" -vf "fps=10,crop=4:4:2:2,scale=1:1" -f rawvideo -pix_fmt rgb24 - \
  | node scripts/walkthrough/scene-starts.mjs "$BUILD/timeline.json" > "$BUILD/starts.json"
inputs=(-i "$BUILD/screen.webm")
filters=""
labels=""
n=1
while IFS=$'\t' read -r id at; do
  inputs+=(-i "$BUILD/voice/$id.aiff")
  delay=$((at + 350))
  filters+="[$n:a]adelay=${delay}|${delay}[a$n];"
  labels+="[a$n]"
  n=$((n + 1))
done < <(node -e 'for (const s of require("./'"$BUILD"'/starts.json")) console.log(s.id + "\t" + Math.round(s.at))')
filters+="${labels}amix=inputs=$((n - 1)):normalize=0,apad[voice]"
"$FFMPEG" -loglevel error -y "${inputs[@]}" -filter_complex "$filters" -map 0:v -map "[voice]" \
  -c:v libx264 -preset medium -crf 22 -pix_fmt yuv420p -c:a aac -b:a 160k -shortest -movflags +faststart \
  docs/walkthrough/hub-walkthrough.mp4
echo "done: docs/walkthrough/hub-walkthrough.mp4"
