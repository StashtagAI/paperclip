"""HAN-204 step 1: can this PC read a reel fast enough, and well enough, to replace the paid video fallback?

For each reel: download -> ffmpeg (audio + frames) -> faster-whisper on CPU -> Gemma frame reading in LM Studio (GPU)
-> optional OCR on the same frames. Times every step and writes out.<time>/results.jsonl plus report.md.
Nothing here is sent to any cloud service except the Instagram download itself.
"""
import wave
import numpy as np
import argparse, base64, glob, json, os, re, shutil, subprocess, sys, time
from pathlib import Path

PROMPT = ('Read this video\'s on-screen text from the frames. Reply with JSON only: {"on_screen_text": "<all readable '
          'text, in order>"}. Copy words exactly. Do not describe visuals or add anything not shown. Use "" if none.')

def sh(cmd):
    t = time.time()
    r = subprocess.run(cmd, capture_output=True, text=True)
    return r, time.time() - t

def load_wav(p):
    """Read the 16 kHz mono wav ffmpeg wrote, so faster-whisper never has to decode it with the av package."""
    with wave.open(str(p), "rb") as w:
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0

def duration(path):
    r, _ = sh(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)])
    try: return float(r.stdout.strip())
    except ValueError: return 0.0

def frames(video, outdir, dur, n):
    # n frames spread evenly, scaled so the long side is <= 768 px (smaller = faster image reading)
    outdir.mkdir(parents=True, exist_ok=True)
    fps = max(n / max(dur, 1), 0.05)
    r, t = sh(["ffmpeg", "-y", "-loglevel", "error", "-i", str(video), "-vf",
               f"fps={fps:.4f},scale='if(gt(iw,ih),768,-2)':'if(gt(iw,ih),-2,768)'", "-frames:v", str(n), str(outdir / "f%02d.jpg")])
    return sorted(outdir.glob("f*.jpg")), t

