"""Generate assets/topo.svg: Matterhorn-style contour lines behind Projects.

    python3 tools/gen_topo.py assets
"""
import math
import os
import random
import sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else "assets"

# --- topo: contour lines of a four-ridged pyramid peak ----------------------
# A pyramid's contours are squares whose corners are its ridges; near the top
# they are sharp diamonds, further down they round off and wander.
rnd = random.Random(7)
TW, TH = 1200, 900
paths = []
for cx, cy, rings, step, tilt, seed in [(860, 300, 26, 17, -0.18, 1), (180, 760, 12, 15, 0.35, 2)]:
    rr = random.Random(seed)
    harm = [(j, rr.uniform(0.01, 0.05), rr.uniform(0, 2 * math.pi)) for j in range(2, 7)]
    for k in range(1, rings + 1):
        p = 1.05 + 0.9 * k / rings          # 1 = diamond, 2 = circle
        size = k * step + 4
        pts_ = []
        for s in range(241):
            t = 2 * math.pi * s / 240
            a = t - tilt
            r = size / (abs(math.cos(a)) ** p + abs(math.sin(a)) ** p) ** (1 / p)
            r *= 1 + sum(amp * (k / rings) * math.sin(j * t + ph + k * 0.08) for j, amp, ph in harm)
            # the Hörnli ridge runs out further than the others
            r *= 1 + 0.18 * max(0.0, math.cos(a - 0.0)) ** 12
            pts_.append(f"{cx + r * math.cos(t):.1f},{cy + r * math.sin(t) * 0.85:.1f}")
        width = 1.6 if k % 5 == 0 else 1   # every fifth line is an index contour
        paths.append(f'<path stroke-width="{width}" d="M{" L".join(pts_)}Z"/>')
with open(os.path.join(ROOT, "topo.svg"), "w") as f:
    f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {TW} {TH}" fill="none" stroke="#f4ecdc" stroke-opacity="0.07">\n'
            + "\n".join(paths) + "\n</svg>\n")

