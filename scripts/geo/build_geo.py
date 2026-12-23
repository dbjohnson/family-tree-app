#!/usr/bin/env python3
"""
Build Tier A (high-res documentary GeoJSON in scripts/geo/) and
Tier B (topology-consistent simplified web/PDF TypeScript modules in src/lib/)
from public-domain Natural Earth 1:10m GeoJSON datasets.
"""

from __future__ import annotations

import gzip
import json
import math
import os
from pathlib import Path
from typing import Any

NE_10M_DIR_ENV = os.environ.get("NE_10M_DIR")
NE_DIR = Path(NE_10M_DIR_ENV) if NE_10M_DIR_ENV else None
REPO_ROOT = Path(__file__).resolve().parents[2]
GEO_OUT_DIR = REPO_ROOT / "scripts" / "geo"
LIB_OUT_DIR = REPO_ROOT / "src" / "lib"

LOWER48_US = {
    "AL", "AR", "AZ", "CA", "CO", "CT", "DC", "DE", "FL", "GA",
    "IA", "ID", "IL", "IN", "KS", "KY", "LA", "MA", "MD", "ME",
    "MI", "MN", "MO", "MS", "MT", "NC", "ND", "NE", "NH", "NJ",
    "NM", "NV", "NY", "OH", "OK", "OR", "PA", "RI", "SC", "SD",
    "TN", "TX", "UT", "VA", "VT", "WA", "WI", "WV", "WY",
}
CA_PROVS = {"ON", "QC", "NB", "NS", "PE", "NL", "MB", "SK", "AB", "BC"}

# Tier B US/Canada set: all East/Central/Plains US states + DC + major Eastern/Central CA provinces
# (or full Lower-48 + 10 CA provinces; tested below for size budget 160-260 KB)
TIER_B_US = LOWER48_US
TIER_B_CA = CA_PROVS

# Preserved & tuned label coordinates for US states and Canadian provinces
# (CT, DC, MA, PE, RI stay null in Tier B so MigrationView stays uncluttered)
NA_LABELS_TIER_B: dict[str, list[float] | None] = {
    "AL": [-86.8, 32.8],
    "AR": [-92.1, 34.9],
    "AZ": [-111.7, 34.3],
    "CA": [-119.5, 37.2],
    "CO": [-105.5, 39.0],
    "CT": None,
    "DC": None,
    "DE": [-75.5, 39.0],
    "FL": [-81.6, 28.4],
    "GA": [-83.4, 32.7],
    "IA": [-93.0, 41.9],
    "ID": [-114.5, 44.3],
    "IL": [-89.4, 39.7],
    "IN": [-86.2, 39.9],
    "KS": [-98.4, 38.5],
    "KY": [-84.8, 37.7],
    "LA": [-92.0, 31.3],
    "MA": None,
    "MB": [-97.5, 50.5],
    "MD": [-76.7, 39.35],
    "ME": [-69.2, 45.3],
    "MI": [-84.7, 43.3],
    "MN": [-94.3, 46.2],
    "MO": [-92.3, 38.4],
    "MS": [-89.7, 32.8],
    "MT": [-109.6, 47.0],
    "NB": [-66.4, 46.5],
    "NC": [-78.9, 35.4],
    "ND": [-100.4, 47.4],
    "NE": [-99.8, 41.5],
    "NH": [-71.55, 43.65],
    "NJ": [-74.5, 40.2],
    "NL": [-56.0, 48.6],
    "NM": [-106.0, 34.5],
    "NS": [-63.6, 45.1],
    "NV": [-116.8, 39.3],
    "NY": [-75.8, 42.8],
    "OH": [-82.7, 40.3],
    "OK": [-97.5, 35.5],
    "ON": [-79.2, 46.2],
    "OR": [-120.5, 43.9],
    "PA": [-77.8, 40.9],
    "PE": None,
    "QC": [-72.3, 46.9],
    "RI": None,
    "SC": [-80.8, 33.7],
    "SD": [-100.2, 44.4],
    "TN": [-86.7, 35.5],
    "TX": [-99.3, 31.5],
    "UT": [-111.7, 39.3],
    "VA": [-78.4, 37.6],
    "VT": [-72.65, 44.05],
    "WA": [-120.5, 47.4],
    "WI": [-89.5, 43.6],
    "WV": [-80.7, 38.7],
    "WY": [-107.5, 43.0],
    "SK": [-106.0, 52.5],
    "AB": [-114.5, 53.5],
    "BC": [-123.5, 53.5],
}

