#!/usr/bin/env python3
"""Pre-record the Wuffle demo with Azure TTS and write matching WebVTT files.

Reads each panel's description (<li id="pN-d">) in ../demo/index.xhtml in order.
The description text and caption boxes use the narrator voice, sound effects use
the sfx voice, and each balloon (<q>) uses the voice for its data-speaker value. Voices are set in
voices.json, which can also give a line its own style, rate or pitch, keyed by its text,
or a "file" (a recorded sound, relative to this folder) to use in place of speech.

Each piece is synthesized separately, so timings come from the audio's exact
length, not from estimates. The pieces are joined with short pauses into one file.
There are two WebVTT files, both timed against the same audio:
descriptions.vtt has the descriptions (the <p> in each list item), and dialog.vtt
has everything else (balloons, sound effects, caption boxes). Each has one cue per
spoken piece, whose payload is JSON with a selector for that piece in the page,
e.g. {"selector":{"type":"FragmentSelector","value":"p2-b1-d"}} for a balloon, or
the list item refined by a CssSelector (":scope > p:nth-of-type(1)") for a
description.

Setup: set these in the shell, or in a .env file next to this script
(values already set in the shell win):
  AZURE_SPEECH_KEY=...      # from the Speech resource in the Azure portal
  AZURE_SPEECH_REGION=...   # e.g. eastus

Usage:
  python3 build_audio.py --list-voices [en-US]   # show available voices
  python3 build_audio.py --dry-run               # show what would be spoken, no API calls
  python3 build_audio.py                         # write ../demo/audio/: wuffle.mp3,
                                                 #   descriptions.vtt, dialog.vtt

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
from html.parser import HTMLParser
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEMO = HERE.parent / "demo"
PAGE = DEMO / "index.xhtml"
VOICES = HERE / "voices.json"
CACHE = HERE / ".cache"
OUT_DIR = DEMO / "audio"
OUT_NAME = "wuffle"

OUTPUT_FORMAT = "riff-24khz-16bit-mono-pcm"
PAUSE_WITHIN_PANEL = 0.35   # seconds between pieces in the same panel
PAUSE_BETWEEN_PANELS = 0.8  # seconds before each new panel

PANEL_ITEM = re.compile(r"^(p\d+)-d$")
SPEAKER_NAMES = {"narrator": "Narrator", "sfx": "Sound effect",
                 "wuffle": "Wuffle", "debbita": "Debbita", "pui-pui": "Pui Pui"}


# --- Reading the page -------------------------------------------------------

class SegmentParser(HTMLParser):
    """Splits each panel description into spoken pieces, in document order, and
    records a selector for each one.

    The description (<p>) and caption boxes (<small>) are narrator pieces; sound
    effects (epub:type="sound-area") use the "sfx" voice; each <q> is a piece for its
    data-speaker. The crop <svg>, the visible speaker labels and the
    screen-reader-only "Panel N" are skipped.

    Selectors: an element with an id is selected by it (FragmentSelector); otherwise
    the list item (pN-d) is selected and refined with a CssSelector for the child,
    e.g. ":scope > p:nth-of-type(1)".
    """

    SPOKEN = ("p", "q", "i", "small")

    def __init__(self):
        super().__init__()
        self.segments = []
        self.panel = None
        self.stack = []        # open elements inside the list item
        self.counts = {}       # tag -> how many direct children of that type so far
        self.loose = ""        # text directly in the list item, outside any element
        self.capture = None    # [segment, tag, depth]
        self.skip = None       # [tag, depth]

    def selector(self, tag, attrs, direct):
        if attrs.get("id"):
            return {"type": "FragmentSelector", "value": attrs["id"]}
        if not direct:
            raise ValueError(f"{self.panel}: a nested <{tag}> needs an id to be selected")
        n = self.counts.get(tag, 0) + 1
        self.counts[tag] = n
        return {"type": "FragmentSelector", "value": f"{self.panel}-d",
                "refinedBy": {"type": "CssSelector", "value": f":scope > {tag}:nth-of-type({n})"}}

    def flush_loose(self):
        if self.loose.strip():
            self.segments.append({"panel": self.panel, "speaker": "narrator", "text": self.loose,
                                  "selector": {"type": "FragmentSelector", "value": f"{self.panel}-d"}})
        self.loose = ""

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if self.panel is None:
            m = PANEL_ITEM.match(attrs.get("id") or "")
            if tag == "li" and m:
                self.panel, self.stack, self.counts = m.group(1), [], {}
            return
        direct = not self.stack
        self.stack.append(tag)
        if direct and tag not in self.SPOKEN:
            self.counts[tag] = self.counts.get(tag, 0) + 1
        for state in (self.skip, self.capture):
            if state and tag == state[-2]:
                state[-1] += 1
        if self.skip or self.capture:
            return
        if tag == "svg" or attrs.get("class") in ("speaker", "visually-hidden"):
            self.skip = [tag, 1]
        elif tag in self.SPOKEN:
            self.flush_loose()
            speaker = attrs.get("data-speaker") or (
                "sfx" if attrs.get("epub:type") == "sound-area" else "narrator")
            seg = {"panel": self.panel, "speaker": speaker, "text": "",
                   "selector": self.selector(tag, attrs, direct),
                   "track": "descriptions" if tag == "p" else "dialog"}
            self.segments.append(seg)
            self.capture = [seg, tag, 1]

    def handle_endtag(self, tag):
        if self.panel is None:
            return
        if self.stack and self.stack[-1] == tag:
            self.stack.pop()
        for name in ("skip", "capture"):
            state = getattr(self, name)
            if state and tag == state[-2]:
                state[-1] -= 1
                if state[-1] == 0:
                    setattr(self, name, None)
                return
        if tag == "li" and not self.skip and not self.capture:
            self.flush_loose()
            self.panel = None

    def handle_data(self, data):
        if self.panel is None or self.skip:
            return
        if self.capture:
            self.capture[0]["text"] += data
        else:
            self.loose += data


def read_segments():
    parser = SegmentParser()
    parser.feed(PAGE.read_text(encoding="utf-8"))
    for seg in parser.segments:
        seg["text"] = " ".join(seg["text"].split())
    return parser.segments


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


def build(segments, voices):
    key, region = azure_settings()
    OUT_DIR.mkdir(exist_ok=True)
    wav_path = OUT_DIR / f"{OUT_NAME}.wav"
    cues = []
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
            if cues and cues[-1]["panel"] == seg["panel"]:
                cues[-1]["end"] = t
                cues[-1]["pieces"].append(seg)
            else:
                cues.append({"panel": seg["panel"], "start": start, "end": t, "pieces": [seg]})
            print(f'{timestamp(start)}  {seg["panel"]:<4} {seg["speaker"]:<9} {seg["text"][:50]}')

    # Two files, descriptions and dialog: one numbered cue per spoken piece, in
    # order, each with a one-line JSON payload whose selector points at the piece.
    counts = {}
    for name in ("descriptions", "dialog"):
        lines = ["WEBVTT", ""]
        n = 0
        for cue in cues:
            for seg in cue["pieces"]:
                if seg.get("track", "descriptions") != name:
                    continue
                n += 1
                payload = json.dumps({"selector": seg["selector"]}, ensure_ascii=False,
                                     separators=(",", ":"))
                lines += [str(n), f'{timestamp(seg["start"])} --> {timestamp(seg["end"])}',
                          payload, ""]
        (OUT_DIR / f"{name}.vtt").write_text("\n".join(lines), encoding="utf-8")
        counts[name] = n

    audio_path = wav_path
    if shutil.which("ffmpeg"):
        audio_path = OUT_DIR / f"{OUT_NAME}.mp3"
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav_path),
                        "-codec:a", "libmp3lame", "-b:a", "64k", str(audio_path)], check=True)
        wav_path.unlink()

    print(f"\nWrote {audio_path} ({timestamp(t)})\n  and in {OUT_DIR}: "
          f"descriptions.vtt ({counts['descriptions']} cues), dialog.vtt ({counts['dialog']} cues)")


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
    segments = read_segments()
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

    build(segments, voices)


if __name__ == "__main__":
    main()
