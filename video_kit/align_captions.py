"""Shared word-level caption alignment using faster-whisper and monotonic SequenceMatcher alignment."""

from __future__ import annotations

import argparse
import difflib
import json
import math
import re
import subprocess
import sys
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    import numpy as np

MAX_CHUNK_CHARS = 82


def load_audio_16k(path: Path) -> "np.ndarray":
    """Decode any audio/video file to 16 kHz mono float32 via ffmpeg."""
    import numpy as np

    raw = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(path),
        "-f", "f32le", "-acodec", "pcm_f32le", "-ac", "1", "-ar", "16000", "-",
    ])
    return np.frombuffer(raw, dtype=np.float32)


def probe_duration(path: Path) -> float:
    return float(
        subprocess.check_output([
            "ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=nw=1:nk=1", str(path),
        ]).decode().strip()
    )


def normalize_token(tok: str) -> list[str]:
    """Normalize one orthographic token into 1+ lowercase alphanumeric sub-tokens."""
    s = tok.lower().replace("'", "").replace("\u2019", "").replace('"', "")
    parts = re.split(r"[^a-z0-9]+", s)
    return [p for p in parts if p]


def chunk_sentence(txt: str, max_chars: int = MAX_CHUNK_CHARS) -> list[str]:
    """Split a long sentence into balanced readable chunks without exceeding max_chars."""
    if len(txt) <= max_chars:
        return [txt]
    words = txt.split()
    chunks: list[str] = []
    start = 0
    n = len(words)
    while start < n:
        rem_txt = " ".join(words[start:])
        if len(rem_txt) <= max_chars:
            chunks.append(rem_txt)
            break
        rem_chunks = max(2, math.ceil(len(rem_txt) / max_chars))
        target = len(rem_txt) / rem_chunks
        max_end = start
        cur_len = 0
        for i in range(start, n):
            added = len(words[i]) + (1 if cur_len > 0 else 0)
            if cur_len > 0 and cur_len + added > max_chars:
                break
            cur_len += added
            max_end = i + 1
        split_idx = max_end
        scan_len = 0
        for i in range(start, max_end):
            scan_len += len(words[i]) + (1 if scan_len > 0 else 0)
            rem_after = n - (i + 1)
            if rem_after >= rem_chunks - 1:
                rem_after_len = len(" ".join(words[i + 1 :]))
                at_punct = (
                    words[i].endswith((",", ";", ":"))
                    and scan_len >= target * 0.65
                    and rem_after_len <= max_chars * (rem_chunks - 1)
                )
                if at_punct or scan_len >= target:
                    split_idx = i + 1
                    break
        chunks.append(" ".join(words[start:split_idx]))
        start = split_idx
    return chunks


def load_cache(cache_path: Path) -> dict:
    if cache_path.exists():
        try:
            return json.loads(cache_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}
    return {}


def save_cache(cache_path: Path, cache: dict) -> None:
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(cache, indent=2) + "\n", encoding="utf-8")


def transcribe_words_cached(
    path: Path,
    model_holder: list,
    cache: dict,
    cache_path: Path | None = None,
) -> list[dict]:
    """Return list of {w, s, e} dicts for path, using size+mtime_ns cache."""
    st = path.stat()
    key = str(path.resolve())
    entry = cache.get(key)
    if (
        entry
        and entry.get("size") == st.st_size
        and entry.get("mtime_ns") == st.st_mtime_ns
        and isinstance(entry.get("words"), list)
    ):
        return entry["words"]

    if not model_holder:
        from faster_whisper import WhisperModel

        print("-> Loading faster-whisper base.en (CPU int8)...", flush=True)
        model_holder.append(WhisperModel("base.en", device="cpu", compute_type="int8"))
    model = model_holder[0]

    print(f"-> Transcribing {path.name} with faster-whisper...", flush=True)
    audio = load_audio_16k(path)
    segs, _ = model.transcribe(audio, word_timestamps=True, vad_filter=False)
    words: list[dict] = []
    for seg in segs:
        if not seg.words:
            continue
        for w in seg.words:
            txt = w.word.strip()
            if not txt:
                continue
            words.append({
                "w": txt,
                "s": round(float(w.start), 3),
                "e": round(float(w.end), 3),
            })

    cache[key] = {
        "size": st.st_size,
        "mtime_ns": st.st_mtime_ns,
        "words": words,
    }
    if cache_path is not None:
        save_cache(cache_path, cache)
    return words


def expand_asr_tokens(asr_words: list[dict]) -> tuple[list[str], list[tuple[float, float]]]:
    """Expand ASR words into normalized sub-tokens with proportional time spans."""
    norms: list[str] = []
    spans: list[tuple[float, float]] = []
    for item in asr_words:
        sub = normalize_token(item["w"])
        if not sub:
            continue
        s0, e0 = float(item["s"]), float(item["e"])
        if len(sub) == 1:
            norms.append(sub[0])
            spans.append((s0, e0))
        else:
            tot = sum(len(x) for x in sub) or 1
            t = s0
            for idx, x in enumerate(sub):
                dt = (e0 - s0) * (len(x) / tot)
                t_next = e0 if idx == len(sub) - 1 else t + dt
                norms.append(x)
                spans.append((t, t_next))
                t = t_next
    return norms, spans


