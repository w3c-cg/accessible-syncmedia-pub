#!/usr/bin/env python3
"""Pre-record the Wuffle demo with Azure TTS and write matching WebVTT files.

Reads the panels in ../demo/full/index.xhtml in order: each panel is a
<g role="group"> in the SVG, holding its text as HTML (in <foreignObject>).
The description text and caption boxes use the narrator voice, sound effects use
the sfx voice, and each balloon (<q>) uses the voice for its data-speaker value. Voices are set in
voices.json, which can also give a line its own style, rate or pitch, keyed by its text,
or a "file" (a recorded sound, relative to this folder) to use in place of speech.

Each piece is synthesized separately, so timings come from the audio's exact
length, not from estimates. The pieces are joined with short pauses into one file.
Each demo (../demo/full/, ../demo/simple/) gets a copy of the audio and its own three
WebVTT files, next to its index.xhtml, all timed against the same audio. Each cue's
payload is JSON with a selector for what to highlight while it plays:
  panels.vtt        one cue per panel: the panel's group
  descriptions.vtt  one cue per description (<p>)
  dialog.vtt        one cue per balloon, sound effect or caption box
A piece inside a balloon's or sound effect's group (<g id>, holding its shape and
text) is selected by that group. Otherwise it is selected as the panel's group refined
by a CssSelector, e.g. ":scope > foreignObject:nth-of-type(1) > div:nth-of-type(1) >
p:nth-of-type(1)". Both pages must have the same text, since they have the same audio.

Setup: set these in the shell, or in a .env file next to this script
(values already set in the shell win):
  AZURE_SPEECH_KEY=...      # from the Speech resource in the Azure portal
  AZURE_SPEECH_REGION=...   # e.g. eastus

Usage:
  python3 build_audio.py --list-voices [en-US]   # show available voices
  python3 build_audio.py --dry-run               # show what would be spoken, no API calls
  python3 build_audio.py                         # write, in each ../demo/<name>/:
                                                 #   wuffle.mp3,
                                                 #   panels.vtt, descriptions.vtt, dialog.vtt

Clips are cached in .cache/, keyed by voice and text, so a rerun only pays for
pieces that changed. Needs only the Python standard library; ffmpeg is used to
make an MP3 if it is installed, otherwise the output is WAV.
"""

import argparse
import hashlib
import html
import json
import os
import re
import shutil
import ssl
import subprocess
import sys
import urllib.error
import urllib.request
import wave
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEMO = HERE.parent / "demo"
PAGES = ["full", "simple"]     # ../demo/<name>/index.xhtml; the first is read for the audio
VOICES = HERE / "voices.json"
CACHE = HERE / ".cache"
OUT_NAME = "wuffle"

OUTPUT_FORMAT = "riff-24khz-16bit-mono-pcm"
PAUSE_WITHIN_PANEL = 0.35   # seconds between pieces in the same panel
PAUSE_BETWEEN_PANELS = 0.8  # seconds before each new panel

SPEAKER_NAMES = {"narrator": "Narrator", "sfx": "Sound effect",
                 "wuffle": "Wuffle", "debbita": "Debbita", "pui-pui": "Pui Pui"}


# --- Reading the page -------------------------------------------------------

XHTML_NS = "{http://www.w3.org/1999/xhtml}"
SVG_NS = "{http://www.w3.org/2000/svg}"
EPUB_TYPE = "{http://www.idpf.org/2007/ops}type"
SPOKEN = ("p", "q", "i", "small")


def read_page(name):
    """The page's spoken pieces in reading order, each with "targets": the selectors
    to highlight while it plays, and "panel_targets" for its panel.

    Each panel is a <g role="group"> with an id. Inside it, in order, the spoken
    elements: <p> (description) and <small> (caption box) in the narrator voice,
    <i epub:type="sound-area"> in the sfx voice, and <q> in the voice for its
    data-speaker. A piece inside a balloon's or sound effect's <g id> is selected by
    that group (shape and text together); otherwise by the panel's group refined by
    a CssSelector down to the element."""
    root = ET.parse(DEMO / name / "index.xhtml").getroot()
    parent = {child: el for el in root.iter() for child in el}

    def step(el):
        same = [c for c in parent[el] if c.tag == el.tag]
        return f"{el.tag.split('}')[1]}:nth-of-type({same.index(el) + 1})"

    segments = []
    for region in root.iter(SVG_NS + "g"):
        if region.get("role") != "group":
            continue
        panel = region.get("id")
        for el in region.iter():
            tag = el.tag.removeprefix(XHTML_NS)
            if tag not in SPOKEN:
                continue
            path, up = [], el
            while up is not region and not (up.tag == SVG_NS + "g" and up.get("id")):
                path.insert(0, step(up))
                up = parent[up]
            sel = {"type": "FragmentSelector", "value": up.get("id")}
            if up is region:
                sel["refinedBy"] = {"type": "CssSelector", "value": ":scope > " + " > ".join(path)}
            speaker = el.get("data-speaker") or (
                "sfx" if el.get(EPUB_TYPE) == "sound-area" else "narrator")
            segments.append({
                "panel": panel, "speaker": speaker,
                "text": " ".join("".join(el.itertext()).split()),
                "selector": sel, "targets": [sel],
                "track": "descriptions" if tag == "p" else "dialog",
                "panel_targets": [{"type": "FragmentSelector", "value": panel}]})
    return segments


