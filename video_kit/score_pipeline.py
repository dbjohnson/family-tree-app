"""Shared chapter-anchored library score fetching, loudness normalization, cue resolution, and assembly."""

from __future__ import annotations

import hashlib
import json
import math
import re
import subprocess
import sys
from pathlib import Path
from typing import Callable, Iterable


def run(cmd: list, desc: str = "") -> subprocess.CompletedProcess:
    if desc:
        print(f"-> {desc}", flush=True)
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        print("FAILED:", " ".join(str(c) for c in cmd), file=sys.stderr)
        print(res.stderr[-2000:], file=sys.stderr)
        raise RuntimeError(f"Command failed: {desc}")
    return res


def probe_duration(path: Path) -> float:
    return float(
        subprocess.check_output([
            "ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=nw=1:nk=1", str(path),
        ]).decode().strip()
    )


def fetch_ssh_file_atomic(
    remote_path: str,
    local_dst: Path,
    *,
    hosts: tuple[str, ...] = ("nas.local", "nas"),
    connect_timeout: int = 5,
    label: str = "",
    runner: Callable = subprocess.run,
) -> None:
    """Fetch a remote file via SSH into a temp file and atomically replace local_dst on success."""
    local_dst.parent.mkdir(parents=True, exist_ok=True)
    quoted = remote_path.replace("'", "'\"'\"'")
    last_err = ""
    desc_label = label or local_dst.name
    for host in hosts:
        print(f"-> Fetching {desc_label} from {host}:{remote_path}", flush=True)
        tmp_local = local_dst.with_suffix(local_dst.suffix + ".tmp")
        try:
            with open(tmp_local, "wb") as out_f:
                res = runner(
                    ["ssh", "-o", "BatchMode=yes", "-o", f"ConnectTimeout={connect_timeout}", host, f"cat '{quoted}'"],
                    stdout=out_f,
                    stderr=subprocess.PIPE,
                )
            if res.returncode == 0 and tmp_local.exists() and tmp_local.stat().st_size > 0:
                tmp_local.replace(local_dst)
                last_err = ""
                break
            err_bytes = getattr(res, "stderr", b"")
            last_err = err_bytes.decode(errors="replace") if isinstance(err_bytes, bytes) else str(err_bytes)
        finally:
            tmp_local.unlink(missing_ok=True)
    if last_err or not local_dst.exists() or local_dst.stat().st_size == 0:
        raise RuntimeError(f"Failed to fetch {remote_path} from NAS: {last_err}")


def ensure_cached_tracks(
    nas_music_dir: Path,
    track_sources: dict[str, tuple[str, str]],
    *,
    hosts: tuple[str, ...] = ("nas.local", "nas"),
    connect_timeout: int = 5,
    runner: Callable = subprocess.run,
) -> None:
    """Cache local or NAS-hosted tracks into nas_music_dir using atomic temp-file writes."""
    nas_music_dir.mkdir(parents=True, exist_ok=True)
    for key, (fname, source_path) in track_sources.items():
        local = nas_music_dir / fname
        if local.exists() and local.stat().st_size > 0:
            continue
        src_local = Path(source_path)
        if src_local.exists():
            print(f"-> Caching local track {key} from {src_local}", flush=True)
            tmp_local = local.with_suffix(local.suffix + ".tmp")
            try:
                tmp_local.write_bytes(src_local.read_bytes())
                tmp_local.replace(local)
            finally:
                tmp_local.unlink(missing_ok=True)
            continue
        fetch_ssh_file_atomic(
            source_path,
            local,
            hosts=hosts,
            connect_timeout=connect_timeout,
            label=key,
            runner=runner,
        )