def _fill_proportional(
    tok_times: list[tuple[float, float] | None],
    char_lens: list[int],
    start_idx: int,
    end_idx: int,
    t_start: float,
    t_end: float,
) -> None:
    if start_idx >= end_idx:
        return
    span = max(0.0, t_end - t_start)
    tot_c = sum(char_lens[start_idx:end_idx]) or 1
    t = t_start
    for i in range(start_idx, end_idx):
        dt = span * (char_lens[i] / tot_c)
        t_next = t_end if i == end_idx - 1 else t + dt
        tok_times[i] = (t, t_next)
        t = t_next


def align_script_to_asr(
    sentences: list[str],
    asr_words: list[dict],
    audio_dur: float,
    max_chunk_chars: int = MAX_CHUNK_CHARS,
) -> tuple[list[dict], list[dict]]:
    """Align script sentences and <=max_chunk_chars caption chunks monotonically to ASR word timestamps."""
    audio_dur = max(0.0, float(audio_dur))
    chunks_meta: list[dict] = []
    script_norms: list[str] = []
    script_char_lens: list[int] = []
    sent_token_ranges: list[tuple[int, int]] = []

    for s_idx, sent in enumerate(sentences):
        s_tok_start = len(script_norms)
        for ch_txt in chunk_sentence(sent, max_chunk_chars):
            c_tok_start = len(script_norms)
            for raw_w in ch_txt.split():
                subs = normalize_token(raw_w)
                if not subs:
                    subs = ["x"]
                for sub in subs:
                    script_norms.append(sub)
                    script_char_lens.append(max(1, len(sub)))
            c_tok_end = len(script_norms) - 1
            chunks_meta.append({
                "text": ch_txt,
                "sent_idx": s_idx,
                "tok_start": c_tok_start,
                "tok_end": c_tok_end,
            })
        s_tok_end = len(script_norms) - 1
        sent_token_ranges.append((s_tok_start, s_tok_end))

    n_scr = len(script_norms)
    asr_norms, asr_spans = expand_asr_tokens(asr_words)
    n_asr = len(asr_norms)

    tok_times: list[tuple[float, float] | None] = [None] * n_scr

    if n_scr > 0 and n_asr > 0:
        sm = difflib.SequenceMatcher(None, script_norms, asr_norms, autojunk=False)
        for tag, i1, i2, j1, j2 in sm.get_opcodes():
            if tag == "equal":
                for k in range(i2 - i1):
                    tok_times[i1 + k] = asr_spans[j1 + k]
            elif tag == "replace":
                s_len = i2 - i1
                a_len = j2 - j1
                if s_len == a_len:
                    for k in range(s_len):
                        tok_times[i1 + k] = asr_spans[j1 + k]
                else:
                    a_pos = j1
                    for si in range(i1, i2):
                        sw = script_norms[si]
                        best_j = None
                        best_r = 0.58
                        for aj in range(a_pos, min(j2, a_pos + max(4, a_len - s_len + 3))):
                            aw = asr_norms[aj]
                            r = difflib.SequenceMatcher(None, sw, aw).ratio()
                            if r > best_r:
                                best_r = r
                                best_j = aj
                        if best_j is not None:
                            tok_times[si] = asr_spans[best_j]
                            a_pos = best_j + 1
                    if all(tok_times[si] is None for si in range(i1, i2)):
                        _fill_proportional(
                            tok_times,
                            script_char_lens,
                            i1,
                            i2,
                            asr_spans[j1][0],
                            asr_spans[j2 - 1][1],
                        )

    matched_idxs = [i for i, v in enumerate(tok_times) if v is not None]
    if not matched_idxs:
        _fill_proportional(tok_times, script_char_lens, 0, n_scr, 0.0, audio_dur)
    else:
        first_m = matched_idxs[0]
        if first_m > 0:
            t_end = tok_times[first_m][0]
            t_start = max(0.0, min(asr_spans[0][0] if asr_spans else 0.0, t_end - 0.15 * first_m))
            _fill_proportional(tok_times, script_char_lens, 0, first_m, t_start, t_end)

        for m_pos in range(len(matched_idxs) - 1):
            a = matched_idxs[m_pos]
            b = matched_idxs[m_pos + 1]
            if b - a <= 1:
                continue
            t_start = tok_times[a][1]
            t_end = max(t_start, tok_times[b][0])
            _fill_proportional(tok_times, script_char_lens, a + 1, b, t_start, t_end)

        last_m = matched_idxs[-1]
        if last_m < n_scr - 1:
            t_start = tok_times[last_m][1]
            t_end = max(t_start, asr_spans[-1][1] if asr_spans else audio_dur)
            _fill_proportional(tok_times, script_char_lens, last_m + 1, n_scr, t_start, t_end)

    for i in range(n_scr):
        s0, e0 = tok_times[i]
        s0 = min(audio_dur, max(0.0, s0))
        if i > 0:
            prev_s, _ = tok_times[i - 1]
            s0 = max(s0, prev_s)
        e0 = min(audio_dur, max(e0, s0))
        tok_times[i] = (s0, e0)

    aligned_sentences: list[dict] = []
    for s_idx, sent in enumerate(sentences):
        ts, te = sent_token_ranges[s_idx]
        s0 = min(audio_dur, max(0.0, tok_times[ts][0]))
        e0 = min(audio_dur, max(s0, tok_times[te][1]))
        aligned_sentences.append({
            "start": round(s0, 3),
            "end": round(e0, 3),
            "text": sent,
        })

    aligned_chunks: list[dict] = []
    for idx, cm in enumerate(chunks_meta):
        raw_s = min(audio_dur, max(0.0, tok_times[cm["tok_start"]][0]))
        raw_e = min(audio_dur, max(raw_s, tok_times[cm["tok_end"]][1]))
        next_s = (
            min(audio_dur, tok_times[chunks_meta[idx + 1]["tok_start"]][0])
            if idx + 1 < len(chunks_meta)
            else audio_dur
        )
        end_t = min(audio_dur, raw_e + 0.16)
        if idx + 1 < len(chunks_meta):
            end_t = min(end_t, max(raw_e, next_s - 0.02))
        start_t = raw_s
        if aligned_chunks:
            prev_end = aligned_chunks[-1]["end"]
            if start_t < prev_end:
                prev_start = aligned_chunks[-1]["start"]
                clamped_prev_end = min(audio_dur, max(prev_start + 0.08, start_t))
                aligned_chunks[-1]["end"] = round(min(audio_dur, max(prev_start, clamped_prev_end)), 3)
                start_t = min(audio_dur, max(start_t, aligned_chunks[-1]["end"]))
        end_t = min(audio_dur, max(end_t, start_t + 0.15))
        if end_t < start_t:
            end_t = start_t
        aligned_chunks.append({
            "start": round(start_t, 3),
            "end": round(end_t, 3),
            "text": cm["text"],
            "sent_idx": cm["sent_idx"],
        })

    return aligned_sentences, aligned_chunks


