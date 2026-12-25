"""Shared documentary rendering, overlay, Ken Burns, xfade, worker pool, audio bus, and ASS subtitle helpers."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
import math
import os
import subprocess
import threading
from pathlib import Path
from typing import Callable

import cairo

W_OUT, H_OUT = 1920, 1080
FPS = 30
XFADE = 0.75

# (label, pill_bg, pill_border, pill_fg)
LineStyle = tuple[str, str, str, str]


class ClipPool:
    """Bounded worker pool for parallel clip rendering with safe main-thread flushing."""

    def __init__(
        self,
        workers: int | None = None,
        preset: str | None = None,
        ffmpeg_threads: int | None = None,
    ) -> None:
        default_workers = min(4, max(1, (os.cpu_count() or 4) // 2))
        self.workers = max(1, workers if workers is not None else int(os.environ.get("VIDEO_WORKERS") or default_workers))
        self.preset = preset if preset is not None else os.environ.get("CLIP_PRESET", "superfast")
        self.ffmpeg_threads = max(
            1,
            ffmpeg_threads if ffmpeg_threads is not None else int(os.environ.get("CLIP_FFMPEG_THREADS", "2")),
        )
        self._pool: ThreadPoolExecutor | None = None
        self._pending: list = []

    def _get_pool(self) -> ThreadPoolExecutor:
        if self._pool is None:
            self._pool = ThreadPoolExecutor(max_workers=self.workers)
        return self._pool

    def submit(self, fn: Callable, *args, **kwargs) -> None:
        if self.workers <= 1:
            fn(*args, **kwargs)
            return
        self._pending.append(self._get_pool().submit(fn, *args, **kwargs))

    def flush(self) -> None:
        if not self._pending:
            return
        pending = list(self._pending)
        self._pending.clear()
        for fut in pending:
            fut.result()

    def flush_on_main_thread(self) -> None:
        if self._pending and threading.current_thread() is threading.main_thread():
            self.flush()


def run(cmd: list, desc: str = "") -> str:
    if desc:
        print(f"-> {desc}", flush=True)
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        print("FAILED CMD:", " ".join(str(c) for c in cmd))
        print("STDERR:", res.stderr[-2500:])
        raise RuntimeError(f"Command failed: {desc}")
    return res.stdout


def probe_duration(path: Path, before_probe: Callable[[], None] | None = None) -> float:
    if before_probe is not None:
        before_probe()
    out = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=duration", "-of", "default=nw=1:nk=1", str(path),
    ]).decode().strip()
    if out and out != "N/A":
        return float(out)
    return float(
        subprocess.check_output([
            "ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=nw=1:nk=1", str(path),
        ]).decode().strip()
    )


def file_sig(path: Path | None) -> list | None:
    if not path or not path.exists():
        return None
    st = path.stat()
    return [str(path.resolve()), st.st_mtime_ns, st.st_size]


def cache_hit(
    out_path: Path,
    key_obj: dict,
    *,
    min_size: int = 40_000,
    expected_dur: float | None = None,
    tol: float = 0.04,
    before_probe: Callable[[], None] | None = None,
) -> bool:
    if not (out_path.exists() and out_path.stat().st_size > min_size):
        return False
    key_path = out_path.with_name(f"{out_path.name}.cachekey.json")
    if not key_path.exists():
        return False
    try:
        saved = json.loads(key_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return False
    if saved != key_obj:
        return False
    if expected_dur is not None and abs(probe_duration(out_path, before_probe=before_probe) - expected_dur) > tol:
        return False
    return True


def write_cache(out_path: Path, key_obj: dict) -> None:
    key_path = out_path.with_name(f"{out_path.name}.cachekey.json")
    key_path.write_text(json.dumps(key_obj, sort_keys=True), encoding="utf-8")


def captions_up_to_date(aligned_path: Path, wav_dir: Path, script_path: Path) -> bool:
    if not aligned_path.exists() or aligned_path.stat().st_size < 100:
        return False
    target_mtime = aligned_path.stat().st_mtime_ns
    if script_path.exists() and script_path.stat().st_mtime_ns > target_mtime:
        return False
    wavs = list(wav_dir.glob("*.wav"))
    if not wavs:
        return False
    return all(w.stat().st_mtime_ns <= target_mtime for w in wavs)


def esc_xml(s: str) -> str:
    return (
        s.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def render_svg_png(svg_str: str, out_png: Path, w: int = W_OUT, h: int = H_OUT) -> bool:
    """Write SVG and rasterize to PNG only when SVG content changed or PNG is missing.

    Returns True when rasterization ran, False on content-match cache hit.
    """
    svg_path = out_png.with_suffix(".svg")
    if (
        out_png.exists()
        and out_png.stat().st_size > 0
        and svg_path.exists()
        and svg_path.read_text(encoding="utf-8") == svg_str
    ):
        return False
    out_png.parent.mkdir(parents=True, exist_ok=True)
    svg_path.write_text(svg_str, encoding="utf-8")
    run(["rsvg-convert", "-w", str(w), "-h", str(h), str(svg_path), "-o", str(out_png)])
    return True


def make_plaque_overlay(
    out_png: Path,
    tag: str,
    title: str,
    subtitle: str = "",
    *,
    line_key: str | None = None,
    line_styles: dict[str, LineStyle] | None = None,
    show_pill: bool = True,
    plaque_min_w: int = 480,
    plaque_max_w: int = 1040,
    stroke_default: str = "#D5BA82",
    fill_hex: str = "#14211B",
    fill_opacity: str = "0.91",
    stroke_opacity: str = "0.62",
    border_opacity: str = "0.28",
) -> None:
    """Crisp static 1920x1080 top-left archival plaque with optional color-coded line accent and pill."""
    sub_svg = (
        f'<text x="28" y="86" font-family="Liberation Serif" font-size="18" font-style="italic" fill="#D8CFBE">{esc_xml(subtitle)}</text>'
        if subtitle
        else ""
    )
    plaque_h = 104 if subtitle else 80
    plaque_w = max(plaque_min_w, min(plaque_max_w, 100 + max(len(title) * 15, len(subtitle) * 10, len(tag) * 12)))
    accent_bar = ""
    stroke_col = stroke_default
    pill_svg = ""
    if line_key and line_styles and line_key in line_styles:
        label, bg, border, fg = line_styles[line_key]
        stroke_col = border
        accent_bar = f'<rect x="0" y="10" width="6" height="{plaque_h - 20}" rx="3" fill="{border}"/>'
        if show_pill:
            pw = int(round(len(label) * 9.5 + 34))
            px = W_OUT - 56 - pw
            pill_svg = (
                f'<g transform="translate({px}, 56)">'
                f'<rect x="0" y="0" width="{pw}" height="28" rx="14" fill="{bg}" stroke="{border}" stroke-width="1.3"/>'
                f'<circle cx="13" cy="14" r="4" fill="{border}"/>'
                f'<text x="24" y="18.5" font-family="Noto Sans" font-size="12" font-weight="700" letter-spacing="1.0" fill="{fg}">{esc_xml(label)}</text>'
                f'</g>'
            )
    svg = f"""<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="{W_OUT}" height="{H_OUT}" viewBox="0 0 {W_OUT} {H_OUT}">
  <rect x="28" y="28" width="{W_OUT - 56}" height="{H_OUT - 56}" fill="none" stroke="#DFCFA9" stroke-opacity="{border_opacity}" stroke-width="1.5"/>
  <g transform="translate(56, 52)">
    <rect x="0" y="0" width="{plaque_w}" height="{plaque_h}" rx="10" fill="{fill_hex}" fill-opacity="{fill_opacity}" stroke="{stroke_col}" stroke-opacity="{stroke_opacity}" stroke-width="1.4"/>
    {accent_bar}
    <text x="28" y="30" font-family="Noto Sans" font-size="15" font-weight="700" letter-spacing="2.4" fill="#D5BA82">{esc_xml(tag)}</text>
    <text x="28" y="62" font-family="Liberation Serif" font-size="27" font-weight="700" fill="#FAF6EE">{esc_xml(title)}</text>
    {sub_svg}
  </g>
  {pill_svg}
