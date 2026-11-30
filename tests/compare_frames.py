"""Check that each frame grab shows exactly the frame its file name claims.

Usage: python3 -I tests/compare_frames.py <source-frames-dir> <grabs-dir>
Grabs are named <label>_<frame>.png; source frames are f<frame>.png from tools/gen_sample.py.
"""
import glob
import os
import sys

import numpy as np
from PIL import Image

src_dir, grab_dir = sys.argv[1], sys.argv[2]


def load(p):
    return np.asarray(Image.open(p).convert("RGB").resize((480, 270)), dtype=np.float32)


failed = 0
grabs = sorted(glob.glob(os.path.join(grab_dir, "*_*.png")))
for g in grabs:
    n = int(os.path.splitext(os.path.basename(g))[0].rsplit("_", 1)[1])
    a = load(g)
    errs = {}
    for i in range(max(0, n - 3), n + 4):
        f = os.path.join(src_dir, f"f{i:03d}.png")
        if os.path.exists(f):
            errs[i] = float(np.mean((a - load(f)) ** 2))
    best = min(errs, key=errs.get)
    ok = best == n
    failed += not ok
    print(f"{'ok  ' if ok else 'FAIL'} {os.path.basename(g)} shows frame {best:03d}")
if not grabs:
    print("FAIL no frame grabs found")
    failed = 1
sys.exit(1 if failed else 0)