# For Tier A documentary maps, also provide labels for CT, MA, RI, PE, DC
NA_LABELS_TIER_A_EXTRAS: dict[str, list[float]] = {
    "CT": [-72.7, 41.6],
    "DC": [-77.03, 38.9],
    "MA": [-71.8, 42.3],
    "PE": [-63.2, 46.3],
    "RI": [-71.55, 41.68],
}

# Normalized ASCII names for consistency (Natural Earth uses "Québec")
NA_NAME_OVERRIDES: dict[str, str] = {
    "QC": "Quebec",
}

EUROPE_TIER_A_IDS = [
    "GB", "IE", "FR", "IT", "CH", "DE", "BE", "NL", "LU", "ES", "PT", "AD",
    "LI", "AT", "SI", "HR", "BA", "ME", "AL", "RS", "XK", "MK", "GR",
    "HU", "SK", "CZ", "PL", "RO", "BG", "DK", "NO", "SE", "MT", "IM", "JE", "GG",
]

EUROPE_TIER_B_IDS = [
    "GB", "IE", "FR", "IT", "CH", "DE", "BE", "NL", "LU", "ES", "PT", "AD",
    "AT", "SI", "HR", "BA", "ME", "AL", "RS", "XK", "MK", "GR",
    "HU", "SK", "CZ", "PL", "RO", "BG", "DK", "NO", "SE", "MT",
]

EUROPE_FOCAL_DEFAULT = {"GB", "IE", "FR"}

# Display labels for European countries (preserving exact existing labels/names)
EUROPE_LABELS: dict[str, tuple[str, list[float]]] = {
    "GB": ("BRITAIN", [-1.6, 52.6]),
    "IE": ("IRELAND", [-8.0, 53.3]),
    "FR": ("FRANCE", [2.4, 46.6]),
    "IT": ("ITALY", [12.6, 43.0]),
    "ES": ("SPAIN", [-4.0, 40.4]),
    "PT": ("PORTUGAL", [-8.0, 39.6]),
    "CH": ("SWITZERLAND", [8.2, 46.8]),
    "DE": ("GERMANY", [10.4, 51.2]),
    "BE": ("BELGIUM", [4.5, 50.6]),
    "NL": ("NETHERLANDS", [5.3, 52.2]),
    "AT": ("AUSTRIA", [14.1, 47.6]),
    "SI": ("SLOVENIA", [14.8, 46.1]),
    "HR": ("CROATIA", [16.4, 45.2]),
    "BA": ("BOSNIA", [17.8, 44.1]),
    "ME": ("MONTENEGRO", [19.3, 42.7]),
    "AL": ("ALBANIA", [20.0, 41.1]),
    "CZ": ("CZECHIA", [15.5, 49.8]),
    "PL": ("POLAND", [19.1, 52.1]),
    "HU": ("HUNGARY", [19.5, 47.2]),
    "SK": ("SLOVAKIA", [19.5, 48.7]),
    "DK": ("DENMARK", [9.5, 56.0]),
    "NO": ("NORWAY", [8.5, 61.0]),
    "SE": ("SWEDEN", [15.5, 62.0]),
    "GR": ("GREECE", [22.0, 39.2]),
    "RS": ("SERBIA", [20.9, 44.0]),
}

# In Tier B europeGeo.ts, keep labels only on countries that won't unexpectedly appear
# in legacy inset maps with focalCountries=null (lonMax <= 9.2), plus all Adriatic/Central ones
EUROPE_TIER_B_LABELED = {
    "GB", "IE", "FR", "IT", "ES", "AT", "SI", "HR", "BA", "ME", "AL",
}