def align_all_chapters(
    narr_meta: Path,
    narr_wav_dir: Path,
    cache_path: Path,
    aligned_out: Path,
    *,
    max_chunk_chars: int = MAX_CHUNK_CHARS,
    key_width: int = 24,
    missing_hint: str = "run gen_narration_eleven.py first",
) -> dict:
    meta = json.loads(narr_meta.read_text(encoding="utf-8"))
    cache = load_cache(cache_path)
    model_holder: list = []
    out: dict = {"chapters": {}}

    for ch_key, info in meta.items():
        if ch_key.startswith("_") or not isinstance(info, dict):
            continue
        wav_path = narr_wav_dir / f"{ch_key}.wav"
        if not wav_path.exists():
            hint = f" ({missing_hint})" if missing_hint else ""
            raise FileNotFoundError(f"Missing chapter WAV: {wav_path}{hint}")
        wav_dur = probe_duration(wav_path)
        asr_words = transcribe_words_cached(wav_path, model_holder, cache, cache_path=cache_path)
        sentences = [c["text"] for c in info["captions"]]
        aligned_sents, aligned_chunks = align_script_to_asr(
            sentences, asr_words, wav_dur, max_chunk_chars=max_chunk_chars
        )
        out["chapters"][ch_key] = {
            "duration": round(wav_dur, 3),
            "sentences": aligned_sents,
            "chunks": aligned_chunks,
        }
        print(
            f"  aligned {ch_key:{key_width}s}: {len(sentences):2d} sents, {len(aligned_chunks):2d} chunks, "
            f"{len(asr_words):3d} ASR words (wav={wav_dur:.2f}s)",
            flush=True,
        )

    aligned_out.parent.mkdir(parents=True, exist_ok=True)
    aligned_out.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {aligned_out}", flush=True)
    return out


def run_cli(
    narr_meta: Path,
    narr_wav_dir: Path,
    cache_path: Path,
    aligned_out: Path,
    *,
    argv: list[str] | None = None,
    description: str = "Word-level caption alignment using faster-whisper.",
    max_chunk_chars: int = MAX_CHUNK_CHARS,
    key_width: int = 24,
    missing_hint: str = "run gen_narration_eleven.py first",
) -> None:
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument(
        "--transcribe",
        nargs="+",
        metavar="PATH",
        help="Transcribe arbitrary audio/video paths with cache and print JSON.",
    )
    args = parser.parse_args(sys.argv[1:] if argv is None else argv)
    if args.transcribe:
        cache = load_cache(cache_path)
        model_holder: list = []
        res = {}
        for arg in args.transcribe:
            p = Path(arg)
            res[str(p)] = transcribe_words_cached(p, model_holder, cache, cache_path=cache_path)
        print(json.dumps(res, indent=2))
    else:
        align_all_chapters(
            narr_meta,
            narr_wav_dir,
            cache_path,
            aligned_out,
            max_chunk_chars=max_chunk_chars,
            key_width=key_width,
            missing_hint=missing_hint,
        )
