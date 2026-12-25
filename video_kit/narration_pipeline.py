"""Shared narration synthesis, street/year verbalization, pause alignment, and chapter WAV pipeline."""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import subprocess
import time
import urllib.request
from pathlib import Path
from typing import Callable

_ONES = [
    "", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
    "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
    "seventeen", "eighteen", "nineteen",
]
_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
_DECADE_PLURAL = {
    20: "twenties", 30: "thirties", 40: "forties", 50: "fifties",
    60: "sixties", 70: "seventies", 80: "eighties", 90: "nineties",
}
_DEFAULT_STREET_SUFFIXES = (
    "Street", "St.", "Avenue", "Ave.", "Road", "Rd.", "Drive", "Dr.",
    "Lane", "Ln.", "Court", "Ct.", "Place", "Pl.", "Boulevard", "Blvd.", "Way",
)


def _num_2d(n: int) -> str:
    if n < 20:
        return _ONES[n]
    t, o = divmod(n, 10)
    return f"{_TENS[t]}-{_ONES[o]}" if o else _TENS[t]


def expand_street_numbers(
    text: str,
    explicit_map: dict[str, str] | None = None,
    extra_suffixes: tuple[str, ...] = (),
) -> str:
    """Speak 3-, 4-, and 5-digit street numbers cleanly for TTS."""
    if explicit_map:
        for num_str, spoken in explicit_map.items():
            text = re.sub(rf"\b{re.escape(num_str)}\b", spoken, text)

    suffixes = "|".join(re.escape(s) for s in (*_DEFAULT_STREET_SUFFIXES, *extra_suffixes))
    street_re = re.compile(
        rf"\b(\d{{4,5}})(?=\s+(?:[A-Z][a-zA-Z.'-]*\s+){{0,2}}(?:{suffixes})\b)"
    )

    def repl(m):
        raw = m.group(1)
        if len(raw) == 4:
            hi, lo = int(raw[:2]), int(raw[2:])
            if lo == 0:
                return f"{_num_2d(hi)} hundred"
            if lo < 10:
                return f"{_num_2d(hi)} oh-{_ONES[lo]}"
            return f"{_num_2d(hi)} {_num_2d(lo)}"
        hi, mid, lo = int(raw[:2]), int(raw[2]), int(raw[3:])
        mid_s = "zero" if mid == 0 else _ONES[mid]
        lo_s = "hundred" if lo == 0 else (f"oh-{_ONES[lo]}" if lo < 10 else _num_2d(lo))
        return f"{_num_2d(hi)} {mid_s} {lo_s}"

    return street_re.sub(repl, text)


def expand_years_for_kokoro(text: str) -> str:
    """Convert 4-digit years/decades (1600-1999) into natural spoken English for espeak/Kokoro."""
    def repl_decade(m):
        y = int(m.group(1))
        c, d = divmod(y, 100)
        return f"{_num_2d(c)} {_DECADE_PLURAL.get(d, _num_2d(d) + 's')}"

    def repl_year(m):
        y = int(m.group(0))
        c, r = divmod(y, 100)
        if r == 0:
            return f"{_num_2d(c)} hundred"
        if r < 10:
            return f"{_num_2d(c)} oh {_ONES[r]}"
        return f"{_num_2d(c)} {_num_2d(r)}"

    text = re.sub(r"\b(1[6-9]\d0)s\b", repl_decade, text)
    text = re.sub(r"\b1[6-9]\d{2}\b", repl_year, text)
    return text


