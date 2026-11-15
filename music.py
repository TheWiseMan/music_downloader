#!/usr/bin/env python3
"""Interactive YouTube -> MP3 downloader with ID3 tagging, cover art and lyrics.

Requirements:
    pip install yt-dlp mutagen
    ffmpeg installed and on your PATH

Usage:
    python youtube_mp3_tagger.py [-o OUTPUT_DIR] [-q KBPS]

The script loops: it asks for a URL, downloads the audio, lets you edit the
metadata (defaults come from the video), then adds cover art and lyrics.
Press Enter on an empty URL prompt (or Ctrl+C) to quit.
"""

import argparse
import re
import shutil
import sys
import tempfile
from pathlib import Path

from mutagen.id3 import (
    APIC, ID3, TALB, TCON, TDRC, TIT2, TPE1, TPE2, TRCK, USLT, ID3NoHeaderError,
)
from yt_dlp import YoutubeDL
from yt_dlp.utils import DownloadError


# ---------------------------------------------------------------- helpers

def ask(label: str, default: str = "") -> str:
    """Prompt with a default. Enter keeps it, '-' clears it, anything else replaces it."""
    suffix = f" [{default}]" if default else ""
    value = input(f"{label}{suffix}: ").strip()
    if value == "-":
        return ""
    return value or default


def safe_filename(name: str) -> str:
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip(" .")
    return name or "untitled"


def guess_defaults(info: dict) -> dict:
    """Build default metadata from what yt-dlp knows about the video."""
    title = info.get("track") or info.get("title") or ""
    artist = info.get("artist") or info.get("creator") or ""
    if not artist:
        artist = re.sub(r"\s*-\s*Topic$", "", info.get("uploader") or "")

    # "Artist - Title" is a very common YouTube naming pattern
    if not info.get("track") and " - " in title:
        left, right = title.split(" - ", 1)
        artist, title = left.strip(), right.strip()

    year = str(info.get("release_year") or "")
    if not year and info.get("upload_date"):
        year = info["upload_date"][:4]

    return {
        "title": title,
        "artist": artist,
        "album": info.get("album") or "",
        "album_artist": artist,
        "year": year,
        "genre": (info.get("genre") or ""),
        "track": str(info.get("track_number") or ""),
    }


def download(url: str, workdir: Path, quality: str) -> tuple[Path, Path | None, dict]:
    """Download audio (+ thumbnail as jpg) into workdir. Returns (mp3, cover, info)."""
    options = {
        "format": "bestaudio/best",
        "outtmpl": str(workdir / "%(id)s.%(ext)s"),
        "noplaylist": True,
        "writethumbnail": True,
        "postprocessors": [
            {"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": quality},
            {"key": "FFmpegThumbnailsConvertor", "format": "jpg", "when": "before_dl"},
        ],
    }
    with YoutubeDL(options) as ydl:
        info = ydl.extract_info(url, download=True)

    mp3 = workdir / f"{info['id']}.mp3"
    cover = workdir / f"{info['id']}.jpg"
    return mp3, (cover if cover.exists() else None), info


def read_multiline(prompt: str) -> str:
    print(prompt)
    lines = []
    while True:
        line = input()
        if line.strip() == "END":
            break
        lines.append(line)
    return "\n".join(lines).strip()


def ask_cover(default_cover: Path | None) -> Path | None:
    hint = "Enter = YouTube thumbnail, path = your own image, '-' = none" if default_cover \
        else "path to an image, Enter = none"
    while True:
        value = input(f"Album cover ({hint}): ").strip().strip('"\'')
        if not value:
            return default_cover
        if value == "-":
            return None
        path = Path(value).expanduser()
        if path.is_file():
            return path
        print("  File not found, try again.")


