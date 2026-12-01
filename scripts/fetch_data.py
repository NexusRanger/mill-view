#!/usr/bin/env python3
"""
Fetch and align open geospatial datasets for Dunkirk Mills (GL5 5HH):
  1. DEFRA 1m LiDAR Composite DTM & First-Return DSM (WCS 2.0.1)
  2. Esri World Imagery z=18 aerial orthoimagery
  3. OpenStreetMap site features (buildings, gardens, streams, pond, walls, hedges)

Outputs to public/data/:
  - dtm.bin       (401 x 361 float32 heights above baseDatum, North->South, West->East)
  - aerial.jpg    (1800 x 2000 RGB orthoimagery aligned 1:1 with the terrain mesh)
  - site.json     (buildings with decomposed wings & LiDAR heights, water, gardens, trees, POIs)
  - metadata.json (spatial bounds, dimensions, datum, attribution)
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import io
import json
import math
from pathlib import Path
from typing import Any

import numpy as np
import requests
from PIL import Image, ImageEnhance, ImageFilter

# ---------------------------------------------------------------------------
# Spatial frame & reference anchor (verified via postcodes.io for GL5 5HH)
# ---------------------------------------------------------------------------
ANCHOR_LAT = 51.703162
ANCHOR_LON = -2.225936
ANCHOR_E = 384483.0
ANCHOR_N = 200515.0

E_MIN = 384310.0
E_MAX = 384670.0
N_MIN = 200230.0
N_MAX = 200630.0

WIDTH_M = int(E_MAX - E_MIN)   # 360 m (East-West)
DEPTH_M = int(N_MAX - N_MIN)   # 400 m (North-South)
GRID_COLS = WIDTH_M + 1        # 361 vertices
GRID_ROWS = DEPTH_M + 1        # 401 vertices

E0 = 384490.0                  # scene x = 0
N0 = 200430.0                  # scene z = 0

OUT_DIR = Path(__file__).resolve().parent.parent / "public" / "data"
HEADERS = {"User-Agent": "Dunkirk3D-Builder/1.0"}


# ---------------------------------------------------------------------------
# Pure-Python WGS84 <-> OSGB36 (Airy 1830 + 7-param Helmert + OS Nat Grid)
# ---------------------------------------------------------------------------
def _geodetic_to_cartesian(lat_rad: float, lon_rad: float, h: float, a: float, b: float) -> tuple[float, float, float]:
    e2 = 1.0 - (b * b) / (a * a)
    sin_lat = math.sin(lat_rad)
    cos_lat = math.cos(lat_rad)
    nu = a / math.sqrt(1.0 - e2 * sin_lat * sin_lat)
    x = (nu + h) * cos_lat * math.cos(lon_rad)
    y = (nu + h) * cos_lat * math.sin(lon_rad)
    z = ((1.0 - e2) * nu + h) * sin_lat
    return x, y, z


def _cartesian_to_geodetic(x: float, y: float, z: float, a: float, b: float) -> tuple[float, float]:
    e2 = 1.0 - (b * b) / (a * a)
    p = math.hypot(x, y)
    lat = math.atan2(z, p * (1.0 - e2))
    for _ in range(8):
        sin_lat = math.sin(lat)
        nu = a / math.sqrt(1.0 - e2 * sin_lat * sin_lat)
        lat = math.atan2(z + e2 * nu * sin_lat, p)
    lon = math.atan2(y, x)
    return lat, lon


def _helmert(
    x: float, y: float, z: float,
    tx: float, ty: float, tz: float,
    s_ppm: float, rx_sec: float, ry_sec: float, rz_sec: float,
) -> tuple[float, float, float]:
    s = 1.0 + s_ppm * 1e-6
    sec_to_rad = math.pi / (180.0 * 3600.0)
    rx = rx_sec * sec_to_rad
    ry = ry_sec * sec_to_rad
    rz = rz_sec * sec_to_rad
    x2 = tx + s * x - rz * y + ry * z
    y2 = ty + rz * x + s * y - rx * z
    z2 = tz - ry * x + rx * y + s * z
    return x2, y2, z2


# Ellipsoids & OSGB Transverse Mercator constants
_WGS84_A, _WGS84_B = 6378137.0, 6356752.3141
_AIRY_A, _AIRY_B = 6377563.396, 6356256.909
_F0 = 0.9996012717
_LAT0 = math.radians(49.0)
_LON0 = math.radians(-2.0)
_N0_TM = -100000.0
_E0_TM = 400000.0


def _airy_to_osgb_en(lat: float, lon: float) -> tuple[float, float]:
    a, b = _AIRY_A, _AIRY_B
    e2 = 1.0 - (b * b) / (a * a)
    n = (a - b) / (a + b)
    n2 = n * n
    n3 = n2 * n
    sin_lat = math.sin(lat)
    cos_lat = math.cos(lat)
    tan_lat = math.tan(lat)
    nu = a * _F0 / math.sqrt(1.0 - e2 * sin_lat * sin_lat)
    rho = a * _F0 * (1.0 - e2) / math.pow(1.0 - e2 * sin_lat * sin_lat, 1.5)
    eta2 = nu / rho - 1.0

    dlat = lat - _LAT0
    slat = lat + _LAT0
    m = b * _F0 * (
        (1.0 + n + 1.25 * n2 + 1.25 * n3) * dlat
        - (3.0 * n + 3.0 * n2 + 2.625 * n3) * math.sin(dlat) * math.cos(slat)
        + (1.875 * n2 + 1.875 * n3) * math.sin(2.0 * dlat) * math.cos(2.0 * slat)
        - (35.0 / 24.0) * n3 * math.sin(3.0 * dlat) * math.cos(3.0 * slat)
    )

    I = m + _N0_TM
    II = (nu / 2.0) * sin_lat * cos_lat
    III = (nu / 24.0) * sin_lat * (cos_lat ** 3) * (5.0 - tan_lat ** 2 + 9.0 * eta2)
    IIIA = (nu / 720.0) * sin_lat * (cos_lat ** 5) * (61.0 - 58.0 * tan_lat ** 2 + tan_lat ** 4)
    IV = nu * cos_lat
    V = (nu / 6.0) * (cos_lat ** 3) * (nu / rho - tan_lat ** 2)
    VI = (nu / 120.0) * (cos_lat ** 5) * (
        5.0 - 18.0 * tan_lat ** 2 + tan_lat ** 4 + 14.0 * eta2 - 58.0 * (tan_lat ** 2) * eta2
    )

    dlon = lon - _LON0
    N = I + II * (dlon ** 2) + III * (dlon ** 4) + IIIA * (dlon ** 6)
    E = _E0_TM + IV * dlon + V * (dlon ** 3) + VI * (dlon ** 5)
    return E, N


def _osgb_en_to_airy(E: float, N: float) -> tuple[float, float]:
    a, b = _AIRY_A, _AIRY_B
    e2 = 1.0 - (b * b) / (a * a)
    n = (a - b) / (a + b)
    n2 = n * n
    n3 = n2 * n

    lat = _LAT0
    m = 0.0
    for _ in range(10):
        lat = (N - _N0_TM - m) / (a * _F0) + lat
        dlat = lat - _LAT0
        slat = lat + _LAT0
        m = b * _F0 * (
            (1.0 + n + 1.25 * n2 + 1.25 * n3) * dlat
            - (3.0 * n + 3.0 * n2 + 2.625 * n3) * math.sin(dlat) * math.cos(slat)
            + (1.875 * n2 + 1.875 * n3) * math.sin(2.0 * dlat) * math.cos(2.0 * slat)
            - (35.0 / 24.0) * n3 * math.sin(3.0 * dlat) * math.cos(3.0 * slat)
        )
        if abs(N - _N0_TM - m) < 1e-6:
            break

    sin_lat = math.sin(lat)
    cos_lat = math.cos(lat)
    tan_lat = math.tan(lat)
    nu = a * _F0 / math.sqrt(1.0 - e2 * sin_lat * sin_lat)
    rho = a * _F0 * (1.0 - e2) / math.pow(1.0 - e2 * sin_lat * sin_lat, 1.5)
    eta2 = nu / rho - 1.0

    sec_lat = 1.0 / cos_lat
    VII = tan_lat / (2.0 * rho * nu)
    VIII = tan_lat / (24.0 * rho * (nu ** 3)) * (5.0 + 3.0 * tan_lat ** 2 + eta2 - 9.0 * (tan_lat ** 2) * eta2)
    IX = tan_lat / (720.0 * rho * (nu ** 5)) * (61.0 + 90.0 * tan_lat ** 2 + 45.0 * tan_lat ** 4)
    X = sec_lat / nu
    XI = sec_lat / (6.0 * (nu ** 3)) * (nu / rho + 2.0 * tan_lat ** 2)
    XII = sec_lat / (120.0 * (nu ** 5)) * (5.0 + 28.0 * tan_lat ** 2 + 24.0 * tan_lat ** 4)
    XIIA = sec_lat / (5040.0 * (nu ** 7)) * (61.0 + 662.0 * tan_lat ** 2 + 1320.0 * tan_lat ** 4 + 720.0 * tan_lat ** 6)

    dE = E - _E0_TM
    lat_out = lat - VII * (dE ** 2) + VIII * (dE ** 4) - IX * (dE ** 6)
    lon_out = _LON0 + X * dE - XI * (dE ** 3) + XII * (dE ** 5) - XIIA * (dE ** 7)
    return lat_out, lon_out


def _raw_wgs84_to_osgb36(lat_deg: float, lon_deg: float) -> tuple[float, float]:
    x, y, z = _geodetic_to_cartesian(math.radians(lat_deg), math.radians(lon_deg), 60.0, _WGS84_A, _WGS84_B)
    x2, y2, z2 = _helmert(x, y, z, -446.448, 125.157, -542.060, 20.4894, -0.1502, -0.2470, -0.8421)
    lat_airy, lon_airy = _cartesian_to_geodetic(x2, y2, z2, _AIRY_A, _AIRY_B)
    return _airy_to_osgb_en(lat_airy, lon_airy)


def _raw_osgb36_to_wgs84(E: float, N: float) -> tuple[float, float]:
    lat_airy, lon_airy = _osgb_en_to_airy(E, N)
    x, y, z = _geodetic_to_cartesian(lat_airy, lon_airy, 60.0, _AIRY_A, _AIRY_B)
    x2, y2, z2 = _helmert(x, y, z, 446.448, -125.157, 542.060, -20.4894, 0.1502, 0.2470, 0.8421)
    lat_wgs, lon_wgs = _cartesian_to_geodetic(x2, y2, z2, _WGS84_A, _WGS84_B)
    return math.degrees(lat_wgs), math.degrees(lon_wgs)


# Calibrate against verified GL5 5HH postcode anchor so local OSTN15 shift is zeroed out
_raw_E, _raw_N = _raw_wgs84_to_osgb36(ANCHOR_LAT, ANCHOR_LON)
_CAL_DE = ANCHOR_E - _raw_E
_CAL_DN = ANCHOR_N - _raw_N


def wgs84_to_osgb36(lat_deg: float, lon_deg: float) -> tuple[float, float]:
    e, n = _raw_wgs84_to_osgb36(lat_deg, lon_deg)
    return e + _CAL_DE, n + _CAL_DN


def osgb36_to_wgs84(E: float, N: float) -> tuple[float, float]:
    return _raw_osgb36_to_wgs84(E - _CAL_DE, N - _CAL_DN)


def en_to_xz(E: float, N: float) -> tuple[float, float]:
    return E - E0, -(N - N0)


def latlon_to_xz(lat_deg: float, lon_deg: float) -> tuple[float, float]:
    E, N = wgs84_to_osgb36(lat_deg, lon_deg)
    return en_to_xz(E, N)


# ---------------------------------------------------------------------------
# Grid & geometry helpers
# ---------------------------------------------------------------------------
def fetch_lidar_raster(coverage_id: str, service_slug: str) -> np.ndarray:
    url = (
        f"https://environment.data.gov.uk/spatialdata/{service_slug}/wcs"
        f"?service=WCS&version=2.0.1&request=GetCoverage"
        f"&coverageId={coverage_id}"
        f"&subset=E({int(E_MIN)},{int(E_MAX)})"
        f"&subset=N({int(N_MIN)},{int(N_MAX)})"
        f"&format=image/tiff"
    )
    print(f"  Fetching {service_slug} ...")
    resp = requests.get(url, headers=HEADERS, timeout=45)
    resp.raise_for_status()
    img = Image.open(io.BytesIO(resp.content))
    arr = np.array(img, dtype=np.float32)

    # Fill any nodata cells via iterative 4-neighbor expansion
    invalid = np.isnan(arr) | (arr <= -100.0)
    if np.any(invalid):
        arr = arr.copy()
        arr[invalid] = np.nan
        for _ in range(32):
            if not np.any(np.isnan(arr)):
                break
            padded = np.pad(arr, 1, mode="edge")
            neighbors = np.stack([padded[:-2, 1:-1], padded[2:, 1:-1], padded[1:-1, :-2], padded[1:-1, 2:]])
            with np.errstate(all="ignore"):
                fill = np.nanmean(neighbors, axis=0)
            mask = np.isnan(arr) & ~np.isnan(fill)
            arr[mask] = fill[mask]
        arr = np.nan_to_num(arr, nan=float(np.nanmedian(arr)))

    # Resample cell centers (H, W) onto exact vertex grid (GRID_ROWS, GRID_COLS)
    # GeoTIFF row 0 is North (N_MAX - 0.5m), col 0 is West (E_MIN + 0.5m)
    H, W = arr.shape
    ys = np.linspace(-0.5, H - 0.5, GRID_ROWS)
    xs = np.linspace(-0.5, W - 0.5, GRID_COLS)
    ys_c = np.clip(ys, 0.0, H - 1.0001)
    xs_c = np.clip(xs, 0.0, W - 1.0001)
    y0 = np.floor(ys_c).astype(np.int32)
    x0 = np.floor(xs_c).astype(np.int32)
    wy = (ys_c - y0)[:, None]
    wx = (xs_c - x0)[None, :]
    y1 = np.minimum(y0 + 1, H - 1)
    x1 = np.minimum(x0 + 1, W - 1)

    grid = (
        arr[y0[:, None], x0[None, :]] * (1.0 - wy) * (1.0 - wx)
        + arr[y0[:, None], x1[None, :]] * (1.0 - wy) * wx
        + arr[y1[:, None], x0[None, :]] * wy * (1.0 - wx)
        + arr[y1[:, None], x1[None, :]] * wy * wx
    ).astype(np.float32)
    return grid


def smooth_terrain(dtm: np.ndarray, passes: int = 1) -> np.ndarray:
    out = dtm.copy()
    for _ in range(passes):
        p = np.pad(out, 1, mode="edge")
        out = (
            p[:-2, :-2] + 2 * p[:-2, 1:-1] + p[:-2, 2:]
            + 2 * p[1:-1, :-2] + 4 * p[1:-1, 1:-1] + 2 * p[1:-1, 2:]
            + p[2:, :-2] + 2 * p[2:, 1:-1] + p[2:, 2:]
        ) / 16.0
    return out.astype(np.float32)


def sample_grid(grid: np.ndarray, x: float, z: float) -> float:
    col = np.clip(x - (E_MIN - E0), 0.0, GRID_COLS - 1.0001)
    row = np.clip(z - (-(N_MAX - N0)), 0.0, GRID_ROWS - 1.0001)
    c0 = int(math.floor(col))
    r0 = int(math.floor(row))
    c1 = min(c0 + 1, GRID_COLS - 1)
    r1 = min(r0 + 1, GRID_ROWS - 1)
    fc = col - c0
    fr = row - r0
    return float(
        grid[r0, c0] * (1 - fc) * (1 - fr)
        + grid[r0, c1] * fc * (1 - fr)
        + grid[r1, c0] * (1 - fc) * fr
        + grid[r1, c1] * fc * fr
    )


def rasterize_polygon(poly_xz: list[tuple[float, float]]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return (row_indices, col_indices, mask_2d) for grid vertices inside polygon."""
    pts = poly_xz[:-1] if len(poly_xz) > 1 and poly_xz[0] == poly_xz[-1] else poly_xz
    if len(pts) < 3:
        return np.array([], dtype=np.int32), np.array([], dtype=np.int32), np.zeros((GRID_ROWS, GRID_COLS), dtype=bool)
    xs = [p[0] for p in pts]
    zs = [p[1] for p in pts]
    c_min = max(0, int(math.floor(min(xs) - (E_MIN - E0))) - 1)
    c_max = min(GRID_COLS - 1, int(math.ceil(max(xs) - (E_MIN - E0))) + 1)
    r_min = max(0, int(math.floor(min(zs) - (-(N_MAX - N0)))) - 1)
    r_max = min(GRID_ROWS - 1, int(math.ceil(max(zs) - (-(N_MAX - N0)))) + 1)
    if c_max < c_min or r_max < r_min:
        return np.array([], dtype=np.int32), np.array([], dtype=np.int32), np.zeros((GRID_ROWS, GRID_COLS), dtype=bool)

    cols = np.arange(c_min, c_max + 1, dtype=np.float32) + (E_MIN - E0)
    rows = np.arange(r_min, r_max + 1, dtype=np.float32) + (-(N_MAX - N0))
    gx, gz = np.meshgrid(cols, rows)
    inside = np.zeros_like(gx, dtype=bool)

    n = len(pts)
    for i in range(n):
        x1, z1 = pts[i]
        x2, z2 = pts[(i + 1) % n]
        cond = ((z1 > gz) != (z2 > gz)) & (gx < (x2 - x1) * (gz - z1) / ((z2 - z1) + 1e-12) + x1)
        inside ^= cond

    rr, cc = np.where(inside)
    return rr + r_min, cc + c_min, inside