def normalize_track(
    key: str,
    src: Path,
    dst: Path,
    eq: str,
    *,
    sr: int = 44100,
    target_i: float = -18.0,
    target_tp: float = -2.0,
    target_lra: float = 11.0,
) -> None:
    """Two-pass EBU R128 loudness normalization to target_i LUFS + gentle bed EQ."""
    meta_path = dst.with_suffix(".meta.json")
    expected_meta = {"src_size": src.stat().st_size, "eq": eq, "sr": sr}
    if dst.exists() and dst.stat().st_size > 1_000_000 and meta_path.exists():
        try:
            if json.loads(meta_path.read_text(encoding="utf-8")) == expected_meta:
                return
        except (OSError, json.JSONDecodeError):
            pass
    p1 = run(
        [
            "ffmpeg", "-y", "-i", str(src), "-vn",
            "-af", f"{eq},loudnorm=I={target_i}:TP={target_tp}:LRA={target_lra:g}:print_format=json",
            "-f", "null", "-",
        ],
        f"Measure loudness: {key}",
    )
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", p1.stderr, re.S)
    if not m:
        raise RuntimeError(f"Could not parse loudnorm JSON for {key}")
    stats = json.loads(m.group(0))
    ln_filter = (
        f"{eq},"
        f"loudnorm=I={target_i}:TP={target_tp}:LRA={target_lra:g}:linear=true:"
        f"measured_I={stats['input_i']}:"
        f"measured_TP={stats['input_tp']}:"
        f"measured_LRA={stats['input_lra']}:"
        f"measured_thresh={stats['input_thresh']}:"
        f"offset={stats['target_offset']},"
        f"aresample={sr},aformat=channel_layouts=stereo"
    )
    run(
        ["ffmpeg", "-y", "-i", str(src), "-vn", "-af", ln_filter, "-c:a", "pcm_s16le", str(dst)],
        f"Normalize + EQ: {key} ({stats['input_i']} -> {target_i:.1f} LUFS)",
    )
    meta_path.write_text(json.dumps(expected_meta, sort_keys=True), encoding="utf-8")


def get_total_video_duration(
    argv: list[str],
    candidates: Iterable[Path],
    fallback: float | None = None,
    error_message: str = "Pass --duration <sec>",
) -> float:
    for i, arg in enumerate(argv[1:]):
        if arg == "--duration" and i + 2 < len(argv):
            return float(argv[i + 2])
    for candidate in candidates:
        if candidate.exists():
            return probe_duration(candidate)
    if fallback is not None:
        return fallback
    raise RuntimeError(error_message)


def resolve_cues(
    cue_plan: list[tuple[str, float | str, str, float, str]],
    starts: dict,
    total_video_dur: float,
    chapter_starts_json: Path,
    xfade: float = 5.0,
    origin_offset: float = 0.0,
) -> list[tuple[str, float | str, float, float, str, str]]:
    """Compute per-cue durations from chapter_starts.json so crossfades center on anchor chapters."""
    score_dur = max(60.0, total_video_dur - origin_offset) if origin_offset > 0.0 else total_video_dur
    anchors = [0.0]
    for _, _, anchor_key, _, _ in cue_plan[1:]:
        if anchor_key not in starts:
            raise KeyError(f"Anchor chapter '{anchor_key}' missing from {chapter_starts_json}")
        anchors.append(max(anchors[-1] + xfade + 5.0, float(starts[anchor_key]) - origin_offset))
    anchors.append(score_dur)

    n = len(cue_plan)
    resolved = []
    for i, (key, st_spec, anchor_key, gdb, lbl) in enumerate(cue_plan):
        if i == 0:
            dur = (anchors[1] - anchors[0]) + xfade / 2.0
        elif i == n - 1:
            dur = (anchors[n] - anchors[n - 1]) + xfade / 2.0
        else:
            dur = (anchors[i + 1] - anchors[i]) + xfade
        resolved.append((key, st_spec, round(dur, 3), gdb, lbl, anchor_key))
    return resolved


def ensure_long_enough(
    wav_path: Path,
    needed_end: float,
    loop_dir: Path | None = None,
    desc_suffix: str = "",
) -> Path:
    """Seamlessly crossfade-loop a normalized WAV if a chapter exceeds its source duration."""
    dur = probe_duration(wav_path)
    if needed_end <= dur - 0.25:
        return wav_path
    loop_xf = 4.0
    step = max(10.0, dur - loop_xf)
    passes = max(2, math.ceil((needed_end + 2.0) / step) + 1)
    target_dir = loop_dir if loop_dir is not None else wav_path.parent
    looped = target_dir / f"{wav_path.stem}_loop{passes}.wav"
    if looped.exists() and looped.stat().st_mtime >= wav_path.stat().st_mtime:
        return looped
    fc = [f"[0:a]asplit={passes}" + "".join(f"[s{i}]" for i in range(passes))]
    prev = "s0"
    for i in range(1, passes):
        nxt = f"l{i}" if i < passes - 1 else "out"
        fc.append(f"[{prev}][s{i}]acrossfade=d={loop_xf:.2f}:c1=tri:c2=tri[{nxt}]")
        prev = nxt
    suffix = f" {desc_suffix}" if desc_suffix else ""
    run(
        ["ffmpeg", "-y", "-i", str(wav_path), "-filter_complex", ";".join(fc), "-map", "[out]", "-c:a", "pcm_s16le", str(looped)],
        f"Loop {wav_path.name} x{passes}{suffix}",
    )
    return looped


