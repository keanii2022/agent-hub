#!/bin/sh
# Pack crew_bodies.py strips into the WebP sprite sheets Home plays.
# tools/blender/crew_sprites.sh <frames dir>
# WebP alpha plays on iPhone Safari; alpha video doesn't, which is why these are sheets.
set -e
frames="$1"; out="$(dirname "$0")/../../phone/versions/home"
for strip in "$frames"/*/*.png; do
  id=$(basename "$(dirname "$strip")"); anim=$(basename "$strip" .png)
  cwebp -quiet -q 78 -alpha_q 85 -m 6 -sharp_yuv "$strip" -o "$out/$anim-$id.webp"
done