def point_in_poly(x: float, z: float, pts: list[tuple[float, float]]) -> bool:
    inside = False
    n = len(pts)
    j = n - 1
    for i in range(n):
        xi, zi = pts[i]
        xj, zj = pts[j]
        if ((zi > z) != (zj > z)) and (x < (xj - xi) * (z - zi) / ((zj - zi) + 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def polygon_area(pts: list[tuple[float, float]]) -> float:
    n = len(pts)
    if n < 3:
        return 0.0
    s = 0.0
    for i in range(n):
        x1, z1 = pts[i]
        x2, z2 = pts[(i + 1) % n]
        s += x1 * z2 - x2 * z1
    return abs(s) * 0.5


def principal_angle(pts: list[tuple[float, float]]) -> float:
    """Weighted dominant axis modulo 90 degrees (returns radians in [-pi/4, pi/4])."""
    n = len(pts)
    sx, sy = 0.0, 0.0
    for i in range(n):
        x1, z1 = pts[i]
        x2, z2 = pts[(i + 1) % n]
        dx, dz = x2 - x1, z2 - z1
        length = math.hypot(dx, dz)
        if length < 0.2:
            continue
        ang = math.atan2(dz, dx)
        sx += length * math.cos(4.0 * ang)
        sy += length * math.sin(4.0 * ang)
    if sx == 0.0 and sy == 0.0:
        return 0.0
    return 0.25 * math.atan2(sy, sx)


def oriented_bbox(pts: list[tuple[float, float]]) -> tuple[float, float, float, float, float]:
    """Return (cx, cz, length, width, angle) with length >= width and angle along length."""
    ang = principal_angle(pts)
    ca, sa = math.cos(-ang), math.sin(-ang)
    us = [x * ca - z * sa for x, z in pts]
    vs = [x * sa + z * ca for x, z in pts]
    u0, u1 = min(us), max(us)
    v0, v1 = min(vs), max(vs)
    uc, vc = 0.5 * (u0 + u1), 0.5 * (v0 + v1)
    du, dv = u1 - u0, v1 - v0
    # Rotate center back
    cb, sb = math.cos(ang), math.sin(ang)
    cx = uc * cb - vc * sb
    cz = uc * sb + vc * cb
    if dv > du:
        return cx, cz, dv, du, ang + math.pi * 0.5
    return cx, cz, du, dv, ang


def _cluster_coords(vals: list[float], tol: float = 0.55) -> list[float]:
    s = sorted(vals)
    if not s:
        return []
    clusters: list[list[float]] = [[s[0]]]
    for v in s[1:]:
        if v - clusters[-1][-1] <= tol:
            clusters[-1].append(v)
        else:
            clusters.append([v])
    return [sum(c) / len(c) for c in clusters]


def decompose_rectilinear_wings(
    pts: list[tuple[float, float]],
    dtm: np.ndarray,
    chm: np.ndarray,
    base_datum: float,
    min_eave: float = 4.5,
    max_eave: float = 18.5,
) -> list[dict[str, Any]]:
    """Decompose an L/U/multi-wing rectilinear building footprint into clean oriented rectangular wings."""
    ang = principal_angle(pts)
    ca, sa = math.cos(-ang), math.sin(-ang)
    uv = [(x * ca - z * sa, x * sa + z * ca) for x, z in pts]

    u_lines = _cluster_coords([p[0] for p in uv], tol=0.55)
    v_lines = _cluster_coords([p[1] for p in uv], tol=0.55)
    if len(u_lines) < 2 or len(v_lines) < 2:
        cx, cz, l, w, a = oriented_bbox(pts)
        return [{"cx": cx, "cz": cz, "length": l, "width": w, "angle": a}]

    nu = len(u_lines) - 1
    nv = len(v_lines) - 1
    occ = [[False] * nu for _ in range(nv)]
    for j in range(nv):
        vc = 0.5 * (v_lines[j] + v_lines[j + 1])
        for i in range(nu):
            uc = 0.5 * (u_lines[i] + u_lines[i + 1])
            if point_in_poly(uc, vc, uv):
                occ[j][i] = True

    # Merge contiguous horizontal runs per row, then merge identical (i0, i1) spans vertically
    strips: list[tuple[int, int, int, int]] = []  # (i0, i1, j0, j1)
    for j in range(nv):
        i = 0
        while i < nu:
            if not occ[j][i]:
                i += 1
                continue
            i0 = i
            while i < nu and occ[j][i]:
                i += 1
            i1 = i
            # Try extending previous strip if it ends at j
            merged = False
            for idx, (si0, si1, sj0, sj1) in enumerate(strips):
                if si0 == i0 and si1 == i1 and sj1 == j:
                    strips[idx] = (si0, si1, sj0, j + 1)
                    merged = True
                    break
            if not merged:
                strips.append((i0, i1, j, j + 1))

    cb, sb = math.cos(ang), math.sin(ang)
    wings: list[dict[str, Any]] = []
    for i0, i1, j0, j1 in strips:
        u0, u1 = u_lines[i0], u_lines[i1]
        v0, v1 = v_lines[j0], v_lines[j1]
        du, dv = u1 - u0, v1 - v0
        if du < 1.8 or dv < 1.8:
            continue
        uc, vc = 0.5 * (u0 + u1), 0.5 * (v0 + v1)
        cx = uc * cb - vc * sb
        cz = uc * sb + vc * cb
        # Corners in xz for LiDAR sampling
        corners_uv = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
        corners_xz = [(u * cb - v * sb, u * sb + v * cb) for u, v in corners_uv]
        rr, cc, _ = rasterize_polygon(corners_xz)
        if len(rr) > 0:
            g_med = float(np.median(dtm[rr, cc])) - base_datum
            h_p85 = float(np.percentile(chm[rr, cc], 85))
            h_p50 = float(np.percentile(chm[rr, cc], 50))
        else:
            g_med = sample_grid(dtm, cx, cz) - base_datum
            h_p85 = sample_grid(chm, cx, cz)
            h_p50 = h_p85

        # Estimate eave & ridge from LiDAR CHM, ensuring realistic Cotswold roof pitch
        if dv > du:
            length, width, w_ang = dv, du, ang + math.pi * 0.5
        else:
            length, width, w_ang = du, dv, ang
        eave_est = max(min_eave, min(max_eave, h_p50 if h_p50 > min_eave else min_eave + 1.5))
        min_pitch_rise = max(1.5, min(4.2, width * 0.35))
        ridge_est = max(eave_est + min_pitch_rise, min(max_eave + 4.8, h_p85))
        storeys = max(1, min(5, round(eave_est / 3.0)))
        wings.append({
            "cx": round(cx, 2),
            "cz": round(cz, 2),
            "length": round(length, 2),
            "width": round(width, 2),
            "angle": round(w_ang, 5),
            "baseY": round(g_med, 2),
            "eaveH": round(eave_est, 2),
            "ridgeH": round(ridge_est, 2),
            "storeys": storeys,
        })
    return wings


def dilate_mask(mask: np.ndarray, radius_px: int) -> np.ndarray:
    out = mask.copy()
    for dy in range(-radius_px, radius_px + 1):
        for dx in range(-radius_px, radius_px + 1):
            if dx * dx + dy * dy > radius_px * radius_px:
                continue
            shifted = np.zeros_like(mask)
            sy0 = max(0, dy); sy1 = mask.shape[0] + min(0, dy)
            sx0 = max(0, dx); sx1 = mask.shape[1] + min(0, dx)
            ty0 = max(0, -dy); ty1 = mask.shape[0] + min(0, -dy)
            tx0 = max(0, -dx); tx1 = mask.shape[1] + min(0, -dx)
            shifted[sy0:sy1, sx0:sx1] = mask[ty0:ty1, tx0:tx1]
            out |= shifted
    return out


# ---------------------------------------------------------------------------
# Aerial orthoimagery fetch & reprojection (Esri World Imagery z=18)
# ---------------------------------------------------------------------------
def _latlon_to_tile_xy(lat: float, lon: float, z: int) -> tuple[float, float]:
    n = 2.0 ** z
    tx = (lon + 180.0) / 360.0 * n
    lat_r = math.radians(lat)
    ty = (1.0 - math.log(math.tan(lat_r) + 1.0 / math.cos(lat_r)) / math.pi) / 2.0 * n
    return tx, ty


def fetch_aerial_imagery(out_path: Path) -> tuple[int, int, np.ndarray]:
    z = 19
    corners_en = [
        (E_MIN, N_MAX),
        (E_MAX, N_MAX),
        (E_MIN, N_MIN),
        (E_MAX, N_MIN),
    ]
    corners_ll = [osgb36_to_wgs84(e, n) for e, n in corners_en]
    corners_txy = [_latlon_to_tile_xy(lat, lon, z) for lat, lon in corners_ll]
    tx_min = int(math.floor(min(c[0] for c in corners_txy)))
    tx_max = int(math.floor(max(c[0] for c in corners_txy)))
    ty_min = int(math.floor(min(c[1] for c in corners_txy)))
    ty_max = int(math.floor(max(c[1] for c in corners_txy)))

    nx = tx_max - tx_min + 1
    ny = ty_max - ty_min + 1
    coords = [(tx, ty) for ty in range(ty_min, ty_max + 1) for tx in range(tx_min, tx_max + 1)]
    print(f"  Fetching {len(coords)} Esri z={z} tiles ({nx}x{ny}) ...")

    def _download_tile(tx_ty: tuple[int, int]) -> tuple[int, int, Image.Image]:
        tx, ty = tx_ty
        url = f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{ty}/{tx}"
        try:
            r = requests.get(url, headers=HEADERS, timeout=20)
            if r.status_code == 200 and len(r.content) >= 3500:
                return tx, ty, Image.open(io.BytesIO(r.content)).convert("RGB")
        except Exception:
            pass
        # Fallback to z=18 quadrant if a z=19 tile is missing/blank
        px18, py18 = tx // 2, ty // 2
        url18 = f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/18/{py18}/{px18}"
        r18 = requests.get(url18, headers=HEADERS, timeout=20)
        r18.raise_for_status()
        img18 = Image.open(io.BytesIO(r18.content)).convert("RGB")
        qx, qy = (tx % 2) * 128, (ty % 2) * 128
        crop = img18.crop((qx, qy, qx + 128, qy + 128)).resize((256, 256), Image.Resampling.BICUBIC)
        return tx, ty, crop

    mosaic = Image.new("RGB", (nx * 256, ny * 256))
    with ThreadPoolExecutor(max_workers=12) as pool:
        for tx, ty, tile_img in pool.map(_download_tile, coords):
            mosaic.paste(tile_img, ((tx - tx_min) * 256, (ty - ty_min) * 256))

    mosaic_arr = np.array(mosaic, dtype=np.uint8)
    mh, mw, _ = mosaic_arr.shape

    # Output image: 10 px/m -> 3600 x 4000 (North->South, West->East)
    out_w = WIDTH_M * 10
    out_h = DEPTH_M * 10

    g_n = 9
    e_coarse = np.linspace(E_MIN, E_MAX, g_n)
    n_coarse = np.linspace(N_MAX, N_MIN, g_n)
    px_coarse = np.zeros((g_n, g_n), dtype=np.float64)
    py_coarse = np.zeros((g_n, g_n), dtype=np.float64)
    for j in range(g_n):
        for i in range(g_n):
            lat, lon = osgb36_to_wgs84(float(e_coarse[i]), float(n_coarse[j]))
            tx, ty = _latlon_to_tile_xy(lat, lon, z)
            px_coarse[j, i] = (tx - tx_min) * 256.0
            py_coarse[j, i] = (ty - ty_min) * 256.0

    u_out = np.linspace(0.0, g_n - 1.0001, out_w)
    v_out = np.linspace(0.0, g_n - 1.0001, out_h)
    u0 = np.floor(u_out).astype(np.int32)
    v0 = np.floor(v_out).astype(np.int32)
    fu = (u_out - u0)[None, :]
    fv = (v_out - v0)[:, None]
    u1 = np.minimum(u0 + 1, g_n - 1)
    v1 = np.minimum(v0 + 1, g_n - 1)

    px = (
        px_coarse[v0[:, None], u0[None, :]] * (1 - fv) * (1 - fu)
        + px_coarse[v0[:, None], u1[None, :]] * (1 - fv) * fu
        + px_coarse[v1[:, None], u0[None, :]] * fv * (1 - fu)
        + px_coarse[v1[:, None], u1[None, :]] * fv * fu
    )
    py = (
        py_coarse[v0[:, None], u0[None, :]] * (1 - fv) * (1 - fu)
        + py_coarse[v0[:, None], u1[None, :]] * (1 - fv) * fu
        + py_coarse[v1[:, None], u0[None, :]] * fv * (1 - fu)
        + py_coarse[v1[:, None], u1[None, :]] * fv * fu
    )

    px_c = np.clip(px, 0.0, mw - 1.001)
    py_c = np.clip(py, 0.0, mh - 1.001)
    ix0 = np.floor(px_c).astype(np.int32)
    iy0 = np.floor(py_c).astype(np.int32)
    fx = (px_c - ix0)[..., None]
    fy = (py_c - iy0)[..., None]
    ix1 = np.minimum(ix0 + 1, mw - 1)
    iy1 = np.minimum(iy0 + 1, mh - 1)

    sampled = (
        mosaic_arr[iy0, ix0].astype(np.float32) * (1 - fy) * (1 - fx)
        + mosaic_arr[iy0, ix1].astype(np.float32) * (1 - fy) * fx
        + mosaic_arr[iy1, ix0].astype(np.float32) * fy * (1 - fx)
        + mosaic_arr[iy1, ix1].astype(np.float32) * fy * fx
    )
    out_img = Image.fromarray(np.clip(sampled, 0, 255).astype(np.uint8), mode="RGB")
    out_img = out_img.filter(ImageFilter.UnsharpMask(radius=1.2, percent=135, threshold=2))
    out_img = ImageEnhance.Color(out_img).enhance(1.10)
    out_img = ImageEnhance.Contrast(out_img).enhance(1.06)
    out_img = ImageEnhance.Brightness(out_img).enhance(1.03)
    return out_w, out_h, out_img


def _draw_thick_line_mask(mask: np.ndarray, pts_xz: list[tuple[float, float]], half_w_m: float, px_per_m: int = 10) -> None:
    H, W = mask.shape
    r_px = int(round(half_w_m * px_per_m))
    for i in range(len(pts_xz) - 1):
        x1, z1 = pts_xz[i]
        x2, z2 = pts_xz[i + 1]
        seg_len = math.hypot(x2 - x1, z2 - z1)
        steps = max(2, int(math.ceil(seg_len * px_per_m * 0.8)))
        for s in range(steps + 1):
            t = s / steps
            px = int(round((x1 + (x2 - x1) * t + WIDTH_M * 0.5) * px_per_m))
            py = int(round((z1 + (z2 - z1) * t + DEPTH_M * 0.5) * px_per_m))
            y0, y1 = max(0, py - r_px), min(H, py + r_px + 1)
            x0, x1_ = max(0, px - r_px), min(W, px + r_px + 1)
            if y1 <= y0 or x1_ <= x0:
                continue
            yy, xx = np.ogrid[y0:y1, x0:x1_]
            mask[y0:y1, x0:x1_] |= ((yy - py) ** 2 + (xx - px) ** 2) <= (r_px * r_px)


def _rasterize_poly_10x(mask: np.ndarray, poly_xz: list[tuple[float, float]], px_per_m: int = 10) -> None:
    pts = poly_xz[:-1] if len(poly_xz) > 1 and poly_xz[0] == poly_xz[-1] else poly_xz
    if len(pts) < 3:
        return
    H, W = mask.shape
    xs = [(p[0] + WIDTH_M * 0.5) * px_per_m for p in pts]
    ys = [(p[1] + DEPTH_M * 0.5) * px_per_m for p in pts]
    c_min = max(0, int(math.floor(min(xs))) - 1)
    c_max = min(W - 1, int(math.ceil(max(xs))) + 1)
    r_min = max(0, int(math.floor(min(ys))) - 1)
    r_max = min(H - 1, int(math.ceil(max(ys))) + 1)
    if c_max < c_min or r_max < r_min:
        return
    cols = np.arange(c_min, c_max + 1, dtype=np.float32)
    rows = np.arange(r_min, r_max + 1, dtype=np.float32)
    gx, gy = np.meshgrid(cols, rows)
    inside = np.zeros_like(gx, dtype=bool)
    n = len(pts)
    for i in range(n):
        x1, y1 = xs[i], ys[i]
        x2, y2 = xs[(i + 1) % n], ys[(i + 1) % n]
        inside ^= ((y1 > gy) != (y2 > gy)) & (gx < (x2 - x1) * (gy - y1) / ((y2 - y1) + 1e-12) + x1)
    mask[r_min:r_max + 1, c_min:c_max + 1] |= inside


def _box_mean_2d(arr: np.ndarray, radius: int) -> np.ndarray:
    k = 2 * radius + 1
    p = np.pad(arr.astype(np.float32), radius, mode="edge")
    cs = np.cumsum(p, axis=0, dtype=np.float64)
    cs = np.pad(cs, ((1, 0), (0, 0)), mode="constant")
    v = cs[k:, :] - cs[:-k, :]
    cs2 = np.cumsum(v, axis=1, dtype=np.float64)
    cs2 = np.pad(cs2, ((0, 0), (1, 0)), mode="constant")
    res = (cs2[:, k:] - cs2[:, :-k]) / (k * k)
    return res.astype(np.float32)


def clean_vehicles_from_aerial(
    img: Image.Image,
    building_mask_1m: np.ndarray,
    chm_1m: np.ndarray,
    primary_lines: list[list[tuple[float, float]]],
    service_lines: list[list[tuple[float, float]]],
    parking_polys: list[list[tuple[float, float]]],
) -> Image.Image:
    arr = np.array(img, dtype=np.float32)
    H, W, _ = arr.shape  # 4000 x 3600

    # Upsample 1m exclusions (buildings + tall tree canopy > 4.8m) to 10 px/m
    b_img = Image.fromarray((building_mask_1m.astype(np.uint8) * 255)).resize((W, H), Image.Resampling.NEAREST)
    t_img = Image.fromarray(((chm_1m > 4.8).astype(np.uint8) * 255)).resize((W, H), Image.Resampling.NEAREST)
    excl = (np.array(b_img) > 127) | (np.array(t_img) > 127)

    tarmac_mask = np.zeros((H, W), dtype=bool)
    courtyard_mask = np.zeros((H, W), dtype=bool)

    for seg in primary_lines:
        _draw_thick_line_mask(tarmac_mask, seg, 4.6)
    for seg in service_lines:
        _draw_thick_line_mask(courtyard_mask, seg, 2.8)
    for poly in parking_polys:
        _rasterize_poly_10x(courtyard_mask, poly)

    # Known site parking bays: west car-park bay, Georgian Mill apron, south courtyard bay
    _rasterize_poly_10x(courtyard_mask, [(-82.0, -138.0), (-60.0, -138.0), (-60.0, -108.0), (-82.0, -108.0)])
    _rasterize_poly_10x(courtyard_mask, [(-75.0, -88.0), (-50.0, -88.0), (-50.0, -68.0), (-75.0, -68.0)])
    _rasterize_poly_10x(courtyard_mask, [(-12.0, -62.0), (10.0, -62.0), (10.0, -40.0), (-12.0, -40.0)])

    r = arr[:, :, 0]
    g = arr[:, :, 1]
    b = arr[:, :, 2]
    is_green = (g > r * 1.03) & (g > b * 1.04) & (g > 45.0)

    tarmac_mask &= (~excl) & (~is_green)
    courtyard_mask &= (~excl) & (~tarmac_mask) & (~is_green)

    lum = 0.299 * r + 0.587 * g + 0.114 * b
    sat = np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b)

    # 5x5 local average ignores thin 15cm white road lines while catching solid car bodies
    lum5 = _box_mean_2d(lum, 2)
    sat5 = _box_mean_2d(sat, 2)
    local_lum = _box_mean_2d(lum, 16)

    car_tarmac = tarmac_mask & ((sat5 > 22.0) | (lum5 > 162.0) | ((lum5 < 46.0) & (local_lum > 76.0)))
    car_court = courtyard_mask & ((sat5 > 26.0) | (lum5 > 192.0) | ((lum5 < 56.0) & (local_lum > 88.0)))
    car_raw = car_tarmac | car_court
    car_dil = dilate_mask(car_raw, 6) & (tarmac_mask | courtyard_mask)

    out = arr.copy()
    rng = np.random.default_rng(2026)

    for zone_mask in (tarmac_mask, courtyard_mask):
        clean_zone = zone_mask & (~car_dil)
        replace_zone = zone_mask & car_dil
        if not np.any(replace_zone) or not np.any(clean_zone):
            continue
        fallback = np.median(arr[clean_zone], axis=0)
        w_sum = _box_mean_2d(clean_zone.astype(np.float32), 20)
        bg = np.zeros_like(arr)
        for ch in range(3):
            c_sum = _box_mean_2d(arr[:, :, ch] * clean_zone.astype(np.float32), 20)
            bg[:, :, ch] = np.where(w_sum > 0.03, c_sum / np.maximum(w_sum, 1e-4), fallback[ch])
        noise = rng.normal(0.0, 3.8, size=(H, W, 1)).astype(np.float32)
        filled = np.clip(bg + noise, 0.0, 255.0)
        alpha = _box_mean_2d(replace_zone.astype(np.float32), 2)[..., None]
        alpha = np.where(replace_zone[..., None], np.clip(alpha * 1.4, 0.4, 1.0), 0.0)
        out = out * (1.0 - alpha) + filled * alpha

    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), mode="RGB")


