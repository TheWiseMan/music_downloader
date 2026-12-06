#!/usr/bin/env python3
"""JSON bridge between the web server and music.py.

Reads one JSON object from stdin, prints one JSON object on stdout.
    webhelper.py fetch   {url, workdir, quality}
    webhelper.py save    {workdir, mp3, meta, cover, lyrics, outDir}
"""

import contextlib
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import re  # noqa: E402

import music  # noqa: E402

LRC_TAG = re.compile(r"\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]|<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>")
LRC_META = re.compile(r"^\[[A-Za-z#]+:[^\]]*\]$")
from yt_dlp.utils import DownloadError  # noqa: E402


def fetch(req: dict) -> dict:
    workdir = Path(req["workdir"])
    # yt-dlp/ffmpeg chatter must not pollute the JSON on stdout
    with contextlib.redirect_stdout(sys.stderr):
        mp3, cover, info = music.download(req["url"], workdir, str(req.get("quality", "192")))
    return {
        "mp3": mp3.name,
        "cover": cover.name if cover else None,
        "defaults": music.guess_defaults(info),
        "videoTitle": info.get("title") or "",
        "uploader": info.get("uploader") or "",
        "duration": info.get("duration") or 0,
        "thumbnail": info.get("thumbnail") or "",
    }


def save(req: dict) -> dict:
    workdir = Path(req["workdir"])
    mp3 = workdir / req["mp3"]
    meta = {k: (req["meta"].get(k) or "").strip() for k in
            ("title", "artist", "album", "album_artist", "year", "genre", "track")}
    cover = Path(req["cover"]) if req.get("cover") else None
    if cover and not cover.is_file():
        cover = None
    lrc = (req.get("lyrics") or "").strip()
    # Embedded lyrics get plain text; the timed version goes to the .lrc sidecar
    plain = "\n".join(LRC_TAG.sub("", line).strip() for line in lrc.splitlines()
                      if not LRC_META.match(line.strip())).strip()
    music.write_tags(mp3, meta, cover, plain)

    out_dir = Path(req["outDir"] or ".").expanduser()
    out_dir /= music.safe_filename(meta["artist"] or "Unknown Artist")
    base = f"{meta['artist']} - {meta['title']}" if meta["artist"] else meta["title"]
    out_dir.mkdir(parents=True, exist_ok=True)
    final = music.unique_path(out_dir / f"{music.safe_filename(base)}.mp3")
    shutil.move(str(mp3), final)
    if lrc:
        final.with_suffix(".lrc").write_text(lrc + "\n", encoding="utf-8")
    return {"path": str(final.resolve()), "name": final.name}


def main() -> int:
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    req = json.loads(sys.stdin.read() or "{}")
    try:
        result = {"fetch": fetch, "save": save}[cmd](req)
        print(json.dumps({"ok": True, **result}))
    except DownloadError as e:
        print(json.dumps({"ok": False, "error": f"Download failed: {e}"}))
    except Exception as e:
        print(json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
