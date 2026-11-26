# Sound effects

Used in place of speech for the sound effects, via `"file"` entries in `../voices.json`.

| Effect | File | Source |
|---|---|---|
| Thwack! (panel 11) | `kenney_impact-sounds/Audio/impactPlate_heavy_004.ogg` | [Kenney Impact Sounds](https://kenney.nl/assets/impact-sounds), CC0 |
| Thud! (panel 12) | `thud.wav` | Built from Kenney Impact Sounds (CC0) by `make_thud.sh` |
| Wissss! (panel 14) | `wissss.wav` | Generated (below) |

`thud.wav` layers several Kenney one-shots in time (a stumble, the body hitting the
floor, smaller flops as he settles). Edit the list of files, delays and volumes in
`make_thud.sh` and run `sh make_thud.sh` to change it.

`wissss.wav` is band-passed white noise with a fast fade-in and a long exponential
fade-out, so it trails away. To remake or tweak it:

```sh
ffmpeg -y -f lavfi -i "anoisesrc=color=white:duration=3.5:amplitude=0.5:sample_rate=48000:seed=7" \
  -af "highpass=f=4000,lowpass=f=10000,afade=t=in:d=0.08,afade=t=out:st=0.4:d=3.1:curve=exp,volume=1.5" \
  -ac 1 wissss.wav
```

- Longer tail: raise `duration` and the fade-out `d`.
- Softer or less sharp: lower `highpass` (more "shh") or `volume`.
- Brighter, more "sss": raise `highpass`.