def load_api_key(root: Path, env_var: str = "OPENROUTER_API_KEY") -> str:
    with open(root / ".env", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                if k.strip() == env_var:
                    return v.strip().strip("\"'")
    raise RuntimeError(f"{env_var} not found in .env")


def synthesize_elevenlabs(
    api_key: str,
    text: str,
    out_mp3: Path,
    model: str,
    voice: str,
    pronunciation_fn: Callable[[str], str],
) -> None:
    tts_text = pronunciation_fn(text)
    payload = json.dumps({
        "model": model,
        "input": tts_text,
        "voice": voice,
        "response_format": "mp3",
    }).encode("utf-8")
    for attempt in range(3):
        try:
            req = urllib.request.Request(
                "https://openrouter.ai/api/v1/audio/speech",
                data=payload,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=120) as resp:
                data = resp.read()
            out_mp3.write_bytes(data)
            return
        except Exception as e:
            if attempt == 2:
                raise
            print(f"Retry {attempt + 1} after error: {e}", flush=True)
            time.sleep(2)


synthesize_paragraph = synthesize_elevenlabs


def make_elevenlabs_synthesizer(
    root: Path,
    model: str,
    voice: str,
    pronunciation_fn: Callable[[str], str],
) -> Callable[[str, Path], None]:
    api_key_holder: list[str] = []

    def _synth(text: str, out_mp3: Path) -> None:
        if not api_key_holder:
            api_key_holder.append(load_api_key(root))
        synthesize_elevenlabs(api_key_holder[0], text, out_mp3, model, voice, pronunciation_fn)

    return _synth


def probe_duration(path: Path) -> float:
    return float(
        subprocess.check_output([
            "ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=nw=1:nk=1", str(path),
        ]).decode().strip()
    )


def detect_pauses(path: Path) -> list[tuple[float, float]]:
    """Find silence midpoints inside a paragraph MP3 so sentence captions align cleanly to breaths."""
    res = subprocess.run(
        ["ffmpeg", "-i", str(path), "-af", "silencedetect=n=-34dB:d=0.22", "-f", "null", "-"],
        capture_output=True, text=True,
    )
    pauses: list[tuple[float, float]] = []
    cur_start = None
    for line in res.stderr.splitlines():
        m1 = re.search(r"silence_start:\s*([0-9.]+)", line)
        m2 = re.search(r"silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)", line)
        if m1:
            cur_start = float(m1.group(1))
        elif m2 and cur_start is not None:
            end = float(m2.group(1))
            dur = float(m2.group(2))
            pauses.append(((cur_start + end) / 2.0, dur))
            cur_start = None
    return pauses


def align_sentences_to_paragraph(
    sentences: list[str],
    para_dur: float,
    pauses: list[tuple[float, float]],
    offset: float,
) -> list[dict]:
    """Align sentence boundaries monotonically to real pauses within +/-1.8s of proportional estimate."""
    para_dur = max(0.0, float(para_dur))
    total_chars = sum(len(s) for s in sentences) or 1
    boundaries = [0.0]
    cum = 0
    n_sents = len(sentences)
    for i in range(n_sents - 1):
        cum += len(sentences[i])
        est = para_dur * (cum / total_chars)
        rem = n_sents - 1 - i
        max_pause_t = para_dur - max(0.8, 0.05 * rem)
        candidates = [
            p for p in pauses
            if abs(p[0] - est) <= 1.8 and p[0] > boundaries[-1] + 0.8 and p[0] < max_pause_t
        ]
        if candidates:
            best = min(candidates, key=lambda p: abs(p[0] - est) - p[1] * 0.6)
            boundaries.append(best[0])
        else:
            min_t = boundaries[-1] + 0.05
            max_t = para_dur - 0.05 * rem
            if min_t >= max_t:
                clamped = boundaries[-1] + max(0.0, para_dur - boundaries[-1]) / (rem + 1)
            else:
                clamped = min(max(est, min_t), max_t)
            boundaries.append(clamped)
    boundaries.append(para_dur)

    return [
        {
            "start": round(offset + boundaries[i], 3),
            "end": round(offset + boundaries[i + 1], 3),
            "text": s,
        }
        for i, s in enumerate(sentences)
    ]


def speech_inputs(
    chapter_parts: dict[str, list[tuple[str, list[str]]]],
    hash_prefix: list[str],
    pronunciation_fn: Callable[[str], str],
):
    for parts in chapter_parts.values():
        for name, sentences in parts:
            text = " ".join(sentences)
            inputs = [*hash_prefix, pronunciation_fn(text)]
            digest = hashlib.sha256(json.dumps(inputs).encode()).hexdigest()
            yield name, text, digest


def require_current_narration(
    meta: dict,
    narr_dir: Path,
    chapter_parts: dict[str, list[tuple[str, list[str]]]],
    hash_prefix: list[str],
    pronunciation_fn: Callable[[str], str],
    error_message: str,
) -> None:
    manifest = narr_dir / "speech_hashes.json"
    hashes = json.loads(manifest.read_text(encoding="utf-8")) if manifest.exists() else {}
    expected = {name: digest for name, _, digest in speech_inputs(chapter_parts, hash_prefix, pronunciation_fn)}
    if hashes != expected or any(
        [cap["text"] for cap in meta.get(chapter, {}).get("captions", [])]
        != [s for _, sentences in parts for s in sentences]
        for chapter, parts in chapter_parts.items()
    ):
        raise RuntimeError(error_message)


def prepare_narration(
    root: Path,
    narr_dir: Path,
    chapter_parts: dict[str, list[tuple[str, list[str]]]],
    hash_prefix: list[str],
    pronunciation_fn: Callable[[str], str],
    synthesize_fn: Callable[[str, Path], None],
    log_prefix: str = "",
) -> None:
    """Keep paid recordings across interruptions without mixing two scripts in narration/."""
    narr_dir.mkdir(parents=True, exist_ok=True)
    cache = root / ".cache" / "speech"
    cache.mkdir(parents=True, exist_ok=True)
    manifest = narr_dir / "speech_hashes.json"
    hashes = json.loads(manifest.read_text(encoding="utf-8")) if manifest.exists() else {}
    pending: dict[Path, Path] = {}
    updated: dict[str, str] = {}
    for name, text, digest in speech_inputs(chapter_parts, hash_prefix, pronunciation_fn):
        updated[name] = digest
        target = narr_dir / name
        if hashes.get(name) == digest and target.exists() and target.stat().st_size >= 10_000:
            continue
        saved = cache / f"{digest}.mp3"
        if not saved.exists():
            prefix = f"{log_prefix} " if log_prefix else ""
            print(f"-> {prefix}Synthesizing {name} ({len(text)} chars)...", flush=True)
            draft = saved.with_suffix(".tmp.mp3")
            synthesize_fn(text, draft)
            probe_duration(draft)
            draft.replace(saved)
        pending[target] = saved

    for target, saved in pending.items():
        draft = target.with_suffix(".tmp.mp3")
        shutil.copyfile(saved, draft)
        draft.replace(target)
    manifest.write_text(json.dumps(updated, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def build_narration_chapters(
    narr_dir: Path,
    build_wav_dir: Path,
    chapter_parts: dict[str, list[tuple[str, list[str]]]],
    para_pause: float,
    summary_label: str,
    initial_meta: dict | None = None,
) -> dict:
    narr_dir.mkdir(parents=True, exist_ok=True)
    build_wav_dir.mkdir(parents=True, exist_ok=True)
    meta: dict = dict(initial_meta) if initial_meta else {}

    for ch_key, parts in chapter_parts.items():
        para_wavs: list[Path] = []
        captions: list[dict] = []
        t_cur = 0.0
        part_names: list[str] = []

        for p_idx, (mp3_name, sentences) in enumerate(parts):
            p_mp3 = narr_dir / mp3_name
            part_names.append(mp3_name)

            dur = probe_duration(p_mp3)
            pauses = detect_pauses(p_mp3)
            captions.extend(align_sentences_to_paragraph(sentences, dur, pauses, t_cur))

            p_wav = build_wav_dir / f"{Path(mp3_name).stem}.wav"
            subprocess.run(
                ["ffmpeg", "-y", "-i", str(p_mp3), "-ar", "44100", "-ac", "2", str(p_wav), "-loglevel", "error"],
                check=True,
            )
            para_wavs.append(p_wav)
            t_cur += dur

            if p_idx < len(parts) - 1:
                sil_wav = build_wav_dir / f"_sil_{ch_key}_{p_idx}.wav"
                subprocess.run(
                    [
                        "ffmpeg", "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
                        "-t", f"{para_pause:.3f}", str(sil_wav), "-loglevel", "error",
                    ],
                    check=True,
                )
                para_wavs.append(sil_wav)
                t_cur += para_pause

        concat_list = build_wav_dir / f"_{ch_key}_list.txt"
        concat_list.write_text("\n".join(f"file '{w}'" for w in para_wavs), encoding="utf-8")
        raw_ch = build_wav_dir / f"{ch_key}_raw.wav"
        norm_ch = build_wav_dir / f"{ch_key}.wav"
        subprocess.run(
            ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(concat_list), "-c", "copy", str(raw_ch), "-loglevel", "error"],
            check=True,
        )
        subprocess.run(
            [
                "ffmpeg", "-y", "-i", str(raw_ch),
                "-af", "highpass=f=60,loudnorm=I=-16:TP=-1.5:LRA=11",
                "-ar", "44100", "-ac", "2", str(norm_ch), "-loglevel", "error",
            ],
            check=True,
        )
        raw_ch.unlink(missing_ok=True)
        final_dur = probe_duration(norm_ch)
        meta[ch_key] = {"duration": round(final_dur, 3), "parts": part_names, "captions": captions}
        print(f"{ch_key}: {final_dur:.2f}s ({len(parts)} parts, {len(captions)} sentences)", flush=True)

    (narr_dir / "meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    total = sum(v["duration"] for v in meta.values() if isinstance(v, dict))
    print(f"Total {summary_label}: {total:.1f}s ({total / 60:.2f} min)", flush=True)
    return meta