# ---------------------------------------------------------------------------
# Main pipeline
# ---------------------------------------------------------------------------
def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    print("=== Dunkirk Mills 3D Data Pipeline ===")
    print(f"Calibration offset at GL5 5HH: dE={_CAL_DE:+.2f}m, dN={_CAL_DN:+.2f}m")

    # 1. LiDAR DTM & First-Return DSM
    dtm_raw = fetch_lidar_raster(
        "13787b9a-26a4-4775-8523-806d13af58fc__Lidar_Composite_Elevation_DTM_1m",
        "lidar-composite-digital-terrain-model-dtm-1m",
    )
    dsm_raw = fetch_lidar_raster(
        "df4e3ec3-315e-48aa-aaaf-b5ae74d7b2bb__Lidar_Composite_Elevation_FZ_DSM_1m",
        "lidar-composite-digital-surface-model-first-return-dsm-1m",
    )
    chm = np.maximum(0.0, dsm_raw - dtm_raw)
    dtm = smooth_terrain(dtm_raw, passes=1)

    # 2. Fetch Aerial imagery (z=19, saved after OSM vehicle cleanup)
    aerial_w, aerial_h, aerial_img = fetch_aerial_imagery(OUT_DIR / "aerial.jpg")

    # 3. Fetch OpenStreetMap features
    lat_sw, lon_sw = osgb36_to_wgs84(E_MIN - 35, N_MIN - 35)
    lat_ne, lon_ne = osgb36_to_wgs84(E_MAX + 35, N_MAX + 35)
    osm_url = f"https://api.openstreetmap.org/api/0.6/map.json?bbox={lon_sw:.6f},{lat_sw:.6f},{lon_ne:.6f},{lat_ne:.6f}"
    print("  Fetching OpenStreetMap features ...")
    osm = requests.get(osm_url, headers=HEADERS, timeout=30).json()
    nodes_ll: dict[int, tuple[float, float]] = {}
    nodes_xz: dict[int, tuple[float, float]] = {}
    osm_trees: list[tuple[float, float]] = []
    sluice_gates: list[dict[str, Any]] = []
    museum_pos: tuple[float, float] | None = None

    for el in osm["elements"]:
        if el["type"] == "node":
            xz = latlon_to_xz(el["lat"], el["lon"])
            nodes_ll[el["id"]] = (el["lat"], el["lon"])
            nodes_xz[el["id"]] = xz
            tags = el.get("tags", {})
            if tags.get("natural") == "tree":
                osm_trees.append(xz)
            if tags.get("waterway") == "sluice_gate":
                sluice_gates.append({"x": round(xz[0], 2), "z": round(xz[1], 2)})
            if "Dunkirk Mill Museum" in tags.get("name", ""):
                museum_pos = xz

    # Find Mill Pond polygon early so we can level its water surface cleanly in DTM
    pond_poly: list[tuple[float, float]] = []
    for el in osm["elements"]:
        if el["type"] == "way" and el["id"] == 276289270:
            pond_poly = [nodes_xz[nid] for nid in el["nodes"] if nid in nodes_xz]
            break

    base_datum = float(math.floor(float(dtm.min())))
    pond_water_y = 5.0
    pond_mask = np.zeros((GRID_ROWS, GRID_COLS), dtype=bool)
    if len(pond_poly) >= 3:
        pr, pc, _ = rasterize_polygon(pond_poly)
        if len(pr) > 0:
            pond_mask[pr, pc] = True
            shore = dilate_mask(pond_mask, 2) & (~pond_mask)
            shore_elev = float(np.median(dtm[shore])) if np.any(shore) else float(np.median(dtm[pond_mask]))
            pond_water_y = round(shore_elev - base_datum - 0.12, 2)
            # Carve pond basin slightly below water surface
            dtm[pond_mask] = shore_elev - 0.55

    # Write binary DTM (heights above base_datum)
    dtm_rel = (dtm - base_datum).astype(np.float32)
    dtm_path = OUT_DIR / "dtm.bin"
    with open(dtm_path, "wb") as f:
        f.write(dtm_rel.tobytes(order="C"))
    print(f"  Saved dtm.bin ({dtm_rel.shape}, baseDatum={base_datum:.1f}m, range={dtm_rel.min():.2f}..{dtm_rel.max():.2f}m)")

    # 4. Extract Buildings, Water, Gardens, Walls, Hedges, Masks
    buildings_out: list[dict[str, Any]] = []
    building_mask = np.zeros((GRID_ROWS, GRID_COLS), dtype=bool)
    tennis_mask = np.zeros((GRID_ROWS, GRID_COLS), dtype=bool)
    road_mask = np.zeros((GRID_ROWS, GRID_COLS), dtype=bool)

    gardens_out: list[dict[str, Any]] = []
    stream_segments: list[list[dict[str, float]]] = []
    walls_out: list[list[dict[str, float]]] = []
    hedges_out: list[list[dict[str, float]]] = []
    primary_lines: list[list[tuple[float, float]]] = []
    service_lines: list[list[tuple[float, float]]] = []
    parking_polys: list[list[tuple[float, float]]] = []
    primary_node_seqs: list[list[int]] = []
    tennis_court: dict[str, Any] | None = None

    half_w = WIDTH_M * 0.5 - 4.0
    half_d = DEPTH_M * 0.5 - 4.0

    for el in osm["elements"]:
        if el["type"] != "way" or "tags" not in el:
            continue
        tags = el["tags"]
        wid = el["id"]
        pts = [nodes_xz[nid] for nid in el["nodes"] if nid in nodes_xz]
        if len(pts) < 2:
            continue

        # Road mask & lines for vehicle cleanup + A46 traffic
        if tags.get("highway") in ("primary", "residential", "unclassified", "service"):
            if tags.get("highway") == "primary":
                primary_lines.append(pts)
                primary_node_seqs.append(list(el["nodes"]))
            else:
                service_lines.append(pts)
            for i in range(len(pts) - 1):
                x1, z1 = pts[i]
                x2, z2 = pts[i + 1]
                steps = max(2, int(math.hypot(x2 - x1, z2 - z1) * 1.5))
                for s in range(steps + 1):
                    t = s / steps
                    px = x1 + (x2 - x1) * t
                    pz = z1 + (z2 - z1) * t
                    c = int(round(px - (E_MIN - E0)))
                    r = int(round(pz - (-(N_MAX - N0))))
                    if 0 <= r < GRID_ROWS and 0 <= c < GRID_COLS:
                        road_mask[r, c] = True

        if tags.get("amenity") == "parking":
            poly_p = pts[:-1] if len(pts) > 2 and pts[0] == pts[-1] else pts
            if len(poly_p) >= 3:
                parking_polys.append(poly_p)

        # Buildings
        if tags.get("building"):
            poly = pts[:-1] if len(pts) > 2 and pts[0] == pts[-1] else pts
            if len(poly) < 3:
                continue
            cx_avg = sum(p[0] for p in poly) / len(poly)
            cz_avg = sum(p[1] for p in poly) / len(poly)
            if abs(cx_avg) > half_w or abs(cz_avg) > half_d:
                continue

            rr, cc, _ = rasterize_polygon(poly)
            if len(rr) > 0:
                building_mask[rr, cc] = True
                g_min = float(np.min(dtm_rel[rr, cc]))
                g_med = float(np.median(dtm_rel[rr, cc]))
                g_max = float(np.max(dtm_rel[rr, cc]))
                h_p92 = float(np.percentile(chm[rr, cc], 92))
                h_p55 = float(np.percentile(chm[rr, cc], 55))
            else:
                g_med = sample_grid(dtm_rel, cx_avg, cz_avg)
                g_min = g_med
                g_max = g_med
                h_p92 = sample_grid(chm, cx_avg, cz_avg)
                h_p55 = h_p92

            area = polygon_area(poly)
            name = tags.get("name") or tags.get("addr:housename") or ""

            if wid == 1105163846:
                role = "mill_main"
                wings = decompose_rectilinear_wings(poly, dtm, chm, base_datum, min_eave=10.5, max_eave=16.5)
                # Ensure the primary long mill block reads as 4-5 storeys
                if wings:
                    longest = max(wings, key=lambda w: w["length"] * w["width"])
                    if longest["eaveH"] < 12.8:
                        longest["eaveH"] = 13.4
                        longest["ridgeH"] = 17.2
                        longest["storeys"] = 4
                cx, cz, length, width, angle = oriented_bbox(poly)
                eave_h = max((w["eaveH"] for w in wings), default=13.4)
                ridge_h = max((w["ridgeH"] for w in wings), default=17.2)
                storeys = 4
            elif wid == 1105163837:
                role = "mill_georgian"
                cx, cz, length, width, angle = oriented_bbox(poly)
                # Tagged building:levels=5 in OSM
                eave_h = max(13.8, min(16.8, h_p55 if h_p55 > 11.0 else 14.5))
                ridge_h = max(eave_h + 3.2, min(20.5, h_p92 if h_p92 > eave_h + 1.5 else eave_h + 3.8))
                storeys = 5
                wings = [{
                    "cx": round(cx, 2), "cz": round(cz, 2),
                    "length": round(length, 2), "width": round(width, 2),
                    "angle": round(angle, 5), "baseY": round(g_med, 2),
                    "eaveH": round(eave_h, 2), "ridgeH": round(ridge_h, 2), "storeys": storeys,
                }]
            elif wid == 1105163838:
                role = "historic_house"
                wings = decompose_rectilinear_wings(poly, dtm, chm, base_datum, min_eave=5.6, max_eave=9.5)
                cx, cz, length, width, angle = oriented_bbox(poly)
                eave_h = max((w["eaveH"] for w in wings), default=6.8)
                ridge_h = max((w["ridgeH"] for w in wings), default=9.6)
                storeys = 2
            elif wid == 1123738153:
                role = "historic_house"
                cx, cz, length, width, angle = oriented_bbox(poly)
                eave_h = max(4.2, min(7.0, h_p55 if h_p55 > 3.5 else 5.2))
                ridge_h = eave_h + 2.4
                storeys = 2
                wings = [{
                    "cx": round(cx, 2), "cz": round(cz, 2),
                    "length": round(length, 2), "width": round(width, 2),
                    "angle": round(angle, 5), "baseY": round(g_med, 2),
                    "eaveH": round(eave_h, 2), "ridgeH": round(ridge_h, 2), "storeys": storeys,
                }]
            elif wid in (1123738154, 1123738155):
                role = "cottage"
                cx, cz, length, width, angle = oriented_bbox(poly)
                eave_h = max(5.0, min(7.2, h_p55 if h_p55 > 4.0 else 5.6))
                ridge_h = eave_h + 2.5
                storeys = 2
                wings = [{
                    "cx": round(cx, 2), "cz": round(cz, 2),
                    "length": round(length, 2), "width": round(width, 2),
                    "angle": round(angle, 5), "baseY": round(g_med, 2),
                    "eaveH": round(eave_h, 2), "ridgeH": round(ridge_h, 2), "storeys": storeys,
                }]
            elif tags.get("building") == "garage" or tags.get("amenity") == "waste_disposal" or area < 38.0:
                role = "outbuilding"
                cx, cz, length, width, angle = oriented_bbox(poly)
                eave_h = max(2.4, min(3.8, h_p55 if 2.2 < h_p55 < 4.5 else 2.9))
                ridge_h = eave_h + min(1.4, width * 0.25)
                storeys = 1
                wings = [{
                    "cx": round(cx, 2), "cz": round(cz, 2),
                    "length": round(length, 2), "width": round(width, 2),
                    "angle": round(angle, 5), "baseY": round(g_med, 2),
                    "eaveH": round(eave_h, 2), "ridgeH": round(ridge_h, 2), "storeys": storeys,
                }]
            else:
                role = "house"
                cx, cz, length, width, angle = oriented_bbox(poly)
                eave_h = max(4.8, min(8.2, h_p55 if 4.0 < h_p55 < 9.5 else 5.8))
                ridge_h = max(eave_h + 2.0, min(eave_h + 3.8, h_p92 if h_p92 > eave_h + 1.2 else eave_h + 2.6))
                storeys = max(1, min(3, round(eave_h / 2.8)))
                wings = [{
                    "cx": round(cx, 2), "cz": round(cz, 2),
                    "length": round(length, 2), "width": round(width, 2),
                    "angle": round(angle, 5), "baseY": round(g_med, 2),
                    "eaveH": round(eave_h, 2), "ridgeH": round(ridge_h, 2), "storeys": storeys,
                }]

            buildings_out.append({
                "id": wid,
                "name": name,
                "role": role,
                "footprint": [[round(p[0], 2), round(p[1], 2)] for p in poly],
                "groundMin": round(g_min, 2),
                "groundMedian": round(g_med, 2),
                "groundMax": round(g_max, 2),
                "eaveH": round(eave_h, 2),
                "ridgeH": round(ridge_h, 2),
                "storeys": storeys,
                "wings": wings,
            })

        # Tennis court
        elif tags.get("leisure") == "pitch" and tags.get("sport") == "tennis":
            poly = pts[:-1] if len(pts) > 2 and pts[0] == pts[-1] else pts
            rr, cc, _ = rasterize_polygon(poly)
            if len(rr) > 0:
                tennis_mask[rr, cc] = True
                ty = float(np.median(dtm_rel[rr, cc]))
            else:
                ty = sample_grid(dtm_rel, poly[0][0], poly[0][1])
            cx, cz, length, width, angle = oriented_bbox(poly)
            tennis_court = {
                "cx": round(cx, 2),
                "cz": round(cz, 2),
                "length": round(length, 2),
                "width": round(width, 2),
                "angle": round(angle, 5),
                "y": round(ty, 2),
            }

        # Gardens & flowerbeds & grass lawns
        elif tags.get("leisure") == "garden" or tags.get("landuse") in ("flowerbed", "grass"):
            poly = pts[:-1] if len(pts) > 2 and pts[0] == pts[-1] else pts
            if len(poly) >= 3:
                cx_avg = sum(p[0] for p in poly) / len(poly)
                cz_avg = sum(p[1] for p in poly) / len(poly)
                if abs(cx_avg) <= WIDTH_M * 0.55 and abs(cz_avg) <= DEPTH_M * 0.55:
                    kind = "garden" if tags.get("leisure") == "garden" else tags.get("landuse")
                    gardens_out.append({
                        "id": wid,
                        "kind": kind,
                        "points": [[round(p[0], 2), round(p[1], 2), round(sample_grid(dtm_rel, p[0], p[1]), 2)] for p in poly],
                    })

        # Open Nailsworth Stream segments (exclude culverted underground runs)
        elif tags.get("waterway") == "stream" and tags.get("tunnel") != "culvert" and tags.get("layer") != "-1":
            seg = []
            for px, pz in pts:
                if abs(px) <= WIDTH_M * 0.52 and abs(pz) <= DEPTH_M * 0.52:
                    seg.append({"x": round(px, 2), "y": round(sample_grid(dtm_rel, px, pz), 2), "z": round(pz, 2)})
            if len(seg) >= 2:
                stream_segments.append(seg)

        # Stone walls & hedges
        elif tags.get("barrier") == "wall":
            seg = [
                {"x": round(px, 2), "y": round(sample_grid(dtm_rel, px, pz), 2), "z": round(pz, 2)}
                for px, pz in pts
                if abs(px) <= WIDTH_M * 0.5 and abs(pz) <= DEPTH_M * 0.5
            ]
            if len(seg) >= 2:
                walls_out.append(seg)
        elif tags.get("barrier") == "hedge":
            seg = [
                {"x": round(px, 2), "y": round(sample_grid(dtm_rel, px, pz), 2), "z": round(pz, 2)}
                for px, pz in pts
                if abs(px) <= WIDTH_M * 0.5 and abs(pz) <= DEPTH_M * 0.5
            ]
            if len(seg) >= 2:
                hedges_out.append(seg)

    # 4b. Remove static vehicles from aerial.jpg using OSM roads/parking & save clean aerial
    print("  Removing parked/static vehicles from aerial imagery ...")
    aerial_img = clean_vehicles_from_aerial(
        aerial_img, building_mask, chm, primary_lines, service_lines, parking_polys
    )
    aerial_img.save(OUT_DIR / "aerial.jpg", format="JPEG", quality=90, optimize=True)
    aerial_1m = np.array(
        aerial_img.resize((GRID_COLS, GRID_ROWS), Image.Resampling.BILINEAR),
        dtype=np.uint8,
    )
    print(f"  Saved clean aerial.jpg ({aerial_w}x{aerial_h})")

    # Stitch continuous A46 mainRoad polyline (South -> North, resampled every ~4m)
    main_road_out: list[list[float]] = []
    if primary_node_seqs:
        # Stitch chains sharing endpoints
        chains = [list(seq) for seq in primary_node_seqs]
        merged = True
        while merged and len(chains) > 1:
            merged = False
            for i in range(len(chains)):
                for j in range(len(chains)):
                    if i == j:
                        continue
                    if chains[i][-1] == chains[j][0]:
                        chains[i] = chains[i] + chains[j][1:]
                        chains.pop(j)
                        merged = True
                        break
                    if chains[i][-1] == chains[j][-1]:
                        chains[i] = chains[i] + list(reversed(chains[j][:-1]))
                        chains.pop(j)
                        merged = True
                        break
                if merged:
                    break
        longest_chain = max(chains, key=len)
        raw_pts = [nodes_xz[nid] for nid in longest_chain if nid in nodes_xz]
        if raw_pts and raw_pts[0][1] < raw_pts[-1][1]:
            raw_pts.reverse()  # Ensure South (+Z) -> North (-Z)
        # Clip segments to scene interior & resample every ~4m
        dense_pts: list[tuple[float, float]] = []
        for i in range(len(raw_pts) - 1):
            x1, z1 = raw_pts[i]
            x2, z2 = raw_pts[i + 1]
            seg_l = math.hypot(x2 - x1, z2 - z1)
            steps = max(1, int(math.ceil(seg_l / 4.0)))
            for s in range(steps):
                t = s / steps
                px, pz = x1 + (x2 - x1) * t, z1 + (z2 - z1) * t
                if abs(px) <= WIDTH_M * 0.52 and abs(pz) <= DEPTH_M * 0.52:
                    dense_pts.append((px, pz))
        if raw_pts:
            lx, lz = raw_pts[-1]
            if abs(lx) <= WIDTH_M * 0.52 and abs(lz) <= DEPTH_M * 0.52:
                dense_pts.append((lx, lz))
        main_road_out = [[round(p[0], 2), round(p[1], 2)] for p in dense_pts]

    # 5. Real LiDAR-driven Tree Detection (CHM = DSM - DTM)
    excl_mask = (
        dilate_mask(building_mask, 3)
        | dilate_mask(pond_mask, 1)
        | dilate_mask(tennis_mask, 2)
        | dilate_mask(road_mask, 4)
    )
    # Border 4m margin so trees don't overhang the architectural diorama plinth edge
    border = np.zeros_like(excl_mask)
    border[:5, :] = True
    border[-5:, :] = True
    border[:, :5] = True
    border[:, -5:] = True
    excl_mask |= border

    # Identify garden polygons for zone tagging
    garden_polys = [
        [(p[0], p[1]) for p in g["points"]]
        for g in gardens_out
        if g["kind"] in ("garden", "flowerbed")
    ]

    def dist_to_water(x: float, z: float) -> float:
        best = 999.0
        for px, pz in pond_poly:
            d = math.hypot(x - px, z - pz)
            if d < best:
                best = d
        for seg in stream_segments:
            for pt in seg:
                d = math.hypot(x - pt["x"], z - pt["z"])
                if d < best:
                    best = d
        return best

    mill_bldg = next((b for b in buildings_out if b["id"] == 1105163846), None)
    if mill_bldg and mill_bldg["wings"]:
        mill_cx = sum(w["cx"] for w in mill_bldg["wings"]) / len(mill_bldg["wings"])
        mill_cz = sum(w["cz"] for w in mill_bldg["wings"]) / len(mill_bldg["wings"])
    else:
        mill_cx, mill_cz = -13.0, -95.0

    def dist_to_mill(x: float, z: float) -> float:
        return math.hypot(x - mill_cx, z - mill_cz)

    work_chm = chm.copy()
    work_chm[excl_mask] = 0.0

    trees_out: list[dict[str, Any]] = []
    # Iterative non-max suppression on LiDAR canopy height model
    max_trees = 650
    for _ in range(max_trees):
        idx = int(np.argmax(work_chm))
        r, c = divmod(idx, GRID_COLS)
        h = float(work_chm[r, c])
        if h < 2.8:
            break

        tx = float(c + (E_MIN - E0))
        tz = float(r + (-(N_MAX - N0)))
        ty = float(dtm_rel[r, c])
        crown_r = max(1.8, min(6.5, h * 0.28))

        # Suppress nearby pixels proportional to tree crown size
        supp_r = max(3.6, h * 0.34)
        r0 = max(0, int(math.floor(r - supp_r)))
        r1 = min(GRID_ROWS, int(math.ceil(r + supp_r)) + 1)
        c0 = max(0, int(math.floor(c - supp_r)))
        c1 = min(GRID_COLS, int(math.ceil(c + supp_r)) + 1)
        rr_sub, cc_sub = np.ogrid[r0:r1, c0:c1]
        circle = ((rr_sub - r) ** 2 + (cc_sub - c) ** 2) <= (supp_r * supp_r)
        work_chm[r0:r1, c0:c1][circle] = 0.0

        in_garden = any(point_in_poly(tx, tz, gp) for gp in garden_polys)
        d_water = dist_to_water(tx, tz)
        if d_water < 14.0:
            zone = "waterside"
        elif in_garden or dist_to_mill(tx, tz) < 38.0:
            zone = "garden"
        else:
            zone = "woodland"

        # Deterministic species choice based on zone + position hash
        hsh = abs(math.sin(tx * 12.9898 + tz * 78.233) * 43758.5453) % 1.0
        if zone == "waterside":
            species = "willow" if hsh < 0.72 else "birch"
        elif zone == "garden":
            if hsh < 0.35:
                species = "birch"
            elif hsh < 0.65:
                species = "oak"
            else:
                species = "conifer"
        else:
            if hsh < 0.56:
                species = "oak"
            elif hsh < 0.80:
                species = "birch"
            elif hsh < 0.90:
                species = "conifer"
            else:
                species = "willow"

        trees_out.append({
            "x": round(tx, 2),
            "y": round(ty, 2),
            "z": round(tz, 2),
            "height": round(min(26.0, h), 2),
            "radius": round(crown_r, 2),
            "zone": zone,
            "species": species,
        })

    # Include any explicit OSM natural=tree nodes not already covered
    for tx, tz in osm_trees:
        if abs(tx) > half_w or abs(tz) > half_d:
            continue
        if any(math.hypot(tx - t["x"], tz - t["z"]) < 3.2 for t in trees_out):
            continue
        ty = sample_grid(dtm_rel, tx, tz)
        trees_out.append({
            "x": round(tx, 2), "y": round(ty, 2), "z": round(tz, 2),
            "height": 7.5, "radius": 2.6, "zone": "garden", "species": "oak",
        })

    # Add curated ornamental low shrubs/trees (1.8-3.4m) inside leisure=garden where CHM indicates low planting
    for gp in garden_polys:
        rr, cc, _ = rasterize_polygon(gp)
        if len(rr) == 0:
            continue
        for k in range(0, len(rr), 18):
            r, c = int(rr[k]), int(cc[k])
            if excl_mask[r, c]:
                continue
            h_local = float(chm[r, c])
            if 0.9 <= h_local < 2.8:
                tx = float(c + (E_MIN - E0))
                tz = float(r + (-(N_MAX - N0)))
                if any(math.hypot(tx - t["x"], tz - t["z"]) < 3.2 for t in trees_out):
                    continue
                trees_out.append({
                    "x": round(tx, 2),
                    "y": round(float(dtm_rel[r, c]), 2),
                    "z": round(tz, 2),
                    "height": round(max(2.0, h_local + 0.6), 2),
                    "radius": 1.35,
                    "zone": "garden",
                    "species": "birch",
                })

    # Synthesize Cotswold dry-stone garden walls along garden boundary segments not touching buildings
    if not walls_out:
        bldg_dil2 = dilate_mask(building_mask, 2)
        for g in gardens_out:
            if g["kind"] != "garden" or len(g["points"]) < 4:
                continue
            pts_g = g["points"]
            cur_seg: list[dict[str, float]] = []
            for idx_g in range(len(pts_g)):
                p1 = pts_g[idx_g]
                p2 = pts_g[(idx_g + 1) % len(pts_g)]
                mx, mz = 0.5 * (p1[0] + p2[0]), 0.5 * (p1[1] + p2[1])
                rc = int(round(mz - (-(N_MAX - N0))))
                cc = int(round(mx - (E_MIN - E0)))
                near_bldg = 0 <= rc < GRID_ROWS and 0 <= cc < GRID_COLS and bldg_dil2[rc, cc]
                if not near_bldg:
                    if not cur_seg:
                        cur_seg.append({"x": p1[0], "y": p1[2], "z": p1[1]})
                    cur_seg.append({"x": p2[0], "y": p2[2], "z": p2[1]})
                else:
                    if len(cur_seg) >= 2:
                        walls_out.append(cur_seg)
                    cur_seg = []
            if len(cur_seg) >= 2:
                walls_out.append(cur_seg)

    # 5b. Real LiDAR-driven Bushes & Hedges (0.7 <= chm < 2.85)
    tree_trunk_mask = np.zeros((GRID_ROWS, GRID_COLS), dtype=bool)
    for t in trees_out:
        tc = int(round(t["x"] - (E_MIN - E0)))
        tr = int(round(t["z"] - (-(N_MAX - N0))))
        for dr in range(-2, 3):
            for dc in range(-2, 3):
                if dr * dr + dc * dc <= 4 and 0 <= tr + dr < GRID_ROWS and 0 <= tc + dc < GRID_COLS:
                    tree_trunk_mask[tr + dr, tc + dc] = True

    work_bush = chm.copy()
    work_bush[excl_mask | tree_trunk_mask] = 0.0
    work_bush[(work_bush < 0.7) | (work_bush >= 2.85)] = 0.0

    bushes_out: list[dict[str, Any]] = []
    # Build priority map: favor gardens, mill vicinity, and pond/stream edges
    rr_idx, cc_idx = np.ogrid[0:GRID_ROWS, 0:GRID_COLS]
    gx_grid = cc_idx + (E_MIN - E0)
    gz_grid = rr_idx + (-(N_MAX - N0))
    dist_mill_grid = np.hypot(gx_grid - mill_cx, gz_grid - mill_cz)
    near_priority = dist_mill_grid < 82.0

    for pass_idx, (mask_filter, supp_r, max_add) in enumerate([
        (near_priority, 2.1, 230),
        (~near_priority, 2.8, 190),
    ]):
        pass_arr = np.where(mask_filter, work_bush, 0.0)
        for _ in range(max_add):
            idx = int(np.argmax(pass_arr))
            r, c = divmod(idx, GRID_COLS)
            h = float(pass_arr[r, c])
            if h < 0.7:
                break
            bx = float(c + (E_MIN - E0))
            bz = float(r + (-(N_MAX - N0)))
            by = float(dtm_rel[r, c])
            r0 = max(0, int(math.floor(r - supp_r)))
            r1 = min(GRID_ROWS, int(math.ceil(r + supp_r)) + 1)
            c0 = max(0, int(math.floor(c - supp_r)))
            c1 = min(GRID_COLS, int(math.ceil(c + supp_r)) + 1)
            rr_s, cc_s = np.ogrid[r0:r1, c0:c1]
            circle = ((rr_s - r) ** 2 + (cc_s - c) ** 2) <= (supp_r * supp_r)
            pass_arr[r0:r1, c0:c1][circle] = 0.0
            work_bush[r0:r1, c0:c1][circle] = 0.0

            in_g = any(point_in_poly(bx, bz, gp) for gp in garden_polys)
            dw = dist_to_water(bx, bz)
            hsh = abs(math.sin(bx * 17.13 + bz * 43.71) * 9317.3) % 1.0
            if in_g:
                kind = "flowering" if hsh < 0.55 else "garden"
            elif dw < 14.0:
                kind = "waterside"
            elif dist_to_mill(bx, bz) < 60.0:
                kind = "flowering" if hsh < 0.35 else ("hedge" if hsh < 0.72 else "garden")
            else:
                kind = "hedge" if hsh < 0.45 else "garden"

            bushes_out.append({
                "x": round(bx, 2),
                "y": round(by, 2),
                "z": round(bz, 2),
                "height": round(max(0.85, min(2.7, h * 0.95)), 2),
                "radius": round(max(0.9, min(2.3, 0.75 + h * 0.52)), 2),
                "kind": kind,
            })

    # Curate flowering border shrubs along garden walls & formal garden boundary
    for seg in walls_out:
        for i in range(len(seg) - 1):
            a, b = seg[i], seg[i + 1]
            seg_l = math.hypot(b["x"] - a["x"], b["z"] - a["z"])
            steps = max(1, int(seg_l / 3.8))
            for s in range(steps):
                t = (s + 0.5) / steps
                bx = a["x"] + (b["x"] - a["x"]) * t + (math.sin(s * 5.3 + i) * 0.85)
                bz = a["z"] + (b["z"] - a["z"]) * t + (math.cos(s * 7.1 + i) * 0.85)
                rc = int(round(bz - (-(N_MAX - N0))))
                cc = int(round(bx - (E_MIN - E0)))
                if not (0 <= rc < GRID_ROWS and 0 <= cc < GRID_COLS) or excl_mask[rc, cc]:
                    continue
                if any(math.hypot(bx - bs["x"], bz - bs["z"]) < 1.9 for bs in bushes_out):
                    continue
                bushes_out.append({
                    "x": round(bx, 2),
                    "y": round(float(dtm_rel[rc, cc]), 2),
                    "z": round(bz, 2),
                    "height": round(0.95 + (s % 3) * 0.25, 2),
                    "radius": round(0.95 + (s % 2) * 0.3, 2),
                    "kind": "flowering" if (s + i) % 2 == 0 else "garden",
                })

    # 5c. Verified Green Lawn & Meadow Grass Tuft Coordinates
    R_1m = aerial_1m[:, :, 0].astype(np.float32)
    G_1m = aerial_1m[:, :, 1].astype(np.float32)
    B_1m = aerial_1m[:, :, 2].astype(np.float32)
    green_mask = (G_1m > R_1m * 1.02) & (G_1m > B_1m * 1.05) & (G_1m > 42.0)

    # Also ensure formal mill garden interior counts as lawn
    garden_mask = np.zeros((GRID_ROWS, GRID_COLS), dtype=bool)
    for gp in garden_polys:
        gr, gc, _ = rasterize_polygon(gp)
        if len(gr) > 0:
            garden_mask[gr, gc] = True

    grass_mask = (green_mask | garden_mask) & (~excl_mask) & (chm < 1.25)
    grass_out: list[list[Any]] = []
    pond_cx = sum(p[0] for p in pond_poly) / max(1, len(pond_poly)) if pond_poly else 105.0
    pond_cz = sum(p[1] for p in pond_poly) / max(1, len(pond_poly)) if pond_poly else 110.0

    gr_rows, gr_cols = np.where(grass_mask)
    for r, c in zip(gr_rows.tolist(), gr_cols.tolist()):
        gx = float(c + (E_MIN - E0))
        gz = float(r + (-(N_MAX - N0)))
        in_g = bool(garden_mask[r, c])
        near_hero = in_g or math.hypot(gx - mill_cx, gz - mill_cz) < 95.0 or math.hypot(gx - pond_cx, gz - pond_cz) < 42.0
        hsh = abs(math.sin(gx * 12.9898 + gz * 78.233) * 43758.5453) % 1.0
        # ~3x higher tuft density in hero Mill & Gardens / Pond areas
        thresh = 0.24 if in_g else (0.14 if near_hero else 0.04)
        if hsh > thresh:
            continue
        tuft_count = 2 if in_g else 1
        for k in range(tuft_count):
            jh = abs(math.sin((gx + k * 3.1) * 41.2 + gz * 19.7) * 19341.7) % 1.0
            jh2 = abs(math.cos((gz + k * 2.7) * 37.9 - gx * 14.3) * 28173.1) % 1.0
            tx = gx + (jh - 0.5) * 0.85
            tz = gz + (jh2 - 0.5) * 0.85
            sc = round(0.75 + jh * 0.75, 2)
            zone_code = 0 if in_g else 1
            grass_out.append([round(tx, 2), round(tz, 2), sc, zone_code])
            if len(grass_out) >= 4600:
                break
        if len(grass_out) >= 4600:
            break

    # 6. Build 7 curated POIs anchored to real feature centers
    by_id = {b["id"]: b for b in buildings_out}

    def bldg_poi_pos(wid: int, fallback: tuple[float, float], prefer_south: bool = False) -> tuple[float, float, float]:
        b = by_id.get(wid)
        if b and b["wings"]:
            if prefer_south and len(b["wings"]) > 2:
                # Pick a prominent central/south wing rather than the northern museum wing
                sorted_w = sorted(b["wings"], key=lambda w: w["length"] * w["width"], reverse=True)
                main = sorted_w[1] if sorted_w[0]["cz"] < -120.0 else sorted_w[0]
            else:
                main = max(b["wings"], key=lambda w: w["length"] * w["width"])
            return main["cx"], main["baseY"] + main["ridgeH"] + 3.0, main["cz"]
        return fallback[0], sample_grid(dtm_rel, fallback[0], fallback[1]) + 8.0, fallback[1]

    dm_pos = bldg_poi_pos(1105163846, (-14.0, -95.0), prefer_south=True)
    gm_pos = bldg_poi_pos(1105163837, (-62.0, -67.0))
    gb_pos = bldg_poi_pos(1105163838, (-40.0, -81.0))

    # Museum & waterwheel anchor (north-east face of Dunkirk Mill near Nailsworth Stream)
    if museum_pos and abs(museum_pos[0]) < half_w and abs(museum_pos[1]) < half_d:
        mus_x, mus_z = museum_pos
    else:
        mus_x, mus_z = (-16.0, -133.0)
    # Place visible waterwheel on the stream-facing east side outside the mill footprint
    wheel_x, wheel_z = mus_x + 7.2, mus_z + 2.5
    mus_y = sample_grid(dtm_rel, mus_x, mus_z) + 12.0

    # Mill gardens center
    garden_pts = next((g["points"] for g in gardens_out if g["kind"] == "garden"), None)
    if garden_pts:
        gx = sum(p[0] for p in garden_pts) / len(garden_pts)
        gz = sum(p[1] for p in garden_pts) / len(garden_pts)
        gy = sample_grid(dtm_rel, gx, gz) + 4.5
    else:
        gx, gy, gz = (-26.0, 9.0, 120.0)

    # Mill Pond center
    if pond_poly:
        px_c = sum(p[0] for p in pond_poly) / len(pond_poly)
        pz_c = sum(p[1] for p in pond_poly) / len(pond_poly)
    else:
        px_c, pz_c = (105.0, 140.0)

    # Nailsworth Stream scenic midpoint near mill
    if stream_segments:
        mid_seg = stream_segments[0]
        sp = mid_seg[len(mid_seg) // 2]
        sx, sy, sz = sp["x"], sp["y"] + 4.0, sp["z"]
    else:
        sx, sy, sz = (12.0, 8.0, 75.0)

    pois = [
        {
            "id": "dunkirk-mill",
            "title": "Dunkirk Mill",
            "subtitle": "1798–1855 · Grade II* Listed Cloth Mill",
            "description": (
                "Rebuilt in 1798 by John Cooper as a five-storey Cotswold limestone woollen mill "
                "and expanded in 1818 by the Playne family. Sympathetically converted into residential "
                "apartments in the late 1980s while preserving its historic stonework and rooflines."
            ),
            "x": round(dm_pos[0], 2), "y": round(dm_pos[1], 2), "z": round(dm_pos[2], 2),
            "camOffset": [-58, 38, 62],
        },
        {
            "id": "georgian-mill",
            "title": "The Georgian Mill",
            "subtitle": "Five-Storey Historic Mill Block",
            "description": (
                "Standing prominently on the western side of the complex, this five-storey Cotswold stone "
                "range retains classic Georgian multi-pane mill fenestration overlooking the valley gardens."
            ),
            "x": round(gm_pos[0], 2), "y": round(gm_pos[1], 2), "z": round(gm_pos[2], 2),
            "camOffset": [-46, 26, 48],
        },
        {
            "id": "mill-museum",
            "title": "Dunkirk Mill Museum & Waterwheel",
            "subtitle": "Stroudwater Textile Trust",
            "description": (
                "Operated by the Stroudwater Textile Trust, preserving working historic textile-finishing "
                "machinery and the massive 1855 Ferrabee overshot iron waterwheel powered by Nailsworth Stream."
            ),
            "x": round(mus_x, 2), "y": round(mus_y, 2), "z": round(mus_z, 2),
            "camOffset": [38, 22, 42],
        },
        {
            "id": "mill-gardens",
            "title": "The Mill Gardens",
            "subtitle": "Sheltered Valley Lawns & Stone Walls",
            "description": (
                "Private residential gardens enclosed by Cotswold dry-stone walls, mature deciduous trees, "
                "hedgerows, and lawns sloping gently toward the Nailsworth valley floor."
            ),
            "x": round(gx, 2), "y": round(gy, 2), "z": round(gz, 2),
            "camOffset": [-44, 24, 48],
        },
        {
            "id": "mill-pond",
            "title": "Dunkirk Mill Pond",
            "subtitle": "Historic Millpond & Nature Reserve",
            "description": (
                "A tranquil historic millpond and wildlife reserve bordered by willows and woodland, "
                "originally engineered to regulate water flow to the mill wheels downstream."
            ),
            "x": round(px_c, 2), "y": round(pond_water_y + 3.5, 2), "z": round(pz_c, 2),
            "camOffset": [65, 26, 72],
        },
        {
            "id": "gables-counting-house",
            "title": "The Gables & Old Counting House",
            "subtitle": "Historic Estate Buildings",
            "description": (
                "Converted stone courtyard buildings flanking the western approach to the main mill, "
                "formerly housing administrative offices and mill residences."
            ),
            "x": round(gb_pos[0], 2), "y": round(gb_pos[1], 2), "z": round(gb_pos[2], 2),
            "camOffset": [-42, 22, -40],
        },
        {
            "id": "nailsworth-stream",
            "title": "Nailsworth Stream",
            "subtitle": "Valley Watercourse & Sluice Gates",
            "description": (
                "Winding north along the valley floor past Dunkirk Mill's historic sluices and leat, "
                "this fast-flowing Cotswold stream once powered dozens of Stroudwater cloth mills."
            ),
            "x": round(sx, 2), "y": round(sy, 2), "z": round(sz, 2),
            "camOffset": [48, 26, 40],
        },
    ]

    # Write site.json
    site_data = {
        "buildings": buildings_out,
        "pond": {
            "waterY": pond_water_y,
            "polygon": [[round(p[0], 2), round(p[1], 2)] for p in pond_poly],
        },
        "streams": stream_segments,
        "sluiceGates": sluice_gates,
        "gardens": gardens_out,
        "tennisCourt": tennis_court,
        "walls": walls_out,
        "hedges": hedges_out,
        "mainRoad": main_road_out,
        "trees": trees_out,
        "bushes": bushes_out,
        "grass": grass_out,
        "pois": pois,
        "waterwheel": {
            "x": round(wheel_x, 2),
            "y": round(sample_grid(dtm_rel, wheel_x, wheel_z), 2),
            "z": round(wheel_z, 2),
        },
    }
    with open(OUT_DIR / "site.json", "w", encoding="utf-8") as f:
        json.dump(site_data, f, separators=(",", ":"))

    metadata = {
        "name": "Dunkirk Mills, Inchbrook / Nailsworth",
        "postcode": "GL5 5HH",
        "widthM": WIDTH_M,
        "depthM": DEPTH_M,
        "gridCols": GRID_COLS,
        "gridRows": GRID_ROWS,
        "baseDatumM": base_datum,
        "minRelY": round(float(dtm_rel.min()), 2),
        "maxRelY": round(float(dtm_rel.max()), 2),
        "originE": E0,
        "originN": N0,
        "anchorLat": ANCHOR_LAT,
        "anchorLon": ANCHOR_LON,
        "aerialSize": [aerial_w, aerial_h],
        "counts": {
            "buildings": len(buildings_out),
            "trees": len(trees_out),
            "bushes": len(bushes_out),
            "grass": len(grass_out),
            "streams": len(stream_segments),
            "walls": len(walls_out),
            "hedges": len(hedges_out),
            "pois": len(pois),
        },
        "attribution": "DEFRA / Environment Agency 1m LiDAR (OGL v3.0) · OpenStreetMap · Esri World Imagery",
    }
    with open(OUT_DIR / "metadata.json", "w", encoding="utf-8") as f:
        json.dump(metadata, f, indent=2)

    print(f"  Buildings: {len(buildings_out)}")
    for b in buildings_out:
        if b["role"] in ("mill_main", "mill_georgian", "historic_house"):
            print(f"    - {b['name'] or b['id']} ({b['role']}): {len(b['wings'])} wing(s), eave={b['eaveH']}m, ridge={b['ridgeH']}m")
            for idx_w, w in enumerate(b["wings"]):
                print(f"        wing[{idx_w}]: {w['length']}x{w['width']}m @ ({w['cx']}, {w['cz']}), baseY={w['baseY']}m, eave={w['eaveH']}m, ridge={w['ridgeH']}m, storeys={w['storeys']}")
    print(f"  Trees: {len(trees_out)} | Bushes: {len(bushes_out)} | Grass tufts: {len(grass_out)} | Streams: {len(stream_segments)} | Walls: {len(walls_out)}")
    print("=== Done ===")


if __name__ == "__main__":
    main()
