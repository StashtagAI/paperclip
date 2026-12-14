# Local video fallback: step 1 feasibility (HAN-204)

Answers: on the home PC (Windows + LM Studio), how long does each step take for real reels, and does Gemma (or OCR) read on-screen text correctly? Nothing is uploaded anywhere except the Instagram download.

## One-time setup (PowerShell, in this folder)
```powershell
winget install Gyan.FFmpeg          # then open a NEW PowerShell window
py -m venv .venv; .\.venv\Scripts\Activate.ps1
pip install -r requirements.txt     # faster-whisper, yt-dlp, requests, rapidocr (OCR backup)
```
In LM Studio: load Gemma 4 E4B (a vision-capable build), open the Developer tab, start the server (default `http://localhost:1234`), and note the model id: `curl http://localhost:1234/v1/models`.

## Run
1. Edit `reels.txt` to 10–20 reels (6 benchmark reels are already there; add ones with speech, on-screen text only, music only, and one ~90 s).
2. ```powershell
   python feasibility.py --model "<model id from /v1/models>"
   ```
   - If Instagram refuses the download: add `--cookies-from-browser chrome` (or download the mp4s yourself into a folder and use `--videos .\mp4s`).
   - Try `--whisper base` and `--whisper medium` too if `small` is slow or misses words.
3. Close other GPU-heavy apps while it runs, so the timings are honest.
4. Send back `out.<time>\report.md` and `results.jsonl` (attach to HAN-204). `out.*\` folders also hold the frames.

## What to look at
- **Target:** a 90 s reel in under ~30 s total (the `total` column = ffmpeg + whisper + frames + Gemma).
- **Quality:** in `report.md` compare *speech*, *gemma on-screen* and *ocr on-screen* with what you see in the reel. We are looking for missing or invented text; invented is worse than missing.

## Step 2: the service (`service.py`)

Reads on-screen text from a reel's frames (Gemma + OCR, merged) and answers Supabase over HTTP. Speech stays on OpenAI.
PowerShell, in this folder, with LM Studio's server running and Gemma loaded:
```
$env:LOCAL_VIDEO_TOKEN="<long random string>"
$env:MODEL_NAME="google/gemma-4-e4b:2"
py -3.12 service.py
```
It listens on `127.0.0.1:8787` only. Check it with `curl.exe http://127.0.0.1:8787/health`. Supabase reaches it through a
Cloudflare Tunnel (set up separately). Supabase secrets: `LOCAL_VIDEO_URL` (the tunnel address), `LOCAL_VIDEO_TOKEN` (same
string), `LINK_FETCH_VIDEO_LOCAL=true`. Without the flag, or when the PC is off, busy or slow, `video.ts` uses Gemini as before.
