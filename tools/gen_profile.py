"""K2's profile from the real elevation data, for the Experience section. Each
role on the page is a camp on the Abruzzi Spur (the south-east ridge, the
right-hand side here); this draws the mountain, the route and the camps, and
writes the SVG into index.html between the k2-profile markers.

    python3 -I tools/gen_profile.py            # from the repo root

Run tools/build_terrain.py first if assets/terrain changed.
"""

import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(".")
meta = json.loads((ROOT / "assets/terrain/k2-height.json").read_text())
rgb = np.asarray(Image.open(ROOT / "assets/terrain/k2-height.png").convert("RGB")).astype(np.float64)
h = (rgb[..., 0] * 256 + rgb[..., 1]) * meta["unit"] + meta["base"]
kx, ky = meta["landmarks"]["k2"]
mpp = meta["metresPerPixel"]

# A section through the summit from the north-west down the Abruzzi Spur to
# the Godwin-Austen glacier (south-east), taking the highest point within
# ~200 m either side of the line so the ridge reads cleanly.
d = np.array([40.0, 100.0])
d /= np.linalg.norm(d)
n = np.array([-d[1], d[0]])


def bilinear(x, y):
    x0, y0 = int(x), int(y)
    fx, fy = x - x0, y - y0
    return ((h[y0, x0] * (1 - fx) + h[y0, x0 + 1] * fx) * (1 - fy)
            + (h[y0 + 1, x0] * (1 - fx) + h[y0 + 1, x0 + 1] * fx) * fy)


ts = np.arange(-100, 114, 1.5)  # pixels along the line, summit at 0
sky = np.array([max(bilinear(kx + d[0] * t + n[0] * o, ky + d[1] * t + n[1] * o)
                    for o in range(-5, 6)) for t in ts])
sky = np.convolve(np.pad(sky, 2, mode="edge"), [0.1, 0.2, 0.4, 0.2, 0.1], mode="valid")

SUMMIT = 8611  # official height; the 39 m data peaks lower, so scale up to it
FLOOR = 4500
sky = FLOOR + (sky - FLOOR) * (SUMMIT - FLOOR) / (sky.max() - FLOOR)

W, H = 400, 440
TOP, BOTTOM = 24, H - 8
xs = np.linspace(0, W, len(sky))


def y_of(alt):
    return BOTTOM - (alt - FLOOR) / (SUMMIT - FLOOR) * (BOTTOM - TOP)


ridge = [(x, y_of(a)) for x, a in zip(xs, sky)]
peak = int(np.argmax(sky))

# The Abruzzi Spur climbs the right-hand side. Its four camps sit where the
# ridge first drops to their usual altitude going right from the summit, and
# base camp is on the glacier at the foot of the spur; the route walks in
# from the right edge. The summit has no role yet: it's the goal.
CAMPS = [
    ("summit", "Summit", SUMMIT),
    ("c4", "C4", 7600),
    ("c3", "C3", 7200),
    ("c2", "C2", 6700),
    ("c1", "C1", 6050),
    ("bc", "BC", None),
]
REACHED = "c3"  # highest camp occupied now; above it the route is dashed
idx = {"summit": peak}
for key, _, alt in CAMPS[1:5]:
    i = peak
    while i < len(sky) - 1 and sky[i] > alt:
        i += 1
    idx[key] = i
right = sky[idx["c1"]:]
idx["bc"] = idx["c1"] + int(np.argmax(right <= right.min() + 60))  # first reach the glacier
points = {k: ridge[i] for k, i in idx.items()}


def pts(seq):
    return " ".join(f"{x:.1f},{y:.1f}" for x, y in seq)


# from the walk-in up the real ridge to the summit
climbed = ridge[idx[REACHED]:][::-1]
ahead = ridge[peak:idx[REACHED] + 1][::-1]

out = [f'<svg class="k2-profile" viewBox="0 0 {W} {H}" aria-hidden="true">']
out.append('  <defs><linearGradient id="k2-fill" x1="0" y1="0" x2="0" y2="1">'
           '<stop offset="0" stop-color="#e9a95b" stop-opacity="0.16"/>'
           '<stop offset="1" stop-color="#e9a95b" stop-opacity="0"/></linearGradient></defs>')
out.append(f'  <path class="k2-body" d="M0,{H} L{pts(ridge)} L{W},{H} Z"/>')
out.append(f'  <polyline class="k2-ridge" points="{pts(ridge)}"/>')
out.append(f'  <polyline class="k2-route is-climbed" points="{pts(climbed)}"/>')
out.append(f'  <polyline class="k2-route is-ahead" points="{pts(ahead)}"/>')
for key, label, alt in CAMPS:
    x, y = points[key]
    out.append(f'  <g class="k2-camp" data-camp="{key}" transform="translate({x:.1f} {y:.1f})">'
               f'<circle r="4.5"/>' + (f'<text x="-12" y="4" text-anchor="end">{label}</text>' if label else "")
               + "</g>")
out.append('  <circle class="k2-climber" r="7"/>')
out.append("</svg>")
svg = "\n".join("        " + line for line in out)

page = ROOT / "index.html"
html = page.read_text()
new, n = re.subn(r"(<!-- k2-profile:start[^>]*-->).*?(<!-- k2-profile:end -->)",
                 lambda m: m.group(1) + "\n" + svg + "\n        " + m.group(2), html, flags=re.S)
if n != 1:
    sys.exit("k2-profile markers not found in index.html")
page.write_text(new)
print(f"summit at x={ridge[peak][0]:.0f}; camps:",
      {k: (round(x), round(y)) for k, (x, y) in points.items()})
