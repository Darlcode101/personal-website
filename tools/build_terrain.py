"""Bake the K2 terrain used by the landing page.

    python3 -I tools/build_terrain.py <tiles-dir> assets/terrain [preview.png]

<tiles-dir> holds AWS Terrain Tiles (terrarium encoding, zoom 12) named
12_<x>_<y>.png for x 2916..2920, y 1608..1612: a ~40 km square around K2,
Broad Peak and Concordia. Source: https://registry.opendata.aws/terrain-tiles/

Writes to assets/terrain:
  k2-height.png  N x N heights packed as 16 bits (R = high byte, G = low byte)
                 in units of `unit` metres above `base`
  k2-shade.jpg   M x M baked lighting for the padded terrain (see below):
                 R = soft sun visibility, G = ambient occlusion, B = curvature
  k2-height.json sizes, scales, sun direction and landmarks (in data pixels)

The page pads the N x N data to M x M by mirroring it at the edges, then eases
the padding down to `low` near the outer border so the world has no cliff edge.
padHeights() here and in js/terrain.js must stay identical.
"""
import json
import math
import os
import sys

import numpy as np
from PIL import Image

TILES, OUT = sys.argv[1], sys.argv[2]
PREVIEW = sys.argv[3] if len(sys.argv) > 3 else None
Z, XS, YS = 12, range(2916, 2921), range(1608, 1613)
N, PAD, FADE, LOW = 1024, 256, 200, 4300.0
M = N + 2 * PAD
UNIT = 0.25
SUN_AZ, SUN_EL = 232.0, 13.0  # degrees: south-west, golden-hour sun lighting K2's south face

# --- stitch and resample the source tiles -----------------------------------
rows = []
for y in YS:
    row = []
    for x in XS:
        rgb = np.asarray(Image.open(os.path.join(TILES, f"{Z}_{x}_{y}.png")).convert("RGB"), dtype=np.float64)
        row.append(rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768)
    rows.append(np.hstack(row))
src = np.vstack(rows)

n = 2 ** Z
lat_mid = 35.85
mpp = 40075016.686 / n / 256 * math.cos(math.radians(lat_mid)) * src.shape[0] / N

img = Image.fromarray(src.astype(np.float32), mode="F").resize((N, N), Image.Resampling.LANCZOS)
hs = np.asarray(img, dtype=np.float64)


def despike(a, win=9, limit=250.0, rounds=3):
    """Replace void-fill pits and spikes with the median of their neighbourhood.
    The source fills SRTM voids on steep Karakoram faces with coarser data,
    which leaves holes hundreds of metres deep (one sits beside K2's summit)."""
    from numpy.lib.stride_tricks import sliding_window_view
    r = win // 2
    for _ in range(rounds):
        p = np.pad(a, r, mode="edge").astype(np.float32)
        med = np.empty_like(a)
        for y0 in range(0, a.shape[0], 128):
            block = sliding_window_view(p[y0:y0 + 128 + 2 * r], (win, win))
            med[y0:y0 + 128] = np.median(block, axis=(-1, -2))
        bad = np.abs(a - med) > limit
        if not bad.any():
            break
        a = np.where(bad, med, a)
    return a


hs = despike(hs)


def shift_min(a):
    """3x3 minimum (grey-scale erosion), edges padded with +inf."""
    p = np.pad(a, 1, mode="constant", constant_values=np.inf)
    out = a.copy()
    for dy in (0, 1, 2):
        for dx in (0, 1, 2):
            np.minimum(out, p[dy:dy + a.shape[0], dx:dx + a.shape[1]], out=out)
    return out


def fill_voids(a, depth=40.0, min_alt=5000.0, grow=2, iters=3000):
    """Rebuild closed pits on the mountains. Wider void-fill holes survive
    despike(): the worst is a 600 m deep basin on K2's south face, 1 km under
    the summit, that real rock can't hold. Find every closed depression
    (priority-flood style: fill from the map edge until nothing is lower than
    its spill point), keep the deep high-altitude ones, and replace them, plus
    a small margin, with a smooth harmonic surface stretched over their rim."""
    filled = np.full_like(a, np.inf)
    filled[0, :], filled[-1, :], filled[:, 0], filled[:, -1] = a[0, :], a[-1, :], a[:, 0], a[:, -1]
    for i in range(4000):
        nxt = np.maximum(a, shift_min(filled))
        if i % 25 == 0 and np.array_equal(nxt, filled):
            break
        filled = nxt
    pit = (filled - a > depth) & (filled > min_alt)
    for _ in range(grow):  # a margin: the rim of a void fill is unreliable too
        pit = shift_min(-pit.astype(np.float64)) < 0
    pit[[0, -1], :] = pit[:, [0, -1]] = False  # keep the frame fixed for the relaxation
    out = np.where(pit, filled, a)
    for _ in range(iters):  # Jacobi relaxation towards Laplace's equation
        avg = 0.25 * (np.roll(out, 1, 0) + np.roll(out, -1, 0) + np.roll(out, 1, 1) + np.roll(out, -1, 1))
        out[pit] = avg[pit]
    print(f"voids rebuilt: {pit.sum()} px, deepest {np.max(filled - a):.0f} m")
    return out


