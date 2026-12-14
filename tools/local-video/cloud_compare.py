"""HAN-204 step 4: run the same reels through the cloud fallback (same calls as supabase/functions/process-link/video.ts)
so local and cloud can be compared side by side, with real time and token usage.

Reads the videos feasibility.py already downloaded (out.<time>/<reel id>/video.*). Needs OPENAI_API_KEY and GEMINI_API_KEY
in YOUR shell (PowerShell: $env:OPENAI_API_KEY="..."). Keys are never written to the output files.
Sends each video to OpenAI and Google; that is the point of the test.
"""
import argparse, base64, json, os, re, sys, time
from pathlib import Path
import requests

NL = chr(10)
VISION_PROMPT = (
    "Transcribe this short video for a recommendation extractor. Reply with JSON only:" + NL
    + '{"speech": "<what is said, verbatim, in order>", "on_screen_text": "<all readable text shown in the video, in order>"}' + NL
    + 'Copy words exactly. Do not summarize, translate, describe visuals or add anything that is not said or shown. Use "" when there is none.')

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("run_dir", help="the out.<time> folder from feasibility.py (holds <reel>/video.mp4)")
    ap.add_argument("--transcribe-model", default=os.environ.get("TRANSCRIBE_MODEL", "gpt-transcribe"))
    ap.add_argument("--gemini-model", default=os.environ.get("GEMINI_MODEL", "gemini-2.5-flash"))
    a = ap.parse_args()
    ok, gk = os.environ.get("OPENAI_API_KEY", "").strip(), os.environ.get("GEMINI_API_KEY", "").strip()
    if not ok and not gk: sys.exit("Set OPENAI_API_KEY and/or GEMINI_API_KEY first.")
    run = Path(a.run_dir); rows = []
    for d in sorted(p for p in run.iterdir() if p.is_dir()):
        vids = list(d.glob("video.*"))
        if not vids: continue
        v = vids[0]; row = {"id": d.name, "mb": round(v.stat().st_size / 1e6, 1)}
        if ok:
            t = time.time()
            try:
                r = requests.post("https://api.openai.com/v1/audio/transcriptions", headers={"authorization": f"Bearer {ok}"},
                                  data={"model": a.transcribe_model, "response_format": "text"},
                                  files={"file": ("reel.mp4", v.read_bytes(), "video/mp4")}, timeout=120)
                row["openai_status"] = r.status_code
                row["openai_speech"] = r.text.strip() if r.ok else r.text[:200]
            except Exception as e: row["openai_error"] = f"{type(e).__name__}: {e}"[:200]
            row["openai_s"] = round(time.time() - t, 2)
        if gk:
            t = time.time()
            try:
                r = requests.post(f"https://generativelanguage.googleapis.com/v1beta/models/{a.gemini_model}:generateContent",
                                  headers={"x-goog-api-key": gk}, timeout=120,
                                  json={"contents": [{"parts": [{"inline_data": {"mime_type": "video/mp4", "data": base64.b64encode(v.read_bytes()).decode()}},
                                                                {"text": VISION_PROMPT}]}],
                                        "generationConfig": {"responseMimeType": "application/json", "temperature": 0}})
                row["gemini_status"] = r.status_code
                if r.ok:
                    j = r.json(); row["gemini_usage"] = j.get("usageMetadata")
                    txt = j["candidates"][0]["content"]["parts"][0]["text"]
                    try: p = json.loads(txt); row["gemini_speech"] = p.get("speech", ""); row["gemini_on_screen_text"] = p.get("on_screen_text", "")
                    except ValueError: row["gemini_raw"] = txt[:2000]
                else: row["gemini_error"] = r.text[:200]
            except Exception as e: row["gemini_error"] = f"{type(e).__name__}: {e}"[:200]
            row["gemini_s"] = round(time.time() - t, 2)
        rows.append(row); print(d.name, {k: row.get(k) for k in ("openai_s", "gemini_s", "openai_status", "gemini_status")})
    with open(run / "cloud_results.jsonl", "w", encoding="utf-8") as f:
        for r in rows: f.write(json.dumps(r, ensure_ascii=False) + NL)
    md = [f"# Cloud run for {run.name}", "", f"transcribe={a.transcribe_model}, gemini={a.gemini_model}", "", "| reel | MB | openai s | gemini s | gemini in/out tokens |", "|---|---|---|---|---|"]
    for r in rows:
        u = r.get("gemini_usage") or {}
        md.append(f"| {r['id']} | {r['mb']} | {r.get('openai_s', '-')} | {r.get('gemini_s', '-')} | {u.get('promptTokenCount', '-')}/{u.get('candidatesTokenCount', '-')}+{u.get('thoughtsTokenCount', 0)} |")
    md += ["", "## Text read per reel", ""]
    for r in rows:
        md += [f"### {r['id']}", f"- **openai speech:** {r.get('openai_speech') or r.get('openai_error') or '(none)'}",
               f"- **gemini speech:** {r.get('gemini_speech') or r.get('gemini_error') or '(none)'}",
               f"- **gemini on-screen:** {r.get('gemini_on_screen_text') or '(none)'}", ""]
    (run / "cloud_report.md").write_text(NL.join(md), encoding="utf-8")
    print(NL + f"Done. Send me {run / 'cloud_report.md'} and {run / 'cloud_results.jsonl'}")

if __name__ == "__main__":
    main()