def ring_area_signed(ring: list[tuple[float, float]]) -> float:
    s = 0.0
    for i in range(len(ring) - 1):
        x1, y1 = ring[i]
        x2, y2 = ring[i + 1]
        s += x1 * y2 - x2 * y1
    return 0.5 * s


def ring_bbox(ring: list[Any]) -> tuple[float, float, float, float]:
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    return min(xs), min(ys), max(xs), max(ys)


def round_pt(pt: Any, decimals: int) -> list[float]:
    return [round(float(pt[0]), decimals), round(float(pt[1]), decimals)]


def dedup_ring(ring: list[list[float]]) -> list[list[float]]:
    out: list[list[float]] = []
    for p in ring:
        if not out or out[-1][0] != p[0] or out[-1][1] != p[1]:
            out.append(p)
    if len(out) >= 2 and (out[0][0] != out[-1][0] or out[0][1] != out[-1][1]):
        out.append(out[0])
    return out


def round_coords_recursive(coords: Any, decimals: int) -> Any:
    if not coords:
        return coords
    if isinstance(coords[0], (int, float)):
        return [round(float(coords[0]), decimals), round(float(coords[1]), decimals)]
    return [round_coords_recursive(c, decimals) for c in coords]


def clean_polygon_coords(polys: list[list[list[Any]]], decimals: int, keep_holes: bool = True) -> list[list[list[list[float]]]]:
    out_polys = []
    for poly in polys:
        rings = poly if keep_holes else [poly[0]]
        cleaned_rings = []
        for idx, ring in enumerate(rings):
            r = dedup_ring([round_pt(p, decimals) for p in ring])
            if len(r) >= 4:
                cleaned_rings.append(r)
            elif idx == 0:
                cleaned_rings = []
                break
        if cleaned_rings:
            out_polys.append(cleaned_rings)
    return out_polys


def geom_to_multipoly(geom: dict[str, Any]) -> list[list[list[Any]]]:
    if geom["type"] == "Polygon":
        return [geom["coordinates"]]
    if geom["type"] == "MultiPolygon":
        return geom["coordinates"]
    raise ValueError(f"Unsupported geometry type: {geom['type']}")


def multipoly_to_geom(polys: list[list[list[list[float]]]]) -> dict[str, Any]:
    if len(polys) == 1:
        return {"type": "Polygon", "coordinates": polys[0]}
    return {"type": "MultiPolygon", "coordinates": polys}


# ---- Topology-preserving shared-arc Douglas-Peucker simplifier ----

def perp_dist_sq(pt: tuple[float, float], a: tuple[float, float], b: tuple[float, float], cos_lat: float) -> float:
    px, py = pt[0] * cos_lat, pt[1]
    ax, ay = a[0] * cos_lat, a[1]
    bx, by = b[0] * cos_lat, b[1]
    dx = bx - ax
    dy = by - ay
    if dx == 0.0 and dy == 0.0:
        return (px - ax) ** 2 + (py - ay) ** 2
    t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)
    t = max(0.0, min(1.0, t))
    projx = ax + t * dx
    projy = ay + t * dy
    return (px - projx) ** 2 + (py - projy) ** 2