# --- Azure ------------------------------------------------------------------

def load_dotenv(path=HERE / ".env"):
    """Minimal .env reader: KEY=value lines, # comments, optional quotes."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip().removeprefix("export ").strip()
        value = value.strip().strip('"').strip("'")
        os.environ.setdefault(key, value)


def azure_settings():
    load_dotenv()
    key = os.environ.get("AZURE_SPEECH_KEY")
    region = os.environ.get("AZURE_SPEECH_REGION")
    if not key or not region:
        sys.exit("Set AZURE_SPEECH_KEY and AZURE_SPEECH_REGION first.")
    return key, region


def tls_context():
    """Verified TLS. A python.org install on macOS may ship with no root
    certificates; if so, use the system bundle in /etc/ssl/cert.pem."""
    ctx = ssl.create_default_context()
    if ctx.cert_store_stats()["x509_ca"] == 0 and Path("/etc/ssl/cert.pem").exists():
        ctx.load_verify_locations("/etc/ssl/cert.pem")
    return ctx


def azure_request(url, key, data=None, headers=None):
    req = urllib.request.Request(url, data=data, headers={
        "Ocp-Apim-Subscription-Key": key,
        "User-Agent": "syncmedia-demo-tts",
        **(headers or {}),
    })
    try:
        with urllib.request.urlopen(req, timeout=60, context=tls_context()) as resp:
            return resp.read()
    except urllib.error.HTTPError as e:
        sys.exit(f"Azure returned {e.code}: {e.read().decode(errors='replace')[:500]}")
    except urllib.error.URLError as e:
        hint = ""
        if "CERTIFICATE_VERIFY_FAILED" in str(e.reason):
            hint = ("\nThis Python has no root certificates. Set SSL_CERT_FILE to a CA bundle, "
                    "or install them (python3 -m pip install certifi).")
        sys.exit(f"Could not reach {url}: {e.reason}{hint}")


def list_voices(locale):
    key, region = azure_settings()
    url = f"https://{region}.tts.speech.microsoft.com/cognitiveservices/voices/list"
    voices = json.loads(azure_request(url, key))
    for v in voices:
        if locale and v["Locale"].lower() != locale.lower():
            continue
        styles = ", ".join(v.get("StyleList", []))
        print(f'{v["ShortName"]:<40} {v["Gender"]:<7} {styles}')


def ssml(text, voice):
    """voice is {"name": ..., optional "style", "rate", "pitch"}."""
    body = html.escape(text, quote=False)
    prosody = {k: voice[k] for k in ("rate", "pitch") if k in voice}
    if prosody:
        attrs = " ".join(f'{k}="{v}"' for k, v in prosody.items())
        body = f"<prosody {attrs}>{body}</prosody>"
    if "style" in voice:
        body = f'<mstts:express-as style="{voice["style"]}">{body}</mstts:express-as>'
    return ('<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" '
            'xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="en-US">'
            f'<voice name="{voice["name"]}">{body}</voice></speak>')


def synthesize(doc, key, region):
    """Returns the path of a cached WAV clip for this SSML."""
    CACHE.mkdir(exist_ok=True)
    path = CACHE / (hashlib.sha256(doc.encode()).hexdigest()[:16] + ".wav")
    if not path.exists():
        url = f"https://{region}.tts.speech.microsoft.com/cognitiveservices/v1"
        audio = azure_request(url, key, data=doc.encode("utf-8"), headers={
            "Content-Type": "application/ssml+xml",
            "X-Microsoft-OutputFormat": OUTPUT_FORMAT,
        })
        path.write_bytes(audio)
    return path


def recorded_clip(file):
    """Converts a sound file (path relative to this folder) to the same WAV format
    as the synthesized clips, so it can be joined in. Returns the cached path."""
    src = (HERE / file).resolve()
    if not src.exists():
        sys.exit(f"Sound file not found: {src}")
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg is needed to use sound files.")
    CACHE.mkdir(exist_ok=True)
    key = f"{src}:{src.stat().st_mtime_ns}"
    path = CACHE / ("file-" + hashlib.sha256(key.encode()).hexdigest()[:16] + ".wav")
    if not path.exists():
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(src),
                        "-ar", "24000", "-ac", "1", "-sample_fmt", "s16", str(path)], check=True)
    return path


# --- Output -----------------------------------------------------------------

def timestamp(seconds):
    ms = round(seconds * 1000)
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02}:{m:02}:{s:02}.{ms:03}"


def vtt_text(text):
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def payload(targets):
    sel = targets[0] if len(targets) == 1 else targets
    return json.dumps({"selector": sel}, ensure_ascii=False, separators=(",", ":"))


def write_tracks(name, segments):
    """Writes ../demo/<name>/panels.vtt, descriptions.vtt and dialog.vtt. segments are
    that page's pieces, with start and end times."""
    out = DEMO / name
    panels = []
    for seg in segments:
        if panels and panels[-1]["id"] == seg["panel"]:
            panels[-1]["end"] = seg["end"]
        else:
            panels.append({"id": seg["panel"], "start": seg["start"], "end": seg["end"],
                           "targets": seg["panel_targets"]})
    tracks = {"panels": panels,
              "descriptions": [s for s in segments if s["track"] == "descriptions"],
              "dialog": [s for s in segments if s["track"] == "dialog"]}
    for track, cues in tracks.items():
        lines = ["WEBVTT", ""]
        for n, cue in enumerate(cues, 1):
            lines += [str(n), f'{timestamp(cue["start"])} --> {timestamp(cue["end"])}',
                      payload(cue["targets"]), ""]
        (out / f"{track}.vtt").write_text("\n".join(lines), encoding="utf-8")
    return {track: len(cues) for track, cues in tracks.items()}


