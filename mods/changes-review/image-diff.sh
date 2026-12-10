#!/bin/sh
# Prepares an image preview for the Changes panel: before (HEAD), after (working tree)
# and a pixel difference, as PNGs in <out>. Prints "before W H", "after W H", "diff N" lines.
# Usage: image-diff.sh <repo root> <path in repo> <out dir> <id> <before: 1|0> <after: 1|0>
set -u
for tool in convert identify compare; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "ImageMagick is required ($tool is missing)" >&2
    exit 1
  fi
done
root=$1 path=$2 out=$3 id=$4 want_before=$5 want_after=$6
ext=$(printf '%s' "${path##*.}" | tr 'A-Z' 'a-z')
mkdir -p "$out" && rm -f "$out"/*.png "$out"/*.svg
b="$out/$id-before.png" a="$out/$id-after.png" d="$out/$id-diff.png"

size() { identify -format '%w %h' "$1[0]" 2>/dev/null; }

if [ "$want_before" = 1 ] && git -C "$root" show "HEAD:$path" 2>/dev/null | convert "$ext:-[0]" "png:$b" 2>/dev/null; then
  echo "before $(size "$b")"
fi
if [ "$want_after" = 1 ] && convert "$root/$path[0]" "png:$a" 2>/dev/null; then
  echo "after $(size "$a")"
fi
if [ -f "$b" ] && [ -f "$a" ]; then
  # Pad both to the larger canvas, so images of different sizes still compare.
  w=$(identify -format '%w\n' "$b" "$a" | sort -n | tail -1)
  h=$(identify -format '%h\n' "$b" "$a" | sort -n | tail -1)
  pb="$out/$id-pb.png" pa="$out/$id-pa.png"
  convert "$b" -background none -gravity northwest -extent "${w}x${h}" "png:$pb"
  convert "$a" -background none -gravity northwest -extent "${w}x${h}" "png:$pa"
  n=$(compare -metric AE "$pb" "$pa" "png:$d" 2>&1 >/dev/null | awk '{print $1}')
  rm -f "$pb" "$pa"
  echo "diff ${n:-0}"
fi
exit 0