def gemma(url, model, files, timeout):
    content = [{"type": "text", "text": PROMPT}] + [
        {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(f.read_bytes()).decode()}} for f in files]
    import requests
    t = time.time()
    r = requests.post(url.rstrip("/") + "/chat/completions", json={"model": model, "temperature": 0, "max_tokens": 2500,
                      "messages": [{"role": "user", "content": content}]}, timeout=timeout)
    r.raise_for_status()
    j = r.json()
    return j["choices"][0]["message"]["content"], time.time() - t, j.get("usage", {})

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--reels", default="reels.txt", help="file of reel URLs")
    ap.add_argument("--videos", help="folder of .mp4 files to use instead of downloading")
    ap.add_argument("--lmstudio", default="http://localhost:1234/v1", help="LM Studio server address")
    ap.add_argument("--model", default="", help="model id exactly as LM Studio lists it (GET /v1/models)")
    ap.add_argument("--whisper", default="small", help="faster-whisper size: base, small, medium, large-v3")
    ap.add_argument("--frames", type=int, default=6)
    ap.add_argument("--cookies-from-browser", help="e.g. chrome; needed if Instagram refuses the download")
    ap.add_argument("--out", default=time.strftime("out.%Y%m%d-%H%M%S"))
    a = ap.parse_args()
    for tool in ("ffmpeg", "ffprobe"):
        if not shutil.which(tool): sys.exit(f"{tool} not found on PATH (winget install Gyan.FFmpeg)")
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)

    if a.videos: items = [(p.stem, None, Path(p)) for p in sorted(glob.glob(os.path.join(a.videos, "*.mp4")))]
    else:
        urls = [l.strip() for l in open(a.reels, encoding="utf-8") if l.strip() and not l.startswith("#")]
        items = [(re.sub(r"\W+", "", u.rstrip("/").split("/")[-1]) or f"r{i}", u, None) for i, u in enumerate(urls)]

    from faster_whisper import WhisperModel
    t = time.time(); wm = WhisperModel(a.whisper, device="cpu", compute_type="int8"); load_s = time.time() - t
    print(f"whisper '{a.whisper}' loaded on CPU in {load_s:.1f}s")
    try:
        from rapidocr_onnxruntime import RapidOCR; ocr = RapidOCR()
    except Exception as e:
        ocr = None; print("OCR unavailable:", e)

    rows = []
    for rid, url, path in items:
        row = {"id": rid, "url": url}; d = out / rid; d.mkdir(exist_ok=True)
        if path is None:
            cmd = ["yt-dlp", "-q", "-f", "mp4/best", "-o", str(d / "video.%(ext)s"), url]
            if a.cookies_from_browser: cmd[1:1] = ["--cookies-from-browser", a.cookies_from_browser]
            r, row["download_s"] = sh(cmd)
            vids = list(d.glob("video.*"))
            if not vids: row["error"] = "download failed: " + r.stderr.strip()[-200:]; rows.append(row); print(rid, row["error"]); continue
            path = vids[0]
        row["duration_s"] = round(duration(path), 1); row["mb"] = round(path.stat().st_size / 1e6, 1)

        # audio -> whisper (CPU)
        wav = d / "audio.wav"
        _, row["audio_extract_s"] = sh(["ffmpeg", "-y", "-loglevel", "error", "-i", str(path), "-vn", "-ac", "1", "-ar", "16000", str(wav)])
        t = time.time()
        segs, info = wm.transcribe(load_wav(wav), vad_filter=True, beam_size=1)
        row["speech"] = " ".join(s.text.strip() for s in segs).strip()
        row["whisper_s"] = round(time.time() - t, 2); row["language"] = info.language

        fr, row["frames_s"] = frames(path, d / "frames", row["duration_s"], a.frames)
        row["n_frames"] = len(fr)

        # Gemma frame reading (GPU, LM Studio)
        try:
            txt, row["gemma_s"], row["gemma_usage"] = gemma(a.lmstudio, a.model, fr, 120)
            row["gemma_raw"] = txt
            m = re.search(r"\{.*\}", txt, re.S)
            row["gemma_on_screen_text"] = (json.loads(m.group(0)).get("on_screen_text", "") if m else "")
        except Exception as e:
            row["gemma_error"] = f"{type(e).__name__}: {e}"[:300]

        if ocr:
            t = time.time(); lines = []
            for f in fr:
                res, _ = ocr(str(f)); lines += [x[1] for x in (res or [])]
            row["ocr_s"] = round(time.time() - t, 2)
            row["ocr_text"] = " | ".join(dict.fromkeys(lines))
        row["total_gemma_path_s"] = round(sum(row.get(k, 0) for k in ("audio_extract_s", "whisper_s", "frames_s", "gemma_s")), 1)
        rows.append(row)
        print(f"{rid}: {row['duration_s']}s reel, whisper {row['whisper_s']}s, gemma {row.get('gemma_s', 'ERR')}, ocr {row.get('ocr_s', '-')}, total {row['total_gemma_path_s']}s")

    with open(out / "results.jsonl", "w", encoding="utf-8") as f:
        for r in rows: f.write(json.dumps(r, ensure_ascii=False) + "\n")
    ok = [r for r in rows if "whisper_s" in r]
    md = [f"# Feasibility run {out.name}", "", f"whisper={a.whisper} (CPU int8), model={a.model or '(LM Studio default)'}, frames={a.frames}, reels ok {len(ok)}/{len(rows)}", "",
          "| reel | dur s | whisper s | frames s | gemma s | ocr s | total s |", "|---|---|---|---|---|---|---|"]
    for r in ok: md.append(f"| {r['id']} | {r['duration_s']} | {r['whisper_s']} | {r['frames_s']:.1f} | {r.get('gemma_s', 'ERR')} | {r.get('ocr_s', '-')} | {r['total_gemma_path_s']} |")
    md += ["", "## Text read per reel (for the quality check)", ""]
    for r in ok:
        md += [f"### {r['id']} ({r['duration_s']} s) {r['url'] or ''}", f"- **speech:** {r['speech'] or '(none)'}",
               f"- **gemma on-screen:** {r.get('gemma_on_screen_text') or r.get('gemma_error') or '(none)'}",
               f"- **ocr on-screen:** {r.get('ocr_text') or '(none)'}", ""]
    (out / "report.md").write_text("\n".join(md), encoding="utf-8")
    print(f"\nDone. Send me {out / 'report.md'} and {out / 'results.jsonl'}")

if __name__ == "__main__":
    main()
