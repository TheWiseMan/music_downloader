import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import "./index.css";

type Meta = {
  title: string;
  artist: string;
  album: string;
  album_artist: string;
  year: string;
  genre: string;
  track: string;
};
type Fetched = {
  id: string;
  defaults: Meta;
  videoTitle: string;
  uploader: string;
  duration: number;
  hasCover: boolean;
};
type Saved = { name: string; path: string };
type CoverMode = "default" | "custom" | "none";

const QUALITIES = ["128", "192", "256", "320"];
const round = (n: number) => Math.round(n * 10) / 10;
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

function Field(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  hint?: string;
  wide?: boolean;
  half?: boolean;
  required?: boolean;
}) {
  return (
    <label className={`field${props.wide ? " wide" : ""}${props.half ? " half" : ""}`}>
      <span>
        {props.label}
        {props.required && <b className="req">*</b>}
      </span>
      <div className="inputwrap">
        <input
          value={props.value}
          placeholder={props.placeholder}
          onChange={e => props.onChange(e.target.value)}
        />
        {props.value && (
          <button type="button" className="clear" title="Clear" onClick={() => props.onChange("")}>
            ×
          </button>
        )}
      </div>
      {props.hint && <small>{props.hint}</small>}
    </label>
  );
}

type LrcLine = { time: number; text: string };

function parseLrc(src: string): LrcLine[] {
  const out: LrcLine[] = [];
  let offset = 0;
  for (const raw of src.split(/\r?\n/)) {
    const line = raw.trim();
    const off = line.match(/^\[offset:\s*(-?\d+)\s*\]$/i);
    if (off) {
      offset = Number(off[1]) / 1000;
      continue;
    }
    const stamps = [...line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    const text = line.replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]|<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, "").trim();
    for (const m of stamps) {
      const frac = m[3] ? Number(m[3]) / 10 ** m[3].length : 0;
      out.push({ time: Number(m[1]) * 60 + Number(m[2]) + frac - offset, text });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

function shiftLrc(src: string, delta: number): string {
  if (!delta) return src;
  return src.replace(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g, (_, m, s, f) => {
    const t = Math.max(0, Number(m) * 60 + Number(s) + (f ? Number(f) / 10 ** f.length : 0) + delta);
    const cs = Math.round(t * 100);
    const mm = Math.floor(cs / 6000);
    const ss = Math.floor((cs % 6000) / 100);
    return `[${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}]`;
  });
}

function Karaoke({ lyrics, offset, audioRef }: { lyrics: string; offset: number; audioRef: RefObject<HTMLAudioElement | null> }) {
  const lines = useMemo(() => parseLrc(lyrics).map(l => ({ ...l, time: Math.max(0, l.time + offset) })), [lyrics, offset]);
  const [active, setActive] = useState(-1);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const a = audioRef.current;
    if (!a || !lines.length) return setActive(-1);
    let raf = 0;
    const update = () => {
      const t = a.currentTime;
      let lo = 0, hi = lines.length - 1, idx = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (lines[mid]!.time <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1;
      }
      setActive(idx);
    };
    const loop = () => {
      update();
      raf = requestAnimationFrame(loop);
    };
    const start = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); };
    const stop = () => { cancelAnimationFrame(raf); update(); };
    a.addEventListener("play", start);
    a.addEventListener("pause", stop);
    a.addEventListener("seeked", update);
    a.addEventListener("ended", stop);
    update();
    if (!a.paused) start();
    return () => {
      cancelAnimationFrame(raf);
      a.removeEventListener("play", start);
      a.removeEventListener("pause", stop);
      a.removeEventListener("seeked", update);
      a.removeEventListener("ended", stop);
    };
  }, [lines, audioRef]);

  useEffect(() => {
    const box = boxRef.current;
    const el = box?.children[Math.max(active, 0)] as HTMLElement | undefined;
    if (box && el) {
      const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
      box.scrollTo({ top: top - box.clientHeight / 2 + el.clientHeight / 2, behavior: "smooth" });
    }
  }, [active]);

  if (!lines.length) {
    return (
      <div className="karaoke empty">
        {lyrics.trim() ? "No timestamps found. Add [mm:ss.xx] tags to preview sync." : "Paste .lrc lyrics to preview sync here."}
      </div>
    );
  }

  return (
    <div className="karaoke" ref={boxRef}>
      {lines.map((l, i) => (
        <button
          type="button"
          key={i}
          className={i === active ? "now" : i < active ? "past" : ""}
          title={`Jump to ${fmt(Math.max(l.time, 0))}`}
          onClick={() => {
            const a = audioRef.current;
            if (a) {
              a.currentTime = Math.max(l.time, 0);
              void a.play();
            }
          }}
        >
          {l.text || "♪"}
        </button>
      ))}
    </div>
  );
}