hs = fill_voids(hs)


def close_high(a, r=7, lo=6300.0, hi=7000.0):
    """Grey-scale closing (3x3 max r times, then 3x3 min r times) on the high
    faces. It leaves planes and ridges alone and fills scoops narrower than
    ~2r pixels: void fills that drain sideways, like the hollow left of K2's
    summit, which fill_voids() can't see because they aren't closed."""
    def shift_max(x):
        return -shift_min(-x)
    c = a.copy()
    for _ in range(r):
        c = shift_max(c)
    for _ in range(r):
        c = shift_min(c)
    t = np.clip((a - lo) / (hi - lo), 0, 1)
    w = t * t * (3 - 2 * t)
    print(f"closing on high faces: up to {np.max((c - a) * w):.0f} m filled")
    return a + (c - a) * w


def gaussian(a, sigma):
    """Separable Gaussian blur (edge-padded): takes the speckle out of the
    void-filled summit areas; the page's shader adds fine relief back."""
    r = int(3 * sigma + 0.5)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    p = np.pad(a, r, mode="edge")
    p = np.apply_along_axis(lambda v: np.convolve(v, k, mode="valid"), 1, p)
    return np.apply_along_axis(lambda v: np.convolve(v, k, mode="valid"), 0, p)


hs = close_high(hs)
hs = gaussian(hs, 0.6)
base = math.floor(hs.min() / 100) * 100
q = np.clip(np.round((hs - base) / UNIT), 0, 65535).astype(np.uint16)
os.makedirs(OUT, exist_ok=True)
rgb = np.zeros((N, N, 3), dtype=np.uint8)
rgb[..., 0], rgb[..., 1] = q >> 8, q & 255
Image.fromarray(rgb, "RGB").save(os.path.join(OUT, "k2-height.png"), optimize=True)
h = q.astype(np.float64) * UNIT + base   # exactly what the page decodes


# --- padding (mirror of padHeights in js/terrain.js) ------------------------
def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


idx = np.arange(M) - PAD
idx = np.where(idx < 0, -idx, idx)
idx = np.where(idx > N - 1, 2 * (N - 1) - idx, idx)
hp = h[np.ix_(idx, idx)]
edge = np.minimum(np.arange(M), M - 1 - np.arange(M))
w = smoothstep(0, FADE, np.minimum(edge[:, None], edge[None, :]))
hp = LOW + (hp - LOW) * w


def sample(r, c):
    """Bilinear height lookup at fractional (row, col), clamped to the grid."""
    r = np.clip(r, 0, M - 1.001)
    c = np.clip(c, 0, M - 1.001)
    r0, c0 = np.floor(r).astype(np.int32), np.floor(c).astype(np.int32)
    fr, fc = r - r0, c - c0
    top = hp[r0, c0] * (1 - fc) + hp[r0, c0 + 1] * fc
    bot = hp[r0 + 1, c0] * (1 - fc) + hp[r0 + 1, c0 + 1] * fc
    return top * (1 - fr) + bot * fr


R, C = np.meshgrid(np.arange(M, dtype=np.float64), np.arange(M, dtype=np.float64), indexing="ij")

# --- soft sun shadows ---------------------------------------------------------
# march from every texel toward the sun; keep the tightest clearance ratio
az, el = math.radians(SUN_AZ), math.radians(SUN_EL)
dc, dr = math.sin(az), -math.cos(az)        # +col = east, +row = south
rise = math.tan(el) * mpp                  # ray climb per pixel travelled
vis = np.ones_like(hp)
t = 0.75
while t < 520:
    th = sample(R + dr * t, C + dc * t)
    ray = hp + 3.0 + rise * t
    vis = np.minimum(vis, 9.0 * (ray - th) / (t * mpp))
    t += max(0.75, t * 0.045)
vis = smoothstep(0.0, 1.0, vis)

# --- ambient occlusion: how much sky each texel sees ------------------------
occl = np.zeros_like(hp)
dirs = 12
for k in range(dirs):
    a = 2 * math.pi * (k + 0.5) / dirs
    best = np.zeros_like(hp)
    for s in (1, 2, 3, 5, 8, 12, 18, 27, 40, 60, 90):
        th = sample(R + math.cos(a) * s, C + math.sin(a) * s)
        best = np.maximum(best, (th - hp) / (s * mpp))
    occl += np.sin(np.arctan(best))