def build(pages, voices):
    segments = pages[PAGES[0]]
    key, region = azure_settings()
    CACHE.mkdir(exist_ok=True)
    wav_path = CACHE / f"{OUT_NAME}.wav"
    params = None
    t = 0.0

    with wave.open(str(wav_path), "wb") as out:
        previous_panel = None
        for seg in segments:
            if "file" in seg["voice"]:
                clip = recorded_clip(seg["voice"]["file"])
            else:
                clip = synthesize(ssml(seg["text"], seg["voice"]), key, region)
            with wave.open(str(clip), "rb") as w:
                if params is None:
                    params = w.getparams()
                    out.setparams(params)
                frames = w.readframes(w.getnframes())

            if previous_panel is not None:
                pause = PAUSE_BETWEEN_PANELS if seg["panel"] != previous_panel else PAUSE_WITHIN_PANEL
                silence = int(params.framerate * pause)
                out.writeframes(b"\x00" * silence * params.sampwidth * params.nchannels)
                t += silence / params.framerate
            previous_panel = seg["panel"]

            start = t
            out.writeframes(frames)
            t += len(frames) / (params.sampwidth * params.nchannels) / params.framerate
            seg["start"], seg["end"] = start, t
            print(f'{timestamp(start)}  {seg["panel"]:<4} {seg["speaker"]:<9} {seg["text"][:50]}')

    # Each page's tracks. The pages have the same pieces, so they share the times.
    counts = {}
    for name, page_segments in pages.items():
        for seg, timed in zip(page_segments, segments):
            seg["start"], seg["end"] = timed["start"], timed["end"]
        counts[name] = write_tracks(name, page_segments)

    # The audio, made once and copied into each demo.
    audio_path = wav_path
    if shutil.which("ffmpeg"):
        audio_path = CACHE / f"{OUT_NAME}.mp3"
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav_path),
                        "-codec:a", "libmp3lame", "-b:a", "64k", str(audio_path)], check=True)
        wav_path.unlink()
    for name in pages:
        shutil.copyfile(audio_path, DEMO / name / audio_path.name)
    audio_path.unlink()

    print(f"\nAudio: {audio_path.name} ({timestamp(t)})")
    for name, c in counts.items():
        print(f"  {DEMO / name}: {audio_path.name}, "
              + ", ".join(f"{k}.vtt ({v} cues)" for k, v in c.items()))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--list-voices", nargs="?", const="en-US", metavar="LOCALE",
                    help="list Azure voices for a locale (default en-US) and exit")
    ap.add_argument("--dry-run", action="store_true",
                    help="show the pieces and voices without calling Azure")
    args = ap.parse_args()

    if args.list_voices:
        list_voices(args.list_voices)
        return

    voices = json.loads(VOICES.read_text(encoding="utf-8"))
    lines = voices.pop("lines", {})
    pages = {name: read_page(name) for name in PAGES}
    segments = pages[PAGES[0]]
    for name, other in pages.items():
        if [(s["text"], s["track"]) for s in other] != [(s["text"], s["track"]) for s in segments]:
            sys.exit(f"{name}/index.xhtml does not have the same text as {PAGES[0]}/index.xhtml")
    missing = {s["speaker"] for s in segments} - voices.keys()
    if missing:
        sys.exit(f"voices.json has no voice for: {', '.join(sorted(missing))}")

    # A line's own settings (style, rate, pitch) override its speaker's.
    for seg in segments:
        seg["voice"] = {**voices[seg["speaker"]], **lines.get(seg["text"], {})}
    unmatched = set(lines) - {seg["text"] for seg in segments}
    for text in sorted(unmatched):
        print(f'warning: voices.json line not found on the page: "{text}"', file=sys.stderr)

    if args.dry_run:
        for seg in segments:
            v = seg["voice"]
            extra = " ".join(f"{k}={v[k]}" for k in ("file", "style", "rate", "pitch") if k in v)
            print(f'{seg["panel"]:<4} {v["name"]:<20} {extra:<28} {seg["text"]}')
        print(f"\n{len(segments)} pieces, {sum(len(s['text']) for s in segments)} characters")
        return

    build(pages, voices)


if __name__ == "__main__":
    main()