export function App() {
  const [url, setUrl] = useState("");
  const [quality, setQuality] = useState("192");
  const [outDir, setOutDir] = useState("");
  const [busy, setBusy] = useState<"" | "fetch" | "save">("");
  const [error, setError] = useState("");
  const [track, setTrack] = useState<Fetched | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [lyrics, setLyrics] = useState("");
  const [offset, setOffset] = useState(0);
  const [coverMode, setCoverMode] = useState<CoverMode>("default");
  const [customCover, setCustomCover] = useState<File | null>(null);
  const [customPreview, setCustomPreview] = useState("");
  const [history, setHistory] = useState<Saved[]>([]);
  const urlRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    api<{ outDir: string }>("/api/config").then(c => setOutDir(c.outDir)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!customCover) return setCustomPreview("");
    const u = URL.createObjectURL(customCover);
    setCustomPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [customCover]);

  const set = (k: keyof Meta) => (v: string) => setMeta(m => (m ? { ...m, [k]: v } : m));

  async function discard() {
    if (track) fetch(`/api/jobs/${track.id}`, { method: "DELETE" }).catch(() => {});
    setTrack(null);
    setMeta(null);
    setLyrics("");
    setOffset(0);
    setCustomCover(null);
    setCoverMode("default");
    setError("");
    setTimeout(() => urlRef.current?.focus(), 0);
  }

  async function onFetch(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy("fetch");
    try {
      const t = await api<Fetched>("/api/fetch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, quality }),
      });
      setTrack(t);
      setMeta({ ...t.defaults });
      setCoverMode(t.hasCover ? "default" : "none");
      setUrl("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!track || !meta) return;
    if (!meta.title.trim()) return setError("Title is required.");
    if (coverMode === "custom" && !customCover) return setError("Pick an image or choose another cover option.");
    setError("");
    setBusy("save");
    try {
      const form = new FormData();
      form.set("meta", JSON.stringify(meta));
      form.set("coverMode", coverMode);
      if (coverMode === "custom" && customCover) form.set("cover", customCover);
      form.set("lyrics", shiftLrc(lyrics, offset));
      form.set("outDir", outDir);
      const saved = await api<Saved>(`/api/jobs/${track.id}/save`, { method: "POST", body: form });
      setHistory(h => [saved, ...h]);
      setTrack(null);
      setMeta(null);
      setLyrics("");
      setOffset(0);
      setCustomCover(null);
      setTimeout(() => urlRef.current?.focus(), 0);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  const coverSrc =
    coverMode === "custom" ? customPreview : coverMode === "default" && track ? `/api/jobs/${track.id}/cover` : "";

  return (
    <div className="shell">
      <header>
        <div className="brand">
          <span className="disc" />
          <h1>Tape Deck</h1>
        </div>
        <p>YouTube → tagged MP3 with cover art &amp; lyrics</p>
      </header>

      {!track && (
        <form className="card hero" onSubmit={onFetch}>
          <label className="urlbox">
            <span>Video or song URL</span>
            <input
              ref={urlRef}
              autoFocus
              type="url"
              placeholder="https://www.youtube.com/watch?v=…"
              value={url}
              onChange={e => setUrl(e.target.value)}
              disabled={busy === "fetch"}
            />
          </label>
          <div className="row">
            <div className="field">
              <span>Bitrate</span>
              <div className="seg">
                {QUALITIES.map(q => (
                  <button
                    type="button"
                    key={q}
                    className={q === quality ? "on" : ""}
                    onClick={() => setQuality(q)}
                  >
                    {q}k
                  </button>
                ))}
              </div>
            </div>
            <Field label="Save to folder" value={outDir} onChange={setOutDir} wide />
          </div>
          <button className="primary" disabled={busy === "fetch" || !url.trim()}>
            {busy === "fetch" ? (
              <>
                <i className="spinner" /> Downloading &amp; converting…
              </>
            ) : (
              "Download audio"
            )}
          </button>
          {busy === "fetch" && <p className="muted">This can take a minute. Audio is fetched and converted to MP3 with ffmpeg.</p>}
        </form>
      )}

      {track && meta && (
        <form className="card editor" onSubmit={onSave}>
          <div className="left">
            <div className="cover">
              {coverSrc ? <img src={coverSrc} alt="Cover" /> : <div className="nocover">No cover</div>}
            </div>
            <div className="seg full">
              {(["default", "custom", "none"] as CoverMode[]).map(m => (
                <button
                  type="button"
                  key={m}
                  disabled={m === "default" && !track.hasCover}
                  className={coverMode === m ? "on" : ""}
                  onClick={() => setCoverMode(m)}
                >
                  {m === "default" ? "YouTube" : m === "custom" ? "Upload" : "None"}
                </button>
              ))}
            </div>
            {coverMode === "custom" && (
              <label className="file">
                {customCover ? customCover.name : "Choose image (jpg/png)…"}
                <input
                  type="file"
                  accept="image/jpeg,image/png"
                  hidden
                  onChange={e => setCustomCover(e.target.files?.[0] ?? null)}
                />
              </label>
            )}
            <audio ref={audioRef} controls src={`/api/jobs/${track.id}/audio`} />
            <Karaoke lyrics={lyrics} offset={offset} audioRef={audioRef} />
            <div className="offset">
              <span>Sync offset</span>
              <button type="button" onClick={() => setOffset(o => round(o - 0.5))}>−0.5</button>
              <button type="button" onClick={() => setOffset(o => round(o - 0.1))}>−0.1</button>
              <input
                type="number"
                step="0.1"
                value={offset}
                onChange={e => setOffset(Number(e.target.value) || 0)}
              />
              <button type="button" onClick={() => setOffset(o => round(o + 0.1))}>+0.1</button>
              <button type="button" onClick={() => setOffset(o => round(o + 0.5))}>+0.5</button>
            </div>
            <p className="muted small">
              {offset === 0
                ? "Lyrics too early? Use + to delay them; too late? Use −."
                : `Lyrics ${offset > 0 ? "delayed" : "advanced"} by ${Math.abs(offset)}s. Applied to the saved .lrc and lyrics.`}
              {offset !== 0 && (
                <button
                  type="button"
                  className="linkbtn"
                  onClick={() => {
                    setLyrics(l => shiftLrc(l, offset));
                    setOffset(0);
                  }}
                >
                  Bake into text
                </button>
              )}
            </p>
            <p className="muted small">
              {track.videoTitle}
              <br />
              {track.uploader} · {fmt(track.duration)}
            </p>
          </div>

          <div className="right">
            <h2>Metadata</h2>
            <p className="muted small">Pre-filled from the video. Use × to clear a field (it won't be written).</p>
            <div className="grid">
              <Field label="Title" value={meta.title} onChange={set("title")} wide required />
              <Field label="Artist" value={meta.artist} onChange={set("artist")} half />
              <Field label="Album artist" value={meta.album_artist} onChange={set("album_artist")} half />
              <Field label="Album" value={meta.album} onChange={set("album")} wide />
              <Field label="Year" value={meta.year} onChange={set("year")} />
              <Field label="Genre" value={meta.genre} onChange={set("genre")} />
              <Field label="Track #" value={meta.track} onChange={set("track")} />
            </div>

            <div className="field wide">
              <span>
                Lyrics
                <label className="link">
                  load .lrc / .txt
                  <input
                    type="file"
                    accept=".lrc,.txt,text/plain"
                    hidden
                    onChange={async e => {
                      const f = e.target.files?.[0];
                      if (f) setLyrics((await f.text()).trim());
                      e.target.value = "";
                    }}
                  />
                </label>
              </span>
              <textarea
                rows={7}
                value={lyrics}
                placeholder={"Paste .lrc content, e.g.\n[00:12.00]First line\n[00:17.50]Second line"}
                onChange={e => setLyrics(e.target.value)}
              />
              <small>
                {lyrics.trim()
                  ? `Saved as a matching .lrc next to the MP3${/\[\d+:\d+/.test(lyrics) ? " (synced)" : " (no timestamps found)"}; embedded in the tags without timestamps.`
                  : "Optional. Leave empty to skip."}
              </small>
            </div>

            <div className="row">
              <Field label="Save to folder" value={outDir} onChange={setOutDir} wide />
            </div>
            <p className="muted small">
              Saves as{" "}
              <code>
                {(meta.artist ? `${meta.artist} - ${meta.title}` : meta.title) || "untitled"}.mp3
              </code>
            </p>

            <div className="actions">
              <button type="button" className="ghost" onClick={discard} disabled={busy === "save"}>
                Discard
              </button>
              <button className="primary" disabled={busy === "save"}>
                {busy === "save" ? (
                  <>
                    <i className="spinner" /> Tagging…
                  </>
                ) : (
                  "Tag & save MP3"
                )}
              </button>
            </div>
          </div>
        </form>
      )}

      {error && <div className="error">{error}</div>}

      {history.length > 0 && (
        <section className="card history">
          <h3>Saved this session</h3>
          <ul>
            {history.map((h, i) => (
              <li key={i}>
                <span className="tick">✓</span>
                <div>
                  <strong>{h.name}</strong>
                  <small>{h.path}</small>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export default App;
