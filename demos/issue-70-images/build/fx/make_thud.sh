#!/bin/sh
# Builds thud.wav (panel 12, Wuffle falling) by layering Kenney one-shots in time:
# a stumble, the body hitting the floor, then smaller flops as he settles.
# Each input is "file delay_ms volume". Edit the list and rerun to tweak.
set -e
cd "$(dirname "$0")"
A=kenney_impact-sounds/Audio

set -- \
  "$A/footstep_wood_001.ogg       0    0.6" \
  "$A/footstep_wood_003.ogg     140    0.7" \
  "$A/impactSoft_heavy_000.ogg  330    1.0" \
  "$A/impactPlank_medium_000.ogg 340   0.8" \
  "$A/impactSoft_medium_002.ogg 640    0.6" \
  "$A/impactSoft_medium_000.ogg 900    0.35"

inputs=""; filters=""; mix=""; i=0
for spec in "$@"; do
  set -- $spec
  inputs="$inputs -i $1"
  filters="$filters[$i:a]aformat=sample_rates=48000:channel_layouts=mono,adelay=$2,volume=$3[s$i];"
  mix="$mix[s$i]"
  i=$((i + 1))
done

ffmpeg -y -loglevel error $inputs \
  -filter_complex "${filters}${mix}amix=inputs=$i:normalize=0:duration=longest,volume=0.75,lowpass=f=6000,afade=t=out:st=1.0:d=0.3[out]" \
  -map "[out]" thud.wav
echo "wrote fx/thud.wav"
