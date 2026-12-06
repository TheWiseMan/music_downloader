# Tape Deck

Tape Deck is a local web app for downloading audio from a video or song URL as
an MP3. It lets you edit the track metadata and add cover art and lyrics before
saving the file.

## Requirements

- [Bun](https://bun.sh/docs/installation) for the web server and frontend.
- Python 3.10 or later for downloading and tagging audio.
- [FFmpeg](https://ffmpeg.org/download.html), with `ffmpeg` available on your
  `PATH`. yt-dlp uses it to convert audio to MP3.
- The Python packages `yt-dlp` and `mutagen` (installation below).

Check that Bun, Python, and FFmpeg are available in a new terminal:

```text
bun --version
python --version
ffmpeg -version
```

On macOS or Linux, use `python3 --version` if `python` is not the Python 3
command. The web server uses `python` on Windows and `python3` on macOS/Linux
by default.

## Install and run

Run all commands from this project directory (the directory containing
`package.json`).

### Windows (PowerShell)

Install Bun and FFmpeg with winget:

```powershell
powershell -c "irm bun.sh/install.ps1|iex"
winget install --id Gyan.FFmpeg.Shared -e
```

Install Python 3.10 or later from [python.org](https://www.python.org/downloads/).
Enable the option to add Python to `PATH` in the installer. Open a new
PowerShell window after installing prerequisites.

Create a Python virtual environment, install the Python packages, install the
JavaScript packages, and start the app:

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install yt-dlp mutagen
bun install
bun run dev
```

If PowerShell prevents activation of the virtual environment, run these instead
to install the packages and start the app without activating it:

```powershell
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install yt-dlp mutagen
$env:PYTHON = (Resolve-Path .\.venv\Scripts\python.exe).Path
bun install
bun run dev
```

### macOS

Install [Homebrew](https://brew.sh/) if needed, then install prerequisites:

```sh
brew install bun python ffmpeg
```

Create and activate a virtual environment, install dependencies, and run:

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install yt-dlp mutagen
bun install
bun run dev
```

### Linux

Install Bun using the [official instructions](https://bun.sh/docs/installation).
On Debian or Ubuntu, install Python and FFmpeg with:

```sh
sudo apt update
sudo apt install -y python3 python3-venv python3-pip ffmpeg
```

Python 3.10 or later is required. If your distribution provides an older
version, install a newer Python before continuing. Then create the environment
and start the app:

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install yt-dlp mutagen
bun install
bun run dev
```

### Run as a systemd service

After installing the Linux prerequisites above, run the installer from this
checkout:

```sh
bash install.sh
```

The script checks its dependencies, installs Bun packages, and creates and
starts a system-wide `music-downloader.service` that runs as your current user.
It enables the service at boot. The app is available on port `3000`; use
`sudo systemctl status music-downloader` to check it and
`sudo journalctl -u music-downloader -f` to view its logs.

For Python, the installer uses `PYTHON` if set, otherwise `.venv/bin/python`
if present, and falls back to `python3`. Install `yt-dlp` and `mutagen` in
the chosen interpreter's environment before running the installer.

To configure the service's default output directory, pass `--output` (or `-o`):

```sh
bash install.sh --output "/mnt/storage/Music"
```

Alternatively, set `MUSIC_OUT` when running the installer. The path is saved in
the service configuration. Run the installer again with a different path to
change it; omit both `--output` and `MUSIC_OUT` to restore the default `~/Music`
folder. The app also lets you edit the output directory for each save.

## Use the app

When the server starts, open the URL printed in the terminal in your browser.
Paste a video or song URL, select a bitrate, review the metadata, and save the
track. By default, downloads are saved to the `Music` folder in your home
directory, with each MP3 and its optional `.lrc` lyrics file inside a
subfolder named after the artist (or `Unknown Artist` if the artist is blank).

Keep the terminal running while you use the app. Press `Ctrl+C` there to stop
the development server.

### Choose a different Python interpreter or output folder

The server selects its Python executable from the `PYTHON` environment variable
if set. Otherwise, it uses `python` on Windows and `python3` on macOS/Linux.
Activate the virtual environment before starting the server so its interpreter
is used.

Set `MUSIC_OUT` to change the default output folder. For example, in
PowerShell:

```powershell
$env:MUSIC_OUT = "D:\Music"
bun run dev
```

On macOS/Linux:

```sh
MUSIC_OUT="$HOME/Music" bun run dev
```

The output folder can also be edited in the app.

## Optional: command-line downloader

The project also includes a prompt-driven command-line interface:

```sh
python music.py --output "$HOME/Music" --quality 192
```

On Windows PowerShell, use a Windows output path, for example:

```powershell
python .\music.py --output "$HOME\Music" --quality 192
```

It asks for a URL, metadata, cover art, and lyrics. Press Enter at the URL
prompt to quit. The same Python and FFmpeg requirements apply.

## Troubleshooting

- **`bun` is not recognized:** finish the Bun installation, open a new terminal,
  and check `bun --version`.
- **Python or package import errors:** activate `.venv` before starting the
  server and install `yt-dlp` and `mutagen` in that environment. If needed, set
  `PYTHON` to the environment's Python executable.
- **`ffmpeg` not found or conversion fails:** install FFmpeg, ensure its `bin`
  directory is on `PATH`, and open a new terminal.
- **Downloads fail:** check that the URL is accessible and that yt-dlp is
  up-to-date (`python -m pip install --upgrade yt-dlp`).

## Development

```sh
bun run typecheck
```