def ask_lyrics() -> str:
    while True:
        value = input("Lyrics (path to .txt file, 't' to type/paste, Enter = skip): ").strip().strip('"\'')
        if not value:
            return ""
        if value.lower() == "t":
            return read_multiline("Paste the lyrics, then type END on its own line:")
        path = Path(value).expanduser()
        if path.is_file():
            return path.read_text(encoding="utf-8", errors="replace").strip()
        print("  File not found, try again.")


def write_tags(mp3: Path, meta: dict, cover: Path | None, lyrics: str) -> None:
    try:
        tags = ID3(mp3)
    except ID3NoHeaderError:
        tags = ID3()

    for frame in ("TIT2", "TPE1", "TALB", "TPE2", "TDRC", "TCON", "TRCK", "APIC", "USLT"):
        tags.delall(frame)

    text_frames = [
        (TIT2, meta["title"]), (TPE1, meta["artist"]), (TALB, meta["album"]),
        (TPE2, meta["album_artist"]), (TDRC, meta["year"]), (TCON, meta["genre"]),
        (TRCK, meta["track"]),
    ]
    for frame_cls, value in text_frames:
        if value:
            tags.add(frame_cls(encoding=3, text=value))

    if cover:
        mime = "image/png" if cover.suffix.lower() == ".png" else "image/jpeg"
        tags.add(APIC(encoding=3, mime=mime, type=3, desc="Cover", data=cover.read_bytes()))

    if lyrics:
        tags.add(USLT(encoding=3, lang="eng", desc="", text=lyrics))

    tags.save(mp3, v2_version=3)  # v2.3 is the most widely supported


def unique_path(path: Path) -> Path:
    if not path.exists():
        return path
    n = 2
    while (candidate := path.with_name(f"{path.stem} ({n}){path.suffix}")).exists():
        n += 1
    return candidate


# ------------------------------------------------------------------- main

def process(url: str, out_dir: Path, quality: str) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        workdir = Path(tmp)
        print("\nDownloading...")
        mp3, thumb, info = download(url, workdir, quality)

        print("\n--- Metadata (Enter = keep default, '-' = clear) ---")
        d = guess_defaults(info)
        meta = {
            "title": ask("Title", d["title"]),
            "artist": ask("Artist", d["artist"]),
            "album": ask("Album", d["album"]),
        }
        meta["album_artist"] = ask("Album artist", d["album_artist"] if not meta["artist"] else meta["artist"])
        meta["year"] = ask("Year", d["year"])
        meta["genre"] = ask("Genre", d["genre"])
        meta["track"] = ask("Track number", d["track"])

        cover = ask_cover(thumb)
        lyrics = ask_lyrics()

        write_tags(mp3, meta, cover, lyrics)

        base = f"{meta['artist']} - {meta['title']}" if meta["artist"] else meta["title"]
        final = unique_path(out_dir / f"{safe_filename(base)}.mp3")
        out_dir.mkdir(parents=True, exist_ok=True)
        shutil.move(str(mp3), final)  # moved before the temp dir is cleaned up

    print(f"\nSaved: {final}")


def main() -> int:
    parser = argparse.ArgumentParser(description="YouTube -> tagged MP3, in a loop.")
    parser.add_argument("-o", "--output", default=".", help="Output directory (default: current)")
    parser.add_argument("-q", "--quality", default="192", help="MP3 bitrate in kbps (default: 192)")
    args = parser.parse_args()
    out_dir = Path(args.output).expanduser()

    print("YouTube -> MP3. Leave the URL empty (or press Ctrl+C) to quit.")
    while True:
        try:
            url = input("\nYouTube URL: ").strip()
            if not url:
                break
            process(url, out_dir, args.quality)
        except DownloadError as e:
            print(f"Download failed: {e}", file=sys.stderr)
        except (KeyboardInterrupt, EOFError):
            print()
            break
        except Exception as e:  # keep the loop alive on unexpected errors
            print(f"Error: {e}", file=sys.stderr)

    print("Bye!")
    return 0


if __name__ == "__main__":
    sys.exit(main())