def build_cache_key(
    script_path: Path,
    total_video_dur: float,
    resolved_cues: list,
    extra: dict | None = None,
) -> dict:
    key = {
        "script": hashlib.sha256(script_path.read_bytes()).hexdigest(),
        "total_dur": round(total_video_dur, 2),
        "cues": [[k, str(st), round(d, 2), g] for k, st, d, g, _, _ in resolved_cues],
    }
    if extra:
        key.update(extra)
    return key


def is_score_cached(out_mp3: Path, cache_key_json: Path, cache_key: dict) -> bool:
    if not (out_mp3.exists() and out_mp3.stat().st_size > 1_000_000 and cache_key_json.exists()):
        return False
    try:
        return json.loads(cache_key_json.read_text(encoding="utf-8")) == cache_key
    except (OSError, json.JSONDecodeError):
        return False


def assemble_score(
    resolved_cues: list[tuple[str, float | str, float, float, str, str]],
    wav_for_key: Callable[[str], Path],
    out_mp3: Path,
    cache_key_json: Path,
    cache_key: dict,
    desc: str,
    *,
    natural_ends: dict[str, float] | None = None,
    xfade: float = 5.0,
    sr: int = 44100,
    loop_dir: Path | None = None,
    loop_desc_suffix: str = "",
    timeline_heading: str | None = "Cue timeline:",
    timeline_origin: float = 0.0,
) -> float:
    natural_ends = natural_ends or {}
    cmd = ["ffmpeg", "-y"]
    fc = []
    final_cues = []
    dur_cache: dict[str, float] = {}
    for idx, (key, st_spec, dur, gdb, lbl, anchor_key) in enumerate(resolved_cues):
        wav = wav_for_key(key)
        if st_spec == "end":
            if key not in dur_cache:
                dur_cache[key] = probe_duration(wav)
            end_pt = min(natural_ends.get(key, dur_cache[key]), dur_cache[key])
            st = max(0.0, round(end_pt - dur, 3))
        else:
            st = float(st_spec)
        in_wav = ensure_long_enough(wav, st + dur, loop_dir=loop_dir, desc_suffix=loop_desc_suffix)
        cmd += ["-i", str(in_wav)]
        fc.append(
            f"[{idx}:a]atrim=start={st:.3f}:duration={dur:.3f},asetpts=PTS-STARTPTS,"
            f"volume={gdb:+.1f}dB[c{idx}]"
        )
        final_cues.append((key, st, dur, gdb, lbl, anchor_key))

    prev = "c0"
    for idx in range(1, len(final_cues)):
        nxt = f"m{idx}"
        fc.append(f"[{prev}][c{idx}]acrossfade=d={xfade:.2f}:c1=tri:c2=tri[{nxt}]")
        prev = nxt

    fc.append(f"[{prev}]alimiter=limit=0.95[out]")
    cmd += [
        "-filter_complex", ";".join(fc),
        "-map", "[out]",
        "-ar", str(sr), "-ac", "2", "-c:a", "libmp3lame", "-b:a", "256k",
        str(out_mp3),
    ]
    run(cmd, desc)

    if timeline_heading:
        t = timeline_origin
        print(f"\n{timeline_heading}")
        for key, st, dur, gdb, lbl, anchor_key in final_cues:
            end = t + dur
            print(
                f"  {int(t // 60):02d}:{t % 60:05.2f} - {int(end // 60):02d}:{end % 60:05.2f} "
                f"[{anchor_key:5s}] | {lbl} (src@{st:.1f}s, {gdb:+.1f} dB)"
            )
            t = end - xfade

    out_dur = probe_duration(out_mp3)
    cache_key_json.parent.mkdir(parents=True, exist_ok=True)
    cache_key_json.write_text(json.dumps(cache_key, indent=2, sort_keys=True), encoding="utf-8")
    return out_dur