ao = np.clip(1 - occl / dirs, 0, 1) ** 1.3

# --- curvature: positive in gullies and hollows, negative on ribs ------------
blur = hp.copy()
for _ in range(2):
    blur = (blur + np.roll(blur, 1, 0) + np.roll(blur, -1, 0) + np.roll(blur, 1, 1) + np.roll(blur, -1, 1)) / 5
lap = (np.roll(blur, 1, 0) + np.roll(blur, -1, 0) + np.roll(blur, 1, 1) + np.roll(blur, -1, 1) - 4 * blur) / mpp ** 2
lap_scale = float(np.percentile(np.abs(lap), 98))
curv = np.clip(0.5 + 0.5 * lap / lap_scale, 0, 1)

# --- glacier flow: which way the ice runs -------------------------------------
# The page draws moraines, crevasses and seracs along the flow. On a flat
# valley floor a blurred normal is dominated by the valley walls (it points
# across the valley), so smooth the glacier surface on its own (normalised
# convolution over a rough glacier mask) and take its downhill direction.
gy, gx = np.gradient(gaussian(hp, 4.0), mpp)
gmask = smoothstep(0.90, 0.975, 1 / np.sqrt(1 + gx ** 2 + gy ** 2)) * (1 - smoothstep(5500, 5950, hp))
surf = gaussian(hp * gmask, 12.0) / np.maximum(gaussian(gmask, 12.0), 1e-3)
surf = np.where(gaussian(gmask, 12.0) > 0.02, surf, gaussian(hp, 12.0))
fy, fx = np.gradient(surf, mpp)                 # rows run south (+z), cols east (+x)
flow = np.stack([-fx, -fy])
flow /= np.maximum(np.linalg.norm(flow, axis=0), 1e-9)
fl = (np.clip(0.5 + 0.5 * flow, 0, 1) * 255 + 0.5).astype(np.uint8)
fl = np.stack([fl[0], fl[1], np.zeros_like(fl[0])], axis=-1)
Image.fromarray(fl, "RGB").resize((M // 4, M // 4), Image.Resampling.BOX).save(
    os.path.join(OUT, "k2-flow.png"), optimize=True)

shade = np.stack([vis, ao, curv], axis=-1)
Image.fromarray((shade * 255 + 0.5).astype(np.uint8), "RGB").save(
    os.path.join(OUT, "k2-shade.jpg"), quality=90, subsampling=0, optimize=True)

# --- metadata -----------------------------------------------------------------
def lonlat_to_px(lon, lat):
    fx = (lon + 180) / 360 * n
    fy = (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n
    s = N / src.shape[0]
    return (fx - XS[0]) * 256 * s, (fy - YS[0]) * 256 * s


landmarks = {name: [round(v, 1) for v in lonlat_to_px(*ll)] for name, ll in {
    "k2": (76.5133, 35.8825), "broadPeak": (76.5683, 35.8106), "concordia": (76.5140, 35.7440)}.items()}
kx, ky = (int(v) for v in landmarks["k2"])
win = h[ky - 20:ky + 20, kx - 20:kx + 20]
iy, ix = np.unravel_index(np.argmax(win), win.shape)
landmarks["k2"] = [kx - 20 + int(ix), ky - 20 + int(iy)]

meta = {
    "size": N, "pad": PAD, "fade": FADE, "low": LOW, "padded": M,
    "base": base, "unit": UNIT, "metresPerPixel": round(mpp, 3),
    "min": round(float(h.min()), 1), "max": round(float(h.max()), 1),
    "sun": {"azimuth": SUN_AZ, "elevation": SUN_EL},
    "landmarks": landmarks,
    "source": "AWS Terrain Tiles (Mapzen/Tilezen), zoom 12",
}
with open(os.path.join(OUT, "k2-height.json"), "w") as f:
    json.dump(meta, f, indent=2)

if PREVIEW:
    # quick shaded-relief check image
    gy, gx = np.gradient(hp, mpp)
    nrm = np.stack([-gx, np.ones_like(hp), -gy])  # x east, y up, z south
    nrm /= np.linalg.norm(nrm, axis=0)
    sun = np.array([math.sin(az) * math.cos(el), math.sin(el), -math.cos(az) * math.cos(el)])
    ndl = np.clip(np.tensordot(sun, nrm, axes=1), 0, 1)
    lit = 0.15 * ao + 0.85 * ndl * vis
    Image.fromarray((np.clip(lit, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)).resize((768, 768)).save(PREVIEW)

print(json.dumps(meta))
for name in ("k2-height.png", "k2-shade.jpg", "k2-flow.png"):
    print(name, os.path.getsize(os.path.join(OUT, name)), "bytes")
print("K2 summit:", round(float(win.max()), 1), "m; shadowed share:", round(float((vis < 0.5).mean()), 3))