</svg>"""
    render_svg_png(svg, out_png, W_OUT, H_OUT)


def make_lineage_corner_overlay(
    out_png: Path,
    line_key: str,
    nodes: list,
    *,
    line_styles: dict[str, LineStyle],
    header_prefix: str = "LINEAGE PATH",
    header_tracking: str = "1.8",
    fill_hex: str = "#101B38",
    active_fill_hex: str = "#1A2E58",
) -> None:
    """Compact upper-right lineage overlay card faded in/out during wide historical beats."""
    label, _, border, fg = line_styles[line_key]
    card_w = 476
    card_x = W_OUT - 52 - card_w
    card_y = 48
    step_h = 64
    final_h = 84
    header_h = 46
    pad_bot = 16
    n_prev = len(nodes) - 1
    card_h = header_h + n_prev * step_h + final_h + pad_bot

    dot_x = card_x + 30
    first_dot_y = card_y + header_h + 24
    last_dot_y = card_y + header_h + n_prev * step_h + 42

    parts = [
        f'<rect x="{card_x}" y="{card_y}" width="{card_w}" height="{card_h}" rx="12" fill="{fill_hex}" fill-opacity="0.92" stroke="{border}" stroke-opacity="0.72" stroke-width="1.5"/>',
        f'<circle cx="{card_x + 22}" cy="{card_y + 24}" r="4.5" fill="{border}"/>',
        f'<text x="{card_x + 35}" y="{card_y + 28.5}" font-family="Noto Sans" font-size="12" font-weight="700" letter-spacing="{header_tracking}" fill="{fg}">{esc_xml(header_prefix)} · {esc_xml(label)}</text>',
        f'<line x1="{card_x + 18}" y1="{card_y + header_h}" x2="{card_x + card_w - 18}" y2="{card_y + header_h}" stroke="#DFCFA9" stroke-opacity="0.24" stroke-width="1"/>',
        f'<line x1="{dot_x}" y1="{first_dot_y}" x2="{dot_x}" y2="{last_dot_y}" stroke="{border}" stroke-opacity="0.55" stroke-width="2"/>',
    ]

    for idx, (role, name, sub) in enumerate(nodes):
        if idx < n_prev:
            ny = card_y + header_h + idx * step_h
            dy = ny + 24
            parts.append(
                f'<circle cx="{dot_x}" cy="{dy}" r="5.5" fill="{fill_hex}" stroke="{border}" stroke-width="2.2"/>'
                f'<text x="{dot_x + 18}" y="{ny + 18}" font-family="Noto Sans" font-size="10.5" font-weight="700" letter-spacing="1.4" fill="#D5BA82">{esc_xml(role)}</text>'
                f'<text x="{dot_x + 18}" y="{ny + 39}" font-family="Liberation Serif" font-size="19.5" font-weight="700" fill="#FAF6EE">{esc_xml(name)}</text>'
                f'<text x="{dot_x + 18}" y="{ny + 56}" font-family="Noto Sans" font-size="12.5" fill="#CFC8B9">{esc_xml(sub)}</text>'
            )
        else:
            fy = card_y + header_h + n_prev * step_h + 6
            fh = final_h - 6
            dy = fy + fh / 2.0
            parts.append(
                f'<rect x="{card_x + 14}" y="{fy}" width="{card_w - 28}" height="{fh}" rx="9" fill="{active_fill_hex}" fill-opacity="0.96" stroke="#E5C67E" stroke-width="1.8"/>'
                f'<circle cx="{dot_x}" cy="{dy:.1f}" r="6.5" fill="#E5C67E" stroke="{fill_hex}" stroke-width="2"/>'
                f'<text x="{dot_x + 18}" y="{fy + 22}" font-family="Noto Sans" font-size="10.5" font-weight="700" letter-spacing="1.5" fill="#E5C67E">{esc_xml(role)} · NOW ON SCREEN</text>'
                f'<text x="{dot_x + 18}" y="{fy + 46}" font-family="Liberation Serif" font-size="20.5" font-weight="700" fill="#FAF6EE">{esc_xml(name)}</text>'
                f'<text x="{dot_x + 18}" y="{fy + 66}" font-family="Noto Sans" font-size="12.8" fill="#E4DFD4">{esc_xml(sub)}</text>'
            )

    svg = f"""<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="{W_OUT}" height="{H_OUT}" viewBox="0 0 {W_OUT} {H_OUT}">
  {''.join(parts)}