def dp_simplify(pts: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
    if len(pts) <= 2:
        return pts
    mid_lat = 0.5 * (pts[0][1] + pts[-1][1])
    cos_lat = math.cos(math.radians(mid_lat))
    eps_sq = eps * eps

    # Iterative Douglas-Peucker to avoid recursion limits
    keep = [False] * len(pts)
    keep[0] = True
    keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        lo, hi = stack.pop()
        if hi <= lo + 1:
            continue
        max_d2 = -1.0
        max_i = -1
        a, b = pts[lo], pts[hi]
        for i in range(lo + 1, hi):
            d2 = perp_dist_sq(pts[i], a, b, cos_lat)
            if d2 > max_d2:
                max_d2 = d2
                max_i = i
        if max_d2 > eps_sq and max_i != -1:
            keep[max_i] = True
            stack.append((lo, max_i))
            stack.append((max_i, hi))
    return [p for p, k in zip(pts, keep) if k]


def dp_simplify_closed_ring(pts: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
    """Simplify a closed ring (pts[0] == pts[-1]) with no junction vertices."""
    if len(pts) <= 4:
        return pts
    # Anchor at two antipodal extreme vertices so closed rings don't collapse
    ring = pts[:-1]
    idx_a = min(range(len(ring)), key=lambda i: ring[i])
    ax, ay = ring[idx_a]
    idx_b = max(range(len(ring)), key=lambda i: (ring[i][0] - ax) ** 2 + (ring[i][1] - ay) ** 2)
    if idx_a == idx_b:
        return pts
    if idx_a > idx_b:
        idx_a, idx_b = idx_b, idx_a
    arc1 = ring[idx_a : idx_b + 1]
    arc2 = ring[idx_b:] + ring[: idx_a + 1]
    s1 = dp_simplify(arc1, eps)
    s2 = dp_simplify(arc2, eps)
    out = s1[:-1] + s2
    return out


def simplify_topology(
    feature_rings: list[list[list[tuple[float, float]]]],
    eps: float,
    min_island_area: float,
    out_decimals: int,
    quant_decimals: int = 5,
) -> list[list[list[list[float]]]]:
    """
    Topology-preserving simplification across a set of features.
    Each feature has a list of closed rings (list of (lon, lat)).
    Shared borders between adjacent features are split at junctions,
    canonicalized, simplified once, and stitched back identically.
    """
    # 1. Quantize to snap exact NE shared vertices
    q_features: list[list[list[tuple[float, float]]]] = []
    for rings in feature_rings:
        q_rings = []
        for ring in rings:
            qr = []
            for x, y in ring:
                pt = (round(float(x), quant_decimals), round(float(y), quant_decimals))
                if not qr or qr[-1] != pt:
                    qr.append(pt)
            if len(qr) >= 2 and qr[0] != qr[-1]:
                qr.append(qr[0])
            if len(qr) >= 4:
                q_rings.append(qr)
        q_features.append(q_rings)

    # 2. Build undirected neighbor sets per vertex to detect junctions
    neighbors: dict[tuple[float, float], set[tuple[float, float]]] = {}
    for rings in q_features:
        for ring in rings:
            for i in range(len(ring) - 1):
                a, b = ring[i], ring[i + 1]
                if a == b:
                    continue
                neighbors.setdefault(a, set()).add(b)
                neighbors.setdefault(b, set()).add(a)

    junctions = {v for v, ns in neighbors.items() if len(ns) != 2}

    # 3. Extract arcs and simplify each canonical arc ONCE
    arc_cache: dict[tuple[tuple[float, float], ...], list[tuple[float, float]]] = {}

    def simplify_canonical_arc(arc: list[tuple[float, float]]) -> list[tuple[float, float]]:
        fwd = tuple(arc)
        rev = tuple(reversed(arc))
        if fwd <= rev:
            key = fwd
            if key not in arc_cache:
                arc_cache[key] = dp_simplify(list(key), eps)
            return arc_cache[key]
        else:
            key = rev
            if key not in arc_cache:
                arc_cache[key] = dp_simplify(list(key), eps)
            return list(reversed(arc_cache[key]))

    simplified_features: list[list[list[list[float]]]] = []
    for rings in q_features:
        out_rings: list[list[list[float]]] = []
        for ring in rings:
            area = abs(ring_area_signed(ring))
            # Find indices of junction vertices in ring[:-1]
            core = ring[:-1]
            j_idxs = [i for i, v in enumerate(core) if v in junctions]
            if not j_idxs:
                # Standalone island/ring with no shared borders
                if area < min_island_area:
                    continue
                simp = dp_simplify_closed_ring(ring, eps)
            else:
                # Rotate so ring starts at first junction
                j0 = j_idxs[0]
                rotated = core[j0:] + core[:j0] + [core[j0]]
                # Split into arcs between consecutive junctions
                new_pts: list[tuple[float, float]] = []
                start = 0
                for idx in range(1, len(rotated)):
                    if rotated[idx] in junctions or idx == len(rotated) - 1:
                        arc = rotated[start : idx + 1]
                        s_arc = simplify_canonical_arc(arc)
                        if not new_pts:
                            new_pts.extend(s_arc)
                        else:
                            new_pts.extend(s_arc[1:])
                        start = idx
                simp = new_pts

            # Round and dedup
            rounded = dedup_ring([[round(x, out_decimals), round(y, out_decimals)] for x, y in simp])
            if len(rounded) >= 4:
                out_rings.append(rounded)
        simplified_features.append(out_rings)

    return simplified_features


def verify_shared_edges(features_rings: list[list[list[list[float]]]]) -> tuple[int, int]:
    """Count total edges and shared edges across features to verify topology."""
    edge_counts: dict[tuple[tuple[float, float], tuple[float, float]], int] = {}
    for rings in features_rings:
        for ring in rings:
            for i in range(len(ring) - 1):
                a = (ring[i][0], ring[i][1])
                b = (ring[i + 1][0], ring[i + 1][1])
                if a == b:
                    continue
                e = (a, b) if a < b else (b, a)
                edge_counts[e] = edge_counts.get(e, 0) + 1
    shared = sum(1 for v in edge_counts.values() if v >= 2)
    return len(edge_counts), shared


def file_size_report(path: Path) -> str:
    raw = path.read_bytes()
    gz = gzip.compress(raw, compresslevel=9)
    return f"{path.name}: {len(raw)/1024:.1f} KB raw ({len(gz)/1024:.1f} KB gz)"


def build_tier_a() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    if NE_DIR is None or not NE_DIR.is_dir():
        raise SystemExit(
            "Set NE_10M_DIR to a directory containing Natural Earth 1:10m GeoJSON files "
            "(ne_10m_admin_1_states_provinces_lakes.geojson, ne_10m_lakes.geojson, "
            "ne_10m_rivers_lake_centerlines.geojson, ne_10m_admin_0_countries_lakes.geojson)."
        )
    GEO_OUT_DIR.mkdir(parents=True, exist_ok=True)

    # 1. na_10m_admin1_lakes.json
    with open(NE_DIR / "ne_10m_admin_1_states_provinces_lakes.geojson") as f:
        raw_a1 = json.load(f)["features"]

    na_raw_feats: list[dict[str, Any]] = []
    na_tier_a_feats: list[dict[str, Any]] = []
    for ft in raw_a1:
        p = ft["properties"]
        adm0 = p.get("adm0_a3")
        postal = p.get("postal")
        if (adm0 == "USA" and postal in LOWER48_US) or (adm0 == "CAN" and postal in CA_PROVS):
            country = "US" if adm0 == "USA" else "CA"
            name = NA_NAME_OVERRIDES.get(postal, p.get("name") or postal)
            label = NA_LABELS_TIER_A_EXTRAS.get(postal, NA_LABELS_TIER_B.get(postal))
            polys_raw = geom_to_multipoly(ft["geometry"])
            polys_clean = clean_polygon_coords(polys_raw, decimals=3, keep_holes=True)
            na_raw_feats.append({
                "postal": postal,
                "name": name,
                "country": country,
                "polys_raw": polys_raw,
            })
            na_tier_a_feats.append({
                "type": "Feature",
                "properties": {
                    "id": postal,
                    "postal": postal,
                    "abbr": postal,
                    "name": name,
                    "country": country,
                    "label": label,
                },
                "geometry": multipoly_to_geom(polys_clean),
            })

    na_tier_a_feats.sort(key=lambda x: (x["properties"]["country"], x["properties"]["postal"]))
    na_raw_feats.sort(key=lambda x: x["postal"])

    out_na = GEO_OUT_DIR / "na_10m_admin1_lakes.json"
    out_na.write_text(
        json.dumps({"type": "FeatureCollection", "features": na_tier_a_feats}, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"Tier A {file_size_report(out_na)} ({len(na_tier_a_feats)} features)")

    # 2. na_10m_lakes.json
    with open(NE_DIR / "ne_10m_lakes.geojson") as f:
        raw_lakes = json.load(f)["features"]

    # Exclude Mexican reservoirs/lagoons south of the US border so they never float over ocean
    mexico_lake_names = {
        "Laguna Madre",
        "Presa de la Boquilla",
        "Lake Novillo",
        "Presa Alvaro Obregon",
        "Presa Marte R. Gomez",
        "Presa Miguel Hidalgo",
        "Presa Vicente Guerrero",
    }

    lake_feats: list[dict[str, Any]] = []
    for idx, ft in enumerate(raw_lakes):
        geom = ft.get("geometry")
        if not geom or not geom.get("coordinates"):
            continue
        p = ft["properties"]
        name = p.get("name") or f"Lake {idx}"
        if name in mexico_lake_names:
            continue
        polys_raw = geom_to_multipoly(geom)
        # Filter to US + Canada bbox: lon [-130, -52], lat [24, 60]
        keep_polys = []
        for poly in polys_raw:
            b = ring_bbox(poly[0])
            if b[2] >= -130.0 and b[0] <= -52.0 and b[3] >= 24.0 and b[1] <= 60.0:
                # Exclude lakes wholly in northern Mexico (west of -97 and south of 31.3, except Rio Grande border lakes)
                if b[2] < -97.2 and b[3] < 31.3 and name not in {"Amistad Reservoir", "Falcon Lake"}:
                    continue
                keep_polys.append(poly)
        if not keep_polys:
            continue
        polys_clean = clean_polygon_coords(keep_polys, decimals=3, keep_holes=True)
        if not polys_clean:
            continue
        lake_feats.append({
            "type": "Feature",
            "properties": {
                "id": p.get("ne_id") or f"lake_{idx}",
                "name": name,
                "scalerank": p.get("scalerank"),
                "min_zoom": p.get("min_zoom"),
            },
            "geometry": multipoly_to_geom(polys_clean),
        })

    lake_feats.sort(key=lambda x: (x["properties"]["scalerank"] if x["properties"]["scalerank"] is not None else 99, x["properties"]["name"]))
    out_lakes = GEO_OUT_DIR / "na_10m_lakes.json"
    out_lakes.write_text(
        json.dumps({"type": "FeatureCollection", "features": lake_feats}, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"Tier A {file_size_report(out_lakes)} ({len(lake_feats)} lakes)")

    # 3. na_10m_rivers.json
    with open(NE_DIR / "ne_10m_rivers_lake_centerlines.geojson") as f:
        raw_rivers = json.load(f)["features"]

    # Exclude Mexican interior rivers south of US border so they never float over ocean
    mexico_river_names = {
        "Conchos", "Fuerte", "San Juan", "San Miguel", "San Pedro",
        "Urique", "Verde", "Yaqui", "Purificacin", "Soto la Marina",
    }

    river_feats: list[dict[str, Any]] = []
    for idx, ft in enumerate(raw_rivers):
        p = ft["properties"]
        if p.get("featurecla") != "River":
            continue
        rname = p.get("name") or f"River {idx}"
        if rname in mexico_river_names:
            continue
        geom = ft.get("geometry")
        if not geom or not geom.get("coordinates"):
            continue
        gtype = geom["type"]
        lines = [geom["coordinates"]] if gtype == "LineString" else geom["coordinates"]
        keep_lines = []
        for line in lines:
            if not line or len(line) < 2:
                continue
            b = ring_bbox(line)
            if b[2] >= -126.0 and b[0] <= -52.0 and b[3] >= 24.0 and b[1] <= 60.0:
                if b[2] < -97.2 and b[3] < 31.3 and rname != "Rio Grande":
                    continue
                rounded = []
                for pt in line:
                    rp = round_pt(pt, 3)
                    if not rounded or rounded[-1] != rp:
                        rounded.append(rp)
                if len(rounded) >= 2:
                    keep_lines.append(rounded)
        if not keep_lines:
            continue
        out_geom = (
            {"type": "LineString", "coordinates": keep_lines[0]}
            if len(keep_lines) == 1
            else {"type": "MultiLineString", "coordinates": keep_lines}
        )
        river_feats.append({
            "type": "Feature",
            "properties": {
                "id": p.get("rivernum") if p.get("rivernum") is not None else idx,
                "name": rname,
                "scalerank": p.get("scalerank"),
                "min_zoom": p.get("min_zoom"),
            },
            "geometry": out_geom,
        })

    river_feats.sort(key=lambda x: (x["properties"]["scalerank"] if x["properties"]["scalerank"] is not None else 99, x["properties"]["name"]))
    out_rivers = GEO_OUT_DIR / "na_10m_rivers.json"
    out_rivers.write_text(
        json.dumps({"type": "FeatureCollection", "features": river_feats}, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"Tier A {file_size_report(out_rivers)} ({len(river_feats)} rivers)")

    # 4. europe_10m_countries.json
    with open(NE_DIR / "ne_10m_admin_0_countries_lakes.geojson") as f:
        raw_a0 = json.load(f)["features"]

    eu_set = set(EUROPE_TIER_A_IDS)
    eu_raw_feats: list[dict[str, Any]] = []
    eu_tier_a_feats: list[dict[str, Any]] = []
    for ft in raw_a0:
        p = ft["properties"]
        iso = p.get("ISO_A2_EH") or p.get("ISO_A2")
        if iso not in eu_set:
            continue
        polys_raw = geom_to_multipoly(ft["geometry"])
        # Filter to European mainland & islands (exclude overseas territories like French Guiana, Canaries, Svalbard)
        eu_polys = []
        for poly in polys_raw:
            b = ring_bbox(poly[0])
            if b[0] >= -13.0 and b[2] <= 35.0 and b[1] >= 34.0 and b[3] <= 72.0:
                # Omit tiny microstate enclave holes (SM/VA in IT, Llivia in FR) so solid fills never show ocean dots
                eu_polys.append([poly[0]])
        if not eu_polys:
            continue
        polys_clean = clean_polygon_coords(eu_polys, decimals=3, keep_holes=False)
        lbl_info = EUROPE_LABELS.get(iso)
        label_name = lbl_info[0] if lbl_info else (p.get("NAME") or iso).upper()
        label_pt = lbl_info[1] if lbl_info else None
        eu_raw_feats.append({
            "id": iso,
            "name": p.get("NAME") or iso,
            "labelName": label_name,
            "label": label_pt,
            "focal": iso in EUROPE_FOCAL_DEFAULT,
            "polys_raw": eu_polys,
        })
        eu_tier_a_feats.append({
            "type": "Feature",
            "properties": {
                "id": iso,
                "iso_a2": iso,
                "name": p.get("NAME") or iso,
                "labelName": label_name,
                "label": label_pt,
                "focal": iso in EUROPE_FOCAL_DEFAULT,
            },
            "geometry": multipoly_to_geom(polys_clean),
        })

    order_map = {code: i for i, code in enumerate(EUROPE_TIER_A_IDS)}
    eu_tier_a_feats.sort(key=lambda x: order_map.get(x["properties"]["id"], 999))
    eu_raw_feats.sort(key=lambda x: order_map.get(x["id"], 999))

    out_eu = GEO_OUT_DIR / "europe_10m_countries.json"
    out_eu.write_text(
        json.dumps({"type": "FeatureCollection", "features": eu_tier_a_feats}, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"Tier A {file_size_report(out_eu)} ({len(eu_tier_a_feats)} countries)")

    return na_raw_feats, eu_raw_feats


def build_tier_b(na_raw_feats: list[dict[str, Any]], eu_raw_feats: list[dict[str, Any]]) -> None:
    # 1. src/lib/usStatesGeo.ts
    na_b = [
        ft for ft in na_raw_feats
        if (ft["country"] == "US" and ft["postal"] in TIER_B_US)
        or (ft["country"] == "CA" and ft["postal"] in TIER_B_CA)
    ]
    na_b.sort(key=lambda x: x["postal"])

    # Extract exterior rings only for Tier B (clean single-rule SVG fill without needing fill-rule)
    na_rings_in = [
        [[(float(pt[0]), float(pt[1])) for pt in poly[0]] for poly in ft["polys_raw"]]
        for ft in na_b
    ]
    na_rings_simp = simplify_topology(
        na_rings_in,
        eps=0.012,
        min_island_area=0.006,
        out_decimals=3,
    )
    tot_e, sh_e = verify_shared_edges(na_rings_simp)
    tot_pts = sum(sum(len(r) for r in rings) for rings in na_rings_simp)
    print(f"Tier B US+CA topology check: {len(na_b)} features, {tot_pts} pts, {tot_e} edges ({sh_e} shared)")

    us_features_ts = []
    for ft, rings in zip(na_b, na_rings_simp):
        us_features_ts.append({
            "abbr": ft["postal"],
            "name": ft["name"],
            "label": NA_LABELS_TIER_B.get(ft["postal"]),
            "rings": rings,
        })

    us_ts_path = LIB_OUT_DIR / "usStatesGeo.ts"
    us_ts_content = (
        "// Natural Earth 1:10m admin_1_states_provinces_lakes (Public Domain), topology-consistent simplified export\n"
        "export interface UsStateFeature {\n"
        "  abbr: string;\n"
        "  name: string;\n"
        "  label: [number, number] | null;\n"
        "  rings: Array<Array<[number, number]>>;\n"
        "}\n\n"
        f"export const US_STATES_GEO: UsStateFeature[] = {json.dumps(us_features_ts, separators=(',', ':'))};\n"
    )
    us_ts_path.write_text(us_ts_content, encoding="utf-8")
    print(f"Tier B {file_size_report(us_ts_path)}")

    # 2. src/lib/europeGeo.ts
    eu_b_set = set(EUROPE_TIER_B_IDS)
    eu_b = [ft for ft in eu_raw_feats if ft["id"] in eu_b_set]

    eu_rings_in = [
        [[(float(pt[0]), float(pt[1])) for pt in poly[0]] for poly in ft["polys_raw"]]
        for ft in eu_b
    ]
    eu_rings_simp = simplify_topology(
        eu_rings_in,
        eps=0.016,
        min_island_area=0.008,
        out_decimals=3,
    )
    tot_e, sh_e = verify_shared_edges(eu_rings_simp)
    tot_pts = sum(sum(len(r) for r in rings) for rings in eu_rings_simp)
    print(f"Tier B Europe topology check: {len(eu_b)} countries, {tot_pts} pts, {tot_e} edges ({sh_e} shared)")

    eu_features_ts = []
    for ft, rings in zip(eu_b, eu_rings_simp):
        item: dict[str, Any] = {
            "id": ft["id"],
            "focal": ft["focal"],
            "rings": rings,
        }
        if ft["id"] in EUROPE_TIER_B_LABELED and ft["label"] is not None:
            item["name"] = ft["labelName"]
            item["label"] = ft["label"]
        eu_features_ts.append(item)

    eu_ts_path = LIB_OUT_DIR / "europeGeo.ts"
    eu_ts_content = (
        "// Natural Earth 1:10m admin_0_countries_lakes Western, Central & Adriatic Europe (Public Domain), topology-consistent simplified export\n"
        "export interface EuropeCountryFeature {\n"
        "  id: string;\n"
        "  name?: string;\n"
        "  label?: [number, number];\n"
        "  focal?: boolean;\n"
        "  rings: Array<Array<[number, number]>>;\n"
        "}\n\n"
        f"export const EUROPE_COUNTRIES_GEO: EuropeCountryFeature[] = {json.dumps(eu_features_ts, separators=(',', ':'))};\n"
    )
    eu_ts_path.write_text(eu_ts_content, encoding="utf-8")
    print(f"Tier B {file_size_report(eu_ts_path)}")


def main() -> None:
    na_raw, eu_raw = build_tier_a()
    build_tier_b(na_raw, eu_raw)


if __name__ == "__main__":
    main()
