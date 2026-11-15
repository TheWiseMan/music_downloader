import { serve } from "bun";
import { mkdir, rm, readdir, stat } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import index from "./index.html";

const ROOT = join(import.meta.dir, "..");
const HELPER = join(ROOT, "webhelper.py");
const JOBS = join(tmpdir(), "music-dl-jobs");
const PYTHON = process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
const DEFAULT_OUT = process.env.MUSIC_OUT ?? join(homedir(), "Music");

type Job = { dir: string; mp3: string; cover: string | null };
const jobs = new Map<string, Job>();

async function helper(cmd: string, payload: object): Promise<any> {
  const proc = Bun.spawn([PYTHON, HELPER, cmd], {
    stdin: new Blob([JSON.stringify(payload)]),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  await proc.exited;
  const line = out.trim().split(/\r?\n/).filter(Boolean).pop();
  try {
    return JSON.parse(line ?? "");
  } catch {
    return {
      ok: false,
      error:
        err.trim().split("\n").slice(-3).join("\n") ||
        "Helper produced no output (are yt-dlp, mutagen and ffmpeg installed?)",
    };
  }
}

const json = (data: unknown, status = 200) => Response.json(data, { status });

async function cleanupOld() {
  await mkdir(JOBS, { recursive: true });
  for (const name of await readdir(JOBS)) {
    const p = join(JOBS, name);
    const s = await stat(p).catch(() => null);
    if (s && Date.now() - s.mtimeMs > 6 * 3600_000) await rm(p, { recursive: true, force: true });
  }
}
cleanupOld();

async function serveFile(req: Request, path: string, type: string) {
  const file = Bun.file(path);
  if (!(await file.exists())) return json({ error: "Not found" }, 404);
  const size = file.size;
  const range = req.headers.get("range")?.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    return new Response(file.slice(start, end + 1), {
      status: 206,
      headers: {
        "Content-Type": type,
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Accept-Ranges": "bytes",
        "Content-Length": String(end - start + 1),
      },
    });
  }
  return new Response(file, {
    headers: { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": String(size) },
  });
}

const server = serve({
  routes: {
    "/*": index,

    "/api/config": {
      GET() {
        return json({ outDir: DEFAULT_OUT });
      },
    },

    "/api/fetch": {
      async POST(req) {
        const { url, quality } = (await req.json()) as { url?: string; quality?: string };
        if (!url || !/^https?:\/\//i.test(url.trim())) return json({ error: "Enter a valid http(s) URL." }, 400);
        const id = crypto.randomUUID();
        const dir = join(JOBS, id);
        await mkdir(dir, { recursive: true });
        const res = await helper("fetch", { url: url.trim(), workdir: dir, quality: quality ?? "192" });
        if (!res.ok) {
          await rm(dir, { recursive: true, force: true });
          return json({ error: res.error }, 500);
        }
        jobs.set(id, { dir, mp3: res.mp3, cover: res.cover });
        return json({
          id,
          defaults: res.defaults,
          videoTitle: res.videoTitle,
          uploader: res.uploader,
          duration: res.duration,
          hasCover: !!res.cover,
        });
      },
    },

    "/api/jobs/:id/cover": {
      GET(req) {
        const job = jobs.get(req.params.id);
        if (!job?.cover) return json({ error: "No cover" }, 404);
        return serveFile(req, join(job.dir, job.cover), "image/jpeg");
      },
    },

    "/api/jobs/:id/audio": {
      GET(req) {
        const job = jobs.get(req.params.id);
        if (!job) return json({ error: "Not found" }, 404);
        return serveFile(req, join(job.dir, job.mp3), "audio/mpeg");
      },
    },

    "/api/jobs/:id/save": {
      async POST(req) {
        const job = jobs.get(req.params.id);
        if (!job) return json({ error: "Session expired, fetch the track again." }, 404);
        const form = await req.formData();
        const meta = JSON.parse(String(form.get("meta") ?? "{}"));
        if (!String(meta.title ?? "").trim()) return json({ error: "Title is required." }, 400);

        const mode = String(form.get("coverMode") ?? "default");
        let cover: string | null = null;
        if (mode === "default" && job.cover) cover = join(job.dir, job.cover);
        if (mode === "custom") {
          const f = form.get("cover");
          if (f instanceof File && f.size > 0) {
            const ext = f.name.toLowerCase().endsWith(".png") ? "png" : "jpg";
            cover = join(job.dir, `custom.${ext}`);
            await Bun.write(cover, f);
          }
        }

        const res = await helper("save", {
          workdir: job.dir,
          mp3: job.mp3,
          meta,
          cover,
          lyrics: String(form.get("lyrics") ?? ""),
          outDir: String(form.get("outDir") ?? "") || DEFAULT_OUT,
        });
        if (!res.ok) return json({ error: res.error }, 500);
        jobs.delete(req.params.id);
        await rm(job.dir, { recursive: true, force: true });
        return json({ path: res.path, name: res.name });
      },
    },

    "/api/jobs/:id": {
      async DELETE(req) {
        const job = jobs.get(req.params.id);
        if (job) {
          jobs.delete(req.params.id);
          await rm(job.dir, { recursive: true, force: true });
        }
        return json({ ok: true });
      },
    },
  },

  development: process.env.NODE_ENV !== "production" && {
    hmr: true,
    console: true,
  },
});

console.log(`🚀 Server running at ${server.url}`);
