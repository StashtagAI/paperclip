"""HAN-204 step 2: the home-PC video service called by supabase/functions/process-link/video.ts.

POST /read  {"url": "<Instagram CDN video url>"}  with  Authorization: Bearer <LOCAL_VIDEO_TOKEN>
  -> 200 {"on_screen_text": "...", "ms": 1234}   (frames only; speech comes from OpenAI in the cloud)
  -> 503 when busy (Supabase then goes straight to the cloud), 401 bad token, 400 bad url, 502 failed.
GET /health -> 200 "ok" (no token), for the tunnel and for you.

Reads on-screen text from ~6 frames with Gemma (LM Studio / Ollama, OpenAI-style API) and with RapidOCR, then merges:
Gemma's text first, plus OCR lines Gemma did not already have (OCR found "SereniTea" where Gemma did not).
Nothing is invented: if both read nothing, the answer is "" and the cloud stage runs.

Settings (environment variables):
  LOCAL_VIDEO_TOKEN   required, the shared secret (same value as the Supabase secret)
  MODEL_URL           default http://localhost:1234/v1
  MODEL_NAME          model id as the server lists it, e.g. google/gemma-4-e4b:2
  FRAMES              default 6
  PORT / HOST         default 8787 / 127.0.0.1 (put Cloudflare Tunnel in front; do not expose the port directly)
"""
import base64, hmac, json, os, re, shutil, subprocess, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import requests

TOKEN = os.environ.get("LOCAL_VIDEO_TOKEN", "")
MODEL_URL = os.environ.get("MODEL_URL", "http://localhost:1234/v1").rstrip("/")
MODEL_NAME = os.environ.get("MODEL_NAME", "")
FRAMES = int(os.environ.get("FRAMES", "6"))
MAX_BYTES = 25 * 1024 * 1024
BUSY = threading.Semaphore(1)  # one reel at a time; the GPU is the bottleneck
CDN = re.compile(r"(^|\.)(cdninstagram\.com|fbcdn\.net)$")
PROMPT = ('Read this video\'s on-screen text from the frames. Reply with JSON only: {"on_screen_text": "<all readable '
          'text, in order>"}. Copy words exactly. Do not describe visuals or add anything not shown. Use "" if none.')
_ocr = None


def allowed(raw):
    """Same rule as allowedVideoUrl in video.ts: Instagram's CDN over https, no port or credentials."""
    try:
        u = urlparse(raw)
        return u.scheme == "https" and not u.port and not u.username and bool(CDN.search((u.hostname or "").lower()))
    except ValueError:
        return False


def download(url, dest):
    with requests.get(url, stream=True, timeout=20, allow_redirects=False) as r:
        if r.status_code != 200: raise RuntimeError(f"download {r.status_code}")
        n = 0
        with open(dest, "wb") as f:
            for chunk in r.iter_content(1 << 16):
                n += len(chunk)
                if n > MAX_BYTES: raise RuntimeError("too large")
                f.write(chunk)


def run(cmd):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=60)


def frames(video, outdir):
    r = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(video)])
    dur = float(r.stdout.strip() or 0)
    fps = max(FRAMES / max(dur, 1), 0.05)
    run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(video), "-vf",
         f"fps={fps:.4f},scale='if(gt(iw,ih),768,-2)':'if(gt(iw,ih),-2,768)'", "-frames:v", str(FRAMES), str(outdir / "f%02d.jpg")])
    return sorted(outdir.glob("f*.jpg"))


def gemma(files):
    content = [{"type": "text", "text": PROMPT}] + [
        {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(f.read_bytes()).decode()}} for f in files]
    r = requests.post(MODEL_URL + "/chat/completions", timeout=60, json={
        "model": MODEL_NAME, "temperature": 0, "max_tokens": 1500, "messages": [{"role": "user", "content": content}]})
    r.raise_for_status()
    txt = r.json()["choices"][0]["message"]["content"] or ""
    m = re.search(r"\{.*\}", txt, re.S)
    if not m: return []
    try: v = json.loads(m.group(0)).get("on_screen_text", "")
    except ValueError: return []
    if isinstance(v, list): v = "\n".join(str(x) for x in v)
    return [l.strip() for l in str(v).splitlines() if l.strip()]


def ocr_lines(files):
    global _ocr
    if _ocr is None:
        from rapidocr_onnxruntime import RapidOCR
        _ocr = RapidOCR()
    out = []
    for f in files:
        res, _ = _ocr(str(f))
        out += [x[1] for x in (res or [])]
    return out


norm = lambda s: re.sub(r"[^a-z0-9]", "", s.lower())


def merge(primary, extra):
    """Gemma lines first, then OCR lines not already contained in what we have (case, spaces and punctuation ignored).
    Repeats across frames collapse. Very short OCR fragments (under 4 letters) are noise and dropped."""
    out, seen = [], ""
    for line in primary + extra:
        k = norm(line)
        if line in primary or len(k) >= 4:
            if k and k not in seen:
                out.append(line); seen += "|" + k
    return "\n".join(out)


def read(url):
    d = Path(tempfile.mkdtemp(prefix="reel-"))
    try:
        v = d / "video.mp4"
        download(url, v)
        fr = frames(v, d)
        if not fr: return ""
        try: g = gemma(fr)
        except Exception as e: print("gemma failed:", type(e).__name__, e, file=sys.stderr); g = []
        try: o = ocr_lines(fr)
        except Exception as e: print("ocr failed:", type(e).__name__, e, file=sys.stderr); o = []
        return merge(g, o)[:8000]
    finally:
        shutil.rmtree(d, ignore_errors=True)


class H(BaseHTTPRequestHandler):
    def reply(self, code, body):
        data = json.dumps(body).encode() if not isinstance(body, str) else body.encode()
        self.send_response(code); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(data)))
        self.end_headers(); self.wfile.write(data)

    def do_GET(self):
        self.reply(200, "ok") if self.path == "/health" else self.reply(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/read": return self.reply(404, {"error": "not found"})
        got = self.headers.get("authorization", "")
        if not TOKEN or not hmac.compare_digest(got, f"Bearer {TOKEN}"): return self.reply(401, {"error": "unauthorized"})
        try:
            n = int(self.headers.get("content-length", "0"))
            url = json.loads(self.rfile.read(max(0, min(n, 4096)))).get("url", "")
        except (ValueError, AttributeError): return self.reply(400, {"error": "bad request"})
        if not allowed(url): return self.reply(400, {"error": "url not allowed"})
        if not BUSY.acquire(blocking=False): return self.reply(503, {"error": "busy"})
        t = time.time()
        try:
            text = read(url)
            print(f"read ok in {time.time() - t:.1f}s, {len(text)} chars")
            self.reply(200, {"on_screen_text": text, "ms": int((time.time() - t) * 1000)})
        except Exception as e:
            print("read failed:", type(e).__name__, e, file=sys.stderr)
            self.reply(502, {"error": type(e).__name__})
        finally:
            BUSY.release()

    def log_message(self, *a): pass  # the URL carries a signed CDN token; keep it out of logs


if __name__ == "__main__":
    if not TOKEN: sys.exit("Set LOCAL_VIDEO_TOKEN first.")
    for tool in ("ffmpeg", "ffprobe"):
        if not shutil.which(tool): sys.exit(f"{tool} not found on PATH")
    host, port = os.environ.get("HOST", "127.0.0.1"), int(os.environ.get("PORT", "8787"))
    print(f"local-video service on http://{host}:{port}  model={MODEL_NAME or '(server default)'} at {MODEL_URL}")
    ThreadingHTTPServer((host, port), H).serve_forever()