</svg>"""
    render_svg_png(svg, out_png, W_OUT, H_OUT)


def make_border_only_overlay(out_png: Path) -> None:
    """Subtle archival border frame with no plaque."""
    svg = f"""<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="{W_OUT}" height="{H_OUT}" viewBox="0 0 {W_OUT} {H_OUT}">
  <rect x="28" y="28" width="{W_OUT - 56}" height="{H_OUT - 56}" fill="none" stroke="#DFCFA9" stroke-opacity="0.34" stroke-width="1.6"/>
</svg>"""
    render_svg_png(svg, out_png, W_OUT, H_OUT)


def prepare_photo_png(
    src_img: Path,
    dst_png: Path,
    tag: str = "",
    title: str = "",
    subtitle: str = "",
    *,
    line_key: str | None = None,
    line_styles: dict[str, LineStyle] | None = None,
    show_pill: bool = True,
    plaque_min_w: int = 480,
    plaque_max_w: int = 1040,
    stroke_default: str = "#D5BA82",
    fill_hex: str = "#14211B",
    fill_opacity: str = "0.91",
    lineage_nodes: list | None = None,
    manage_lineage: bool = False,
    lineage_header_prefix: str = "LINEAGE PATH",
    lineage_header_tracking: str = "1.8",
    lineage_fill_hex: str = "#101B38",
    lineage_active_fill_hex: str = "#1A2E58",
) -> None:
    """Convert archival photo to lossless PNG + matching archival plaque and optional lineage overlay."""
    if not dst_png.exists() or dst_png.stat().st_mtime_ns < src_img.stat().st_mtime_ns:
        run(["ffmpeg", "-y", "-i", str(src_img), str(dst_png), "-loglevel", "error"], f"Convert {src_img.name}")
    ov_png = dst_png.with_name(f"{dst_png.stem}_overlay.png")
    if title:
        make_plaque_overlay(
            ov_png,
            tag,
            title,
            subtitle,
            line_key=line_key,
            line_styles=line_styles,
            show_pill=show_pill and not bool(lineage_nodes),
            plaque_min_w=plaque_min_w,
            plaque_max_w=plaque_max_w,
            stroke_default=stroke_default,
            fill_hex=fill_hex,
            fill_opacity=fill_opacity,
        )
    else:
        make_border_only_overlay(ov_png)
    if manage_lineage or lineage_nodes:
        corner_png = dst_png.with_name(f"{dst_png.stem}_lineage.png")
        if lineage_nodes and line_key and line_styles:
            make_lineage_corner_overlay(
                corner_png,
                line_key,
                lineage_nodes,
                line_styles=line_styles,
                header_prefix=lineage_header_prefix,
                header_tracking=lineage_header_tracking,
                fill_hex=lineage_fill_hex,
                active_fill_hex=lineage_active_fill_hex,
            )
        elif corner_png.exists():
            corner_png.unlink()


def render_static_card_clip(
    src_png: Path,
    out_mp4: Path,
    dur: float,
    preset: str = "fast",
    threads: int | None = None,
    use_overlay: bool = True,
) -> None:
    overlay_path = src_png.with_name(f"{src_png.stem}_overlay.png") if use_overlay else None
    thread_args = ["-threads", str(threads)] if threads is not None else []
    if overlay_path is not None and overlay_path.exists():
        run([
            "ffmpeg", "-y",
            "-loop", "1", "-i", str(src_png),
            "-loop", "1", "-i", str(overlay_path),
            "-t", f"{dur:.3f}",
            "-filter_complex",
            f"[0:v]scale={W_OUT}:{H_OUT}:flags=lanczos[bg];"
            f"[1:v]scale={W_OUT}:{H_OUT}:flags=lanczos[ov];"
            f"[bg][ov]overlay=0:0,fps={FPS},format=yuv420p[v]",
            "-map", "[v]",
            "-c:v", "libx264", "-preset", preset, "-crf", "17", *thread_args,
            "-pix_fmt", "yuv420p", "-an",
            str(out_mp4),
        ], f"Static doc {out_mp4.name} ({dur:.2f}s)")
    else:
        run([
            "ffmpeg", "-y", "-loop", "1", "-i", str(src_png),
            "-t", f"{dur:.3f}",
            "-vf", f"scale={W_OUT}:{H_OUT}:flags=lanczos,fps={FPS},format=yuv420p",
            "-c:v", "libx264", "-preset", preset, "-crf", "17", *thread_args,
            "-pix_fmt", "yuv420p", "-an",
            str(out_mp4),
        ], f"Static card {out_mp4.name} ({dur:.2f}s)")


def open_rawvideo_ffmpeg(
    out_mp4: Path,
    *,
    preset: str = "fast",
    crf: int = 18,
    threads: int | None = None,
) -> subprocess.Popen:
    thread_args = ["-threads", str(threads)] if threads is not None else []
    return subprocess.Popen(
        [
            "ffmpeg", "-y",
            "-f", "rawvideo", "-pix_fmt", "bgra",
            "-s", f"{W_OUT}x{H_OUT}", "-r", str(FPS),
            "-i", "-",
            "-c:v", "libx264", "-preset", preset, "-crf", str(crf), *thread_args,
            "-pix_fmt", "yuv420p", "-an",
            str(out_mp4),
        ],
        stdin=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )


def render_cairo_motion_clip(
    src_png: Path,
    out_mp4: Path,
    dur: float,
    mode: str = "zoom_in",
    focus_y: float = 0.45,
    lineage_png: Path | None = None,
    auto_lineage_corner: bool = False,
    lineage_fade_mode: str = "cosine",
    lineage_start: float = 0.55,
    lineage_hold: float = 6.0,
    lineage_fade: float = 0.55,
    lineage_fade_out: float | None = None,
    lineage_tail_margin: float = 0.85,
    preset: str = "fast",
    threads: int | None = None,
) -> None:
    """Subpixel-interpolated Ken Burns motion via pycairo FILTER_BILINEAR piped to ffmpeg."""
    eff_lineage = lineage_png
    if eff_lineage is None and auto_lineage_corner:
        candidate = src_png.with_name(f"{src_png.stem}_lineage.png")
        if candidate.exists():
            eff_lineage = candidate

    suffix = " [+Option A]" if lineage_png else ""
    print(f"-> Cairo {mode} {out_mp4.name} ({dur:.2f}s){suffix}", flush=True)
    img_surf = cairo.ImageSurface.create_from_png(str(src_png))
    iw, ih = img_surf.get_width(), img_surf.get_height()
    overlay_path = src_png.with_name(f"{src_png.stem}_overlay.png")
    ov_surf = cairo.ImageSurface.create_from_png(str(overlay_path)) if overlay_path.exists() else None
    lin_surf = cairo.ImageSurface.create_from_png(str(eff_lineage)) if eff_lineage and eff_lineage.exists() else None

    out_surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, W_OUT, H_OUT)
    ctx = cairo.Context(out_surf)

    base_scale = max(W_OUT / iw, H_OUT / ih)
    total_frames = max(2, int(round(dur * FPS)))

    fade_out_d = lineage_fade if lineage_fade_out is None else lineage_fade_out
    if lineage_fade_mode == "linear":
        lin_in = lineage_start
        lin_hold = min(lineage_hold, max(3.6, dur - lin_in - lineage_fade - fade_out_d - lineage_tail_margin))
        lin_out_start = lin_in + lineage_fade + lin_hold
        lin_end = lin_out_start + fade_out_d
    else:
        lin_in = min(lineage_start, max(0.2, dur - 2.0))
        lin_end = min(dur - lineage_tail_margin, lin_in + lineage_fade + lineage_hold + fade_out_d)
        lin_out_start = max(lin_in + lineage_fade, lin_end - fade_out_d)

    proc = open_rawvideo_ffmpeg(out_mp4, preset=preset, crf=18, threads=threads)

    pat = cairo.SurfacePattern(img_surf)
    pat.set_filter(cairo.FILTER_BILINEAR)
    pat.set_extend(cairo.EXTEND_PAD)

    for f in range(total_frames):
        t = f / (total_frames - 1)
        sec = f / float(FPS)
        e = 0.5 - 0.5 * math.cos(math.pi * t)

        if mode == "zoom_in":
            z, fx, fy = 1.0 + 0.065 * e, 0.5, focus_y
        elif mode == "zoom_out":
            z, fx, fy = 1.065 - 0.065 * e, 0.5, focus_y
        elif mode == "pan_right":
            z, fx, fy = 1.07, 0.46 + 0.08 * e, focus_y
        elif mode == "pan_down":
            z, fx, fy = 1.07, 0.5, max(0.32, focus_y - 0.05) + 0.10 * e
        else:
            z, fx, fy = 1.0 + 0.05 * e, 0.5, focus_y

        s = base_scale * z
        tx = min(0.0, max(W_OUT - iw * s, W_OUT / 2.0 - (iw * fx) * s))
        ty = min(0.0, max(H_OUT - ih * s, H_OUT / 2.0 - (ih * fy) * s))

        ctx.save()
        ctx.translate(tx, ty)
        ctx.scale(s, s)
        ctx.set_source(pat)
        ctx.paint()
        ctx.restore()

        if ov_surf is not None:
            ctx.set_source_surface(ov_surf, 0, 0)
            ctx.paint()

        if lin_surf is not None:
            alpha = 0.0
            if lineage_fade_mode == "linear":
                if lin_in <= sec < lin_in + lineage_fade:
                    alpha = (sec - lin_in) / lineage_fade
                elif lin_in + lineage_fade <= sec <= lin_out_start:
                    alpha = 1.0
                elif lin_out_start < sec < lin_end:
                    alpha = 1.0 - (sec - lin_out_start) / fade_out_d
            elif lin_end > lin_in + 0.8 and lin_in <= sec <= lin_end:
                if sec < lin_in + lineage_fade:
                    u = (sec - lin_in) / lineage_fade
                    alpha = 0.5 - 0.5 * math.cos(math.pi * u)
                elif sec > lin_out_start:
                    u = (lin_end - sec) / fade_out_d
                    alpha = 0.5 - 0.5 * math.cos(math.pi * u)
                else:
                    alpha = 1.0
            if alpha > 0.005:
                ctx.set_source_surface(lin_surf, 0, 0)
                ctx.paint_with_alpha(alpha)

        proc.stdin.write(out_surf.get_data())

    proc.stdin.close()
    _, err = proc.communicate()
    if proc.returncode != 0:
        raise RuntimeError(f"Cairo ffmpeg failed for {out_mp4.name}: {err.decode()[-1500:]}")


def render_trimmed_map_clip(
    src_mp4: Path,
    out_mp4: Path,
    dur: float,
    min_ratio: float = 0.80,
    max_stretch: float = 1.30,
    pad_extra: float = 0.15,
    speed_fit: bool = True,
    preset: str = "fast",
    threads: int | None = None,
    before_probe: Callable[[], None] | None = None,
) -> None:
    cur = probe_duration(src_mp4, before_probe=before_probe)
    if cur >= dur:
        if speed_fit:
            ratio = max(min_ratio, dur / cur)
            vf = f"setpts={ratio:.4f}*PTS,fps={FPS},format=yuv420p"
        else:
            vf = f"fps={FPS},format=yuv420p"
    else:
        stretch = min(max_stretch, dur / cur)
        stretched = cur * stretch
        pad = max(0.0, dur - stretched + pad_extra)
        vf = f"setpts={stretch:.4f}*PTS,tpad=stop_mode=clone:stop_duration={pad:.3f},fps={FPS},format=yuv420p"
    thread_args = ["-threads", str(threads)] if threads is not None else []
    run([
        "ffmpeg", "-y", "-i", str(src_mp4),
        "-t", f"{dur:.3f}", "-vf", vf,
        "-c:v", "libx264", "-preset", preset, "-crf", "18", *thread_args,
        "-pix_fmt", "yuv420p", "-an",
        str(out_mp4),
    ], f"Map clip {out_mp4.name} ({dur:.2f}s)")


def join_video_xfade_impl(
    clip_paths: list[Path],
    out_mp4: Path,
    fade: float = 0.7,
    min_mtime_ns: int | None = None,
    check_expected_dur: bool = False,
    preset: str = "fast",
    threads: int | None = None,
    before_probe: Callable[[], None] | None = None,
) -> float:
    actual_durs = [probe_duration(p, before_probe=before_probe) for p in clip_paths]
    expected_dur = sum(actual_durs) - fade * max(0, len(clip_paths) - 1)
    newest_in = max(p.stat().st_mtime_ns for p in clip_paths)
    threshold_mtime = max(newest_in, min_mtime_ns) if min_mtime_ns is not None else newest_in
    if (
        out_mp4.exists()
        and out_mp4.stat().st_mtime_ns >= threshold_mtime
        and out_mp4.stat().st_size > 100_000
    ):
        cached_dur = probe_duration(out_mp4, before_probe=before_probe)
        if not check_expected_dur or abs(cached_dur - expected_dur) < 0.15:
            return cached_dur
    if len(clip_paths) == 1:
        run(["cp", str(clip_paths[0]), str(out_mp4)])
        return actual_durs[0]
    cmd = ["ffmpeg", "-y"]
    for p in clip_paths:
        cmd += ["-i", str(p)]
    filters = []
    prev_label = "[0:v]"
    offset = actual_durs[0] - fade
    for i in range(1, len(clip_paths)):
        out_label = f"[v{i}]" if i < len(clip_paths) - 1 else "[vout]"
        filters.append(
            f"{prev_label}[{i}:v]xfade=transition=fade:duration={fade:.3f}:offset={offset:.3f}{out_label}"
        )
        prev_label = out_label
        offset += actual_durs[i] - fade
    thread_args = ["-threads", str(threads)] if threads is not None else []
    cmd += [
        "-filter_complex", ";".join(filters),
        "-map", "[vout]",
        "-c:v", "libx264", "-preset", preset, "-crf", "18", *thread_args,
        "-pix_fmt", "yuv420p", "-an",
        str(out_mp4),
    ]
    run(cmd, f"Join {out_mp4.name} ({expected_dur:.2f}s)")
    return probe_duration(out_mp4, before_probe=before_probe)


def beats_from_cuts(total_dur: float, cut_times: list[float], fade: float = 0.7) -> list[float]:
    if not cut_times:
        return [round(total_dur, 2)]
    cuts = [float(t) for t in cut_times]
    durs = [cuts[0] + fade / 2.0]
    for i in range(1, len(cuts)):
        durs.append((cuts[i] - cuts[i - 1]) + fade)
    durs.append((total_dur - cuts[-1]) + fade / 2.0)
    return [round(x, 2) for x in durs]


def wrap_two_lines(text: str, max_line: int = 54) -> str:
    if len(text) <= max_line:
        return text
    words = text.split()
    best_split, best_diff = len(words) // 2, 9999
    for i in range(1, len(words)):
        diff = abs(len(" ".join(words[:i])) - len(" ".join(words[i:])))
        if diff < best_diff:
            best_diff = diff
            best_split = i
    return " ".join(words[:best_split]) + "\\N" + " ".join(words[best_split:])


def fmt_ass_time(sec: float) -> str:
    sec = max(0.0, sec)
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = int(sec % 60)
    cs = min(99, int(round((sec - math.floor(sec)) * 100)))
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def ensure_chapter_wav(
    ch_key: str,
    info: dict,
    narr_dir: Path,
    narr_wav_dir: Path,
    para_pause: float = 0.85,
    *,
    use_cache_key: bool = False,
) -> Path:
    """Assemble and loudness-normalize a chapter narration WAV from repo MP3 parts."""
    out_wav = narr_wav_dir / f"{ch_key}.wav"
    parts = info.get("parts") or [f"{ch_key}_p0.mp3"]
    key_obj = None
    if use_cache_key:
        key_obj = {
            "fn": "ensure_chapter_wav",
            "parts": [file_sig(narr_dir / mp3_name) for mp3_name in parts],
            "pause": para_pause,
        }
        if cache_hit(out_wav, key_obj, min_size=100_000):
            return out_wav
    elif (
        out_wav.exists()
        and out_wav.stat().st_size > 100_000
        and all(out_wav.stat().st_mtime_ns >= (narr_dir / name).stat().st_mtime_ns for name in parts)
    ):
        return out_wav

    para_wavs: list[Path] = []
    for idx, mp3_name in enumerate(parts):
        p_mp3 = narr_dir / mp3_name
        p_wav = narr_wav_dir / f"{Path(mp3_name).stem}.wav"
        run(["ffmpeg", "-y", "-i", str(p_mp3), "-ar", "44100", "-ac", "2", str(p_wav)], f"Decode {mp3_name}")
        para_wavs.append(p_wav)
        if idx < len(parts) - 1:
            sil_wav = narr_wav_dir / f"_sil_{ch_key}_{idx}.wav"
            run([
                "ffmpeg", "-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
                "-t", f"{para_pause:.3f}", str(sil_wav),
            ])
            para_wavs.append(sil_wav)
    concat_list = narr_wav_dir / f"_{ch_key}_list.txt"
    concat_list.write_text("\n".join(f"file '{w}'" for w in para_wavs), encoding="utf-8")
    raw_ch = narr_wav_dir / f"{ch_key}_raw.wav"
    run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(concat_list), "-c", "copy", str(raw_ch)])
    run([
        "ffmpeg", "-y", "-i", str(raw_ch),
        "-af", "highpass=f=60,loudnorm=I=-16:TP=-1.5:LRA=11",
        "-ar", "44100", "-ac", "2", str(out_wav),
    ], f"Normalize narration {ch_key}.wav")
    raw_ch.unlink(missing_ok=True)
    if key_obj is not None:
        write_cache(out_wav, key_obj)
    return out_wav


def build_voice_bus(
    chapters: list,
    starts: dict[str, float],
    narr_wav_dir: Path,
    total_video_dur: float,
    voice_bus: Path,
    desc: str,
    *,
    wav_resolver: Callable[[str], Path] | None = None,
) -> None:
    """Mix delayed chapter narration WAVs (and optional video_audio clips) into one stereo WAV bus."""
    voice_inputs: list[Path] = []
    voice_delays: list[int] = []
    for entry in chapters:
        if len(entry) == 5:
            cid, pv, _, kind, narr_info = entry
        else:
            cid, pv, kind, narr_info = entry
        if kind == "video_audio":
            voice_inputs.append(Path(pv))
            voice_delays.append(int(round(starts[cid] * 1000)))
        elif kind == "narr" and narr_info:
            seg_key, pad_in = narr_info
            wav = wav_resolver(seg_key) if wav_resolver is not None else (narr_wav_dir / f"{seg_key}.wav")
            voice_inputs.append(wav)
            voice_delays.append(int(round((starts[cid] + pad_in) * 1000)))

    cmd_v = ["ffmpeg", "-y"]
    for w in voice_inputs:
        cmd_v += ["-i", str(w)]
    v_fc = []
    v_labels = []
    for idx, d_ms in enumerate(voice_delays):
        v_fc.append(f"[{idx}:a]aresample=44100,aformat=channel_layouts=stereo,adelay={d_ms}|{d_ms}[va{idx}]")
        v_labels.append(f"[va{idx}]")
    v_fc.append(
        f"{''.join(v_labels)}amix=inputs={len(voice_inputs)}:duration=longest:normalize=0,"
        f"apad=whole_dur={total_video_dur:.3f},atrim=0:{total_video_dur:.3f}[vbus]"
    )
    cmd_v += ["-filter_complex", ";".join(v_fc), "-map", "[vbus]", "-ar", "44100", "-ac", "2", str(voice_bus)]
    run(cmd_v, desc)


def mix_voice_and_score(
    voice_bus: Path,
    score_wav: Path,
    total_video_dur: float,
    master_audio: Path,
    music_vol_expr: str,
    sc_params: str,
    desc: str,
    *,
    music_delay_ms: int = 0,
    fade_in_start: float = 0.0,
    fade_in_dur: float = 1.8,
    fade_out_offset: float = 4.5,
    fade_out_dur: float = 4.3,
) -> None:
    vol_filter = music_vol_expr if music_vol_expr.startswith("volume=") else f"volume={music_vol_expr}"
    delay_prefix = f"adelay={music_delay_ms}|{music_delay_ms}," if music_delay_ms > 0 else ""
    fade_in_st = f"{fade_in_start:.2f}" if fade_in_start > 0 else "0"
    score_fc = (
        f"[1:a]{delay_prefix}atrim=0:{total_video_dur:.3f},asetpts=PTS-STARTPTS,"
        f"afade=t=in:st={fade_in_st}:d={fade_in_dur:.1f},"
        f"afade=t=out:st={total_video_dur - fade_out_offset:.3f}:d={fade_out_dur:.1f},"
        f"{vol_filter}[music_base];"
        f"[0:a]asplit=2[v_main][v_sc];"
        f"[music_base][v_sc]sidechaincompress={sc_params}[music_ducked];"
        f"[v_main][music_ducked]amix=inputs=2:duration=first:normalize=0,"
        f"alimiter=limit=0.92[aout]"
    )
    run([
        "ffmpeg", "-y",
        "-i", str(voice_bus),
        "-i", str(score_wav),
        "-filter_complex", score_fc,
        "-map", "[aout]",
        "-c:a", "aac", "-ar", "44100", "-ac", "2", "-b:a", "192k",
        str(master_audio),
    ], desc)


def _rounded_rect_ass(w: float, h: float, r: float = 10.0) -> str:
    r = min(r, w / 2.0, h / 2.0)
    k = r * 0.55228475
    return (
        f"m {r:.1f} 0 "
        f"l {w - r:.1f} 0 "
        f"b {w - r + k:.1f} 0 {w:.1f} {r - k:.1f} {w:.1f} {r:.1f} "
        f"l {w:.1f} {h - r:.1f} "
        f"b {w:.1f} {h - r + k:.1f} {w - r + k:.1f} {h:.1f} {w - r:.1f} {h:.1f} "
        f"l {r:.1f} {h:.1f} "
        f"b {r - k:.1f} {h:.1f} 0 {h - r + k:.1f} 0 {h - r:.1f} "
        f"l 0 {r:.1f} "
        f"b 0 {r - k:.1f} {r - k:.1f} 0 {r:.1f} 0"
    )


def write_ass_subtitles(
    chapters: list,
    starts: dict[str, float],
    aligned: dict,
    ass_path: Path,
    box_color_bgr: str = "1B2114",
    *,
    extra_events: list[tuple[float, float, str, str]] | None = None,
    include_quote_style: bool = False,
) -> None:
    sub_events: list[tuple[float, float, str, str]] = list(extra_events) if extra_events else []
    for entry in chapters:
        if len(entry) == 5:
            cid, _, _, kind, narr_info = entry
        else:
            cid, _, kind, narr_info = entry
        if kind == "narr" and narr_info:
            seg_key, pad_in = narr_info
            offset = starts[cid] + pad_in
            for ch in aligned[seg_key]["chunks"]:
                sub_events.append((offset + ch["start"], offset + ch["end"], ch["text"], "Narrator"))
    sub_events.sort(key=lambda e: e[0])

    measure_surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, 10, 10)
    measure_ctx = cairo.Context(measure_surf)

    def measure_ass_lines(
        lines: list[str],
        font_family: str,
        font_size: int,
        *,
        italic: bool = False,
        spacing: float = 0.4,
    ) -> tuple[float, float]:
        slant = cairo.FONT_SLANT_ITALIC if italic else cairo.FONT_SLANT_NORMAL
        measure_ctx.select_font_face(font_family, slant, cairo.FONT_WEIGHT_NORMAL)
        measure_ctx.set_font_size(100.0)
        ascent, descent, _, _, _ = measure_ctx.font_extents()
        em_for_ass = font_size * (100.0 / (ascent + descent))
        measure_ctx.set_font_size(em_for_ass)
        a2, d2, _, _, _ = measure_ctx.font_extents()
        max_w = 0.0
        for ln in lines:
            ext = measure_ctx.text_extents(ln)
            w = ext.x_advance + max(0, len(ln) - 1) * spacing
            if w > max_w:
                max_w = w
        return max_w, a2 + d2

    quote_style_line = (
        "Style: Quote,Liberation Serif,38,&H00C6E4F2,&H000000FF,&H00000000,&H00000000,0,-1,0,0,100,100,0.4,0,1,0,0,2,160,160,42,1\n"
        if include_quote_style
        else ""
    )
    ass_header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Narrator,Noto Sans,36,&H00EEF6FA,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0.4,0,1,0,0,2,160,160,42,1
{quote_style_line}Style: SubBox,Noto Sans,36,&H4A{box_color_bgr}&,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    ass_lines = [ass_header]
    prev_end = 0.0
    for st, en, txt, style in sub_events:
        st = max(st, prev_end)
        if en <= st + 0.05:
            continue
        prev_end = en
        wrapped = wrap_two_lines(txt, max_line=54)
        lines = wrapped.split("\\N")
        if style == "Narrator":
            w, lh = measure_ass_lines(lines, "Noto Sans", 36, italic=False, spacing=0.4)
            pad_x, alpha_hex = 26.0, "4A"
        else:
            w, lh = measure_ass_lines(lines, "Liberation Serif", 38, italic=True, spacing=0.4)
            pad_x, alpha_hex = 30.0, "00"
        text_h = len(lines) * lh
        pad_y_top, pad_y_bot = 12.0, 12.0
        box_w = min(1760.0, w + 2.0 * pad_x)
        box_h = text_h + pad_y_top + pad_y_bot
        bx = (1920.0 - box_w) / 2.0
        by = 1080.0 - 42.0 - text_h - pad_y_top + 1.0
        box_path = _rounded_rect_ass(box_w, box_h, r=10.0)
        st_s, en_s = fmt_ass_time(st), fmt_ass_time(en)
        ass_lines.append(
            f"Dialogue: 0,{st_s},{en_s},SubBox,,0,0,0,,"
            f"{{\\an7\\pos({bx:.1f},{by:.1f})\\1c&H{box_color_bgr}&\\1a&H{alpha_hex}&\\p1}}{box_path}{{\\p0}}"
        )
        ass_lines.append(f"Dialogue: 1,{st_s},{en_s},{style},,0,0,0,,{wrapped}")
    ass_path.write_text("\n".join(ass_lines) + "\n", encoding="utf-8")


def burn_subtitles_final(
    master_vid: Path,
    master_audio: Path,
    ass_path: Path,
    out_video: Path,
    *,
    force_fps: bool = False,
) -> None:
    ass_esc = str(ass_path).replace("\\", "\\\\").replace(":", "\\:")
    vf = f"fps={FPS},ass={ass_esc}" if force_fps else f"ass={ass_esc}"
    run([
        "ffmpeg", "-y",
        "-i", str(master_vid),
        "-i", str(master_audio),
        "-vf", vf,
        "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "libx264", "-preset", "fast", "-crf", "18",
        "-c:a", "copy",
        "-movflags", "+faststart",
        "-pix_fmt", "yuv420p",
        str(out_video),
    ], f"Final render -> {out_video.name}")
    print("SUCCESS:", out_video, flush=True)
