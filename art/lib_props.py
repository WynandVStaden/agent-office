# Shared by build_furniture.py and build_lounge.py: the sprite registry (with S("name", ...) as s:), the
# common materials and part builders, seamless floor tiles, and build(): render every sprite at 1x and
# 2x, crop, measure the named points and colours, pack the sheets and write the JSON.
# Import it once, after sys.path holds this folder; it resets the Blender scene.
import sys, os, math, json, time, random
import lib_render as R
import bpy
import numpy as np
from mathutils import Vector, Euler

PX = R.PX
TILT = math.radians(R.CAM_TILT)
COS, SIN = math.cos(TILT), math.sin(TILT)
R.init_scene()
T, F = R.toon, R.flat
t0 = time.time()

# ------------------------------------------------------------------------------------------------
# Sprite registry + geometry wrappers (unique names, objects collected per sprite)

SPR, ORDER = {}, []
CUR = None
N = [0]

def _nm(): N[0] += 1; return f"f{N[0]}_{CUR['name']}"
def _add(o): CUR["objs"].append(o); return o
def box(size, loc, mat, **kw): return _add(R.box(_nm(), size, loc, mat, **kw))
def ball(r, loc, mat, **kw): return _add(R.ball(_nm(), r, loc, mat, **kw))
def cyl(r, depth, loc, mat, **kw): return _add(R.cyl(_nm(), r, depth, loc, mat, **kw))
def arc(rr, t, loc, mat, **kw): return _add(R.arc(_nm(), rr, t, loc, mat, **kw))
def piv(wloc, parent=None): return R.pivot(_nm() + "_pv", wloc, parent)

def beam(p0, p1, t, mat, **kw):
    """Box of cross-section t running from p0 to p1."""
    p0, p1 = Vector(p0), Vector(p1); d = p1 - p0
    if isinstance(t, (int, float)): t = (t, t)
    eul = d.normalized().to_track_quat("Z", "Y").to_euler()
    return box((t[0], t[1], d.length), (p0 + p1) / 2, mat, rot=tuple(eul), **kw)

def cut(o, size, loc):
    """Boolean-subtract a box (before bevel/outline) so openings get one clean outline."""
    c = R.box(_nm() + "_cut", size, loc, R.INKM, bevel=0, hull=False)
    c.hide_render = True
    m = o.modifiers.new("cut", "BOOLEAN"); m.object = c; m.operation = "DIFFERENCE"
    try: m.solver = "EXACT"
    except Exception: pass
    o.modifiers.move(len(o.modifiers) - 1, 0)
    return o

class S:
    """with S(name, group, fp=(w, d), h=height): build objects at world coords around the origin."""
    def __init__(self, name, group, fp=(0.0, 0.0), h=0.0, **meta):
        self.d = dict(name=name, group=group, fp=fp, h=h, objs=[], pts={}, detect={}, alpha={},
                      crop=None, ring=True, meta=meta)
    def __enter__(self):
        global CUR; CUR = self.d; return self
    def __exit__(self, *a):
        global CUR; SPR[self.d["name"]] = self.d; ORDER.append(self.d["name"]); CUR = None
    def pt(self, key, p): self.d["pts"][key] = p
    def rect(self, key, pal): self.d["detect"][key] = ("rect", pal)
    def spots(self, key, pals): self.d["detect"][key] = ("spots", pals)
    def alpha(self, pal, a): self.d["alpha"][pal] = a
    def include(self, *names):
        for n in names: self.d["objs"] += SPR[n]["objs"]

# ------------------------------------------------------------------------------------------------
# Shared materials (cubicle colours match build_sprites.py so old + new sit together)

M = dict(
    desktop=T("desktop", "#6a5442"), deskfront=T("deskfront", "#4a3a2c"),
    panel=T("panel", "#34404f"), cap=T("cap", "#55657a"), bezel=T("bezel", "#262d38"),
    monback=T("monback", "#303845"), kbd=T("kbd", "#2c3440"), metal=T("metal", "#59616e"),
    seat=T("seat", "#3a4556"), chairback=T("chairback", "#4b5a70"), cork=T("cork", "#8a6c4c"),
    paper=T("paper", "#e4ddcc"), leaf=T("leaf", "#4f9a6c"), leaf2=T("leaf2", "#3c7d58"),
    pot=T("pot", "#9a6448"), mug=T("mug", "#d6d0c2"), card=T("card", "#b08a5a"),
    steel=T("steel", "#8a949f"), brass=T("brass", "#c9a24a"), wall=T("wall", "#2e3848"),
    wallcap=T("wallcap", "#3f4b5d"), skirt=T("skirt", "#232b37"), alu=T("alu", "#6f7c8c"),
    door=T("door", "#5b4632"), doorpanel=T("doorpanel", "#6a533c"),
)
SCREEN = F("screen", "#1d2a3a")          # monitor screen: app paints the glow/code here
INKF = F("inkline", "#141a24")           # flat thin dark lines (no outline)
PAPERF = F("paperf", "#e8e2d2")
TEXTF = F("textline", "#9aa3ae")
RED = F("redmark", "#d8453a")
NOTES = [F("note_y", "#f2d675"), F("note_t", "#9fd8cb"), F("note_p", "#ec9fb0"), F("note_w", "#ece6d6")]
BOOKC = ["#8a4a48", "#4a6a8a", "#5f7f55", "#b08a4a", "#6c5a8a", "#a8643c", "#3f6f78", "#7a7f88"]
BOOKS = [T(f"book{i}", c) for i, c in enumerate(BOOKC)]

# ------------------------------------------------------------------------------------------------
# Reusable builders

def chair(cx, cy, back_dir, part, seat=None, back=None, tall=False):
    """Office chair. back_dir=-1: backrest toward the camera (worker faces away, +Y);
    +1: backrest away (worker faces the camera). part: 'base' (seat/post/star) or 'back'."""
    seat = seat or M["seat"]; back = back or M["chairback"]; metal = M["metal"]
    if part == "base":
        box((0.36, 0.34, 0.06), (cx, cy, 0.25), seat, bevel=0.02)
        cyl(0.022, 0.18, (cx, cy, 0.13), metal)
        box((0.38, 0.04, 0.03), (cx, cy, 0.035), metal, bevel=0.005)
        box((0.04, 0.38, 0.03), (cx, cy, 0.035), metal, bevel=0.005)
        for dx, dy in ((0.19, 0), (-0.19, 0), (0, 0.19), (0, -0.19)):
            ball(0.022, (cx + dx, cy + dy, 0.022), M["kbd"], seg=8, rings=5)
    else:
        by = cy + back_dir * 0.18
        h = 0.30 if tall else 0.14
        box((0.38 if tall else 0.36, 0.06, h), (cx, by, 0.29 + h / 2 + 0.01), back, bevel=0.025, seg=3)
        box((0.05, 0.04, 0.07), (cx, cy + back_dir * 0.17, 0.275), metal, bevel=0.005)
        if tall:
            for x in (1, -1):
                box((0.04, 0.24, 0.035), (cx + 0.19 * x, cy + back_dir * 0.05, 0.38), back, bevel=0.01)

def monitor(x, y, w, h, zc, facing, screen_mat=SCREEN, stand=True):
    """Monitor centred at (x, y), panel centre height zc. facing=-1: screen faces the camera."""
    box((w, 0.045, h), (x, y, zc), M["bezel"], bevel=0.012)
    if facing < 0:
        box((w - 0.06, 0.01, h - 0.06), (x, y - 0.024, zc + 0.005), screen_mat, bevel=0.0, hull=False)
    else:
        box((w * 0.72, 0.05, h * 0.68), (x, y - 0.035, zc - 0.01), M["monback"], bevel=0.015)
        box((0.05, 0.01, 0.05), (x, y - 0.062, zc + 0.03), F("logo", "#4f5c6e"), bevel=0, hull=False)
    if stand:
        ny = y + 0.03 * (1 if facing < 0 else -1)
        box((0.05, 0.04, zc - 0.43), (x, ny, 0.42 + (zc - 0.43) / 2), M["bezel"], bevel=0.005)
        box((0.20, 0.13, 0.025), (x, ny, 0.432), M["bezel"], bevel=0.008)

def desk(cy, facing, top=None, front=None, w=1.10, d=0.56, legs="panel"):
    top = top or M["desktop"]; front = front or M["deskfront"]
    box((w, d, 0.05), (0, cy, 0.395), top, bevel=0.012)
    for x in (1, -1):
        box((0.05, d - 0.06, 0.37), ((w / 2 - 0.035) * x, cy, 0.185), front, bevel=0.01)
    my = cy + (d / 2 - 0.03) * (1 if facing < 0 else -1)
    box((w - 0.12, 0.03, 0.28), (0, my, 0.22), front, bevel=0.005)

def wall_with_neighbours(build_mid, H=1.4, th=0.12, face=None, cap=None, skirt=None, wainscot=None):
    """3-segment-wide wall; the middle segment's crop tiles seamlessly with plain wall."""
    w = box((3.0, th, H), (0, 0, H / 2), face or M["wall"], bevel=0.006)
    box((3.0, th + 0.03, 0.04), (0, 0, H + 0.02), cap or M["wallcap"], bevel=0.006)
    box((3.0, 0.02, 0.08), (0, -th / 2 - 0.01, 0.04), skirt or M["skirt"], bevel=0.004, hull=False)
    ws = box((3.0, 0.004, 0.72), (0, -th / 2 - 0.002, 0.44), wainscot or F("wainscot", "#29323f"), bevel=0, hull=False)
    if build_mid: build_mid([w, ws])
    return w

def window_mid(ws):
    for w in ws: cut(w, (0.80, 0.4, 0.74), (0, 0, 0.87))
    fr = T("winframe", "#55657a")
    for x in (-0.40, 0.40): box((0.04, 0.14, 0.78), (x, 0, 0.87), fr, bevel=0.006)
    for z in (0.50, 1.24): box((0.84, 0.14, 0.04), (0, 0, z), fr, bevel=0.006)
    box((0.03, 0.04, 0.74), (0, 0.02, 0.87), fr, bevel=0.004)
    box((0.80, 0.04, 0.025), (0, 0.02, 0.90), fr, bevel=0.004)
    box((0.92, 0.10, 0.035), (0, -0.08, 0.48), T("sill", "#5d6b7c"), bevel=0.008)
    for i, (z0, z1, c) in enumerate(((0.50, 0.74, "#1b2a4c"), (0.74, 0.99, "#16233f"), (0.99, 1.24, "#111b33"))):
        box((0.80, 0.01, z1 - z0), (0, 0.04, (z0 + z1) / 2), F(f"sky{i}", c), bevel=0, hull=False)
    city = F("city", "#0c1426"); lit = F("citylit", "#e8c46a")
    for x, h, ww in ((-0.33, 0.12, 0.12), (-0.22, 0.20, 0.09), (-0.12, 0.10, 0.11), (0.0, 0.16, 0.08), (0.10, 0.24, 0.08), (0.22, 0.13, 0.12), (0.33, 0.18, 0.10)):
        box((ww, 0.008, h), (x, 0.034, 0.52 + h / 2), city, bevel=0, hull=False)
    for x, z in ((-0.22, 0.66), (0.10, 0.70), (0.11, 0.62), (0.22, 0.58), (-0.34, 0.58), (0.0, 0.60), (0.34, 0.64)):
        box((0.022, 0.006, 0.022), (x, 0.029, z), lit, bevel=0, hull=False)
    star = F("star", "#d4ddf2")
    for x, z in ((-0.30, 1.12), (-0.07, 1.04), (0.14, 1.17), (0.33, 0.96), (-0.20, 0.90), (0.05, 1.18), (-0.33, 0.98)):
        box((0.022, 0.006, 0.022), (x, 0.033, z), star, bevel=0, hull=False)
    ball(0.06, (0.24, 0.033, 1.08), F("moon", "#efe6c4"), scale=(1, 0.1, 1), seg=14, rings=8, hull=False)
    ball(0.053, (0.265, 0.030, 1.095), F("sky2", "#111b33"), scale=(1, 0.1, 1), seg=14, rings=8, hull=False)

def door_leaf(hx, hy, w, h, angle, mat, inset=None, plate=False):
    """Door hinged at (hx, hy); angle>0 swings the free edge toward the camera (-Y)."""
    pv = piv((hx, hy, 0)); pv.rotation_euler = (0, 0, -math.radians(angle))
    box((w, 0.045, h), (hx + w / 2, hy, h / 2 + 0.01), mat, parent=pv, bevel=0.008)
    inset = inset or T("doorinset", "#6f5640")
    for z, hh in ((0.36, 0.42), (0.88, 0.40)):
        box((w - 0.20, 0.01, hh), (hx + w / 2, hy - 0.025, z), inset, parent=pv, bevel=0.004)
    box((0.03, 0.04, 0.10), (hx + w - 0.08, hy - 0.04, 0.58), M["brass"], parent=pv, bevel=0.006)
    if plate:
        box((0.38, 0.012, 0.12), (hx + w / 2, hy - 0.034, 1.04), M["brass"], parent=pv, bevel=0.004)
        box((0.34, 0.01, 0.09), (hx + w / 2, hy - 0.042, 1.04), F("plate", "#d9dfe6"), parent=pv, bevel=0, hull=False)

def door_mid(angle, frame=None):
    """A door opening with its leaf, for wall_with_neighbours."""
    def mid(ws):
        for w in ws: cut(w, (0.76, 0.4, 1.25), (0, 0, 0.62))
        fr = frame or T("doorframe", "#3f4b5d")
        for x in (-0.40, 0.40): box((0.06, 0.16, 1.28), (x, 0, 0.64), fr, bevel=0.006)
        box((0.86, 0.16, 0.06), (0, 0, 1.27), fr, bevel=0.006)
        box((0.76, 0.75, 0.004), (0, 0.42, 0.002), F("void", "#0c1119"), bevel=0, hull=False)
        box((0.76, 0.004, 0.62), (0, 0.79, 0.31), F("void", "#0c1119"), bevel=0, hull=False)
        door_leaf(-0.37, -0.02, 0.74, 1.22, angle, M["door"])
    return mid

def leaves_cluster(cx, cy, z0, parent, n=7, spread=0.16, size=0.11, seed=1):
    rng = random.Random(seed)
    for i in range(n):
        a = i / n * math.tau + rng.uniform(-0.3, 0.3)
        r = spread * rng.uniform(0.35, 1.0)
        z = z0 + rng.uniform(0.0, 0.22)
        mat = M["leaf"] if i % 3 else M["leaf2"]
        ball(1.0, (cx + math.cos(a) * r, cy + math.sin(a) * r * 0.8, z), mat, parent=parent,
             scale=(size * rng.uniform(0.8, 1.1), size * 0.75, size * 0.55), seg=10, rings=6)

# ------------------------------------------------------------------------------------------------
# Floor tiles (procedural, screen-space seamless; period = 2 x 2 world units = 112 x 72 px at 1x)

TILE_W, TILE_H = 112, 72

def floor_tile(kind, s, colours, seed):
    """Seamless floor tile (2 x 2 world units). kind: the pattern; colours: {base, alt, seam, grain}."""
    W, H = TILE_W * s, TILE_H * s
    cols = {kk: np.array(R.to255(R.h2srgb(h)), np.uint8) for kk, h in colours.items()}
    lab = np.zeros((H, W), np.int8)          # 0 base 1 alt 2 seam 3 grain
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:H, 0:W]
    U, V = 56 * s, 36 * s                     # 1 world unit in px (x, y)
    if kind == "wood":
        ph = 8 * s; rows = H // ph
        offs = rng.integers(0, W, rows)
        for r in range(rows):
            y0 = r * ph
            for j in range(2):
                x0 = (offs[r] + j * U) % W
                xs_ = (np.arange(U) + x0) % W
                lab[y0:y0 + ph, xs_] = (r + j) % 2
                lab[y0:y0 + ph, x0] = 2
                for g in range(2):            # sparse grain streaks
                    gx = (x0 + rng.integers(4 * s, U - 14 * s) + np.arange(rng.integers(5, 12) * s)) % W
                    gy = y0 + rng.integers(2, ph - 2)
                    lab[gy, gx] = 3
            lab[y0 + ph - 1, :] = 2
    elif kind == "carpet":
        lab[:] = (((xx // U) + (yy // V)) % 2).astype(np.int8)
        n = rng.random((H, W))
        lab[n < 0.05] = 2; lab[n > 0.965] = 3
    elif kind == "tile":
        tw, th = U // 2, V // 2
        lab[:] = rng.integers(0, 2, (H // th + 1, W // tw + 1))[yy // th, xx // tw]
        lab[(yy % th) == 1] = 3
        lab[(xx % tw) == 0] = 2; lab[(yy % th) == 0] = 2
    else:
        blot = np.sin(xx / W * 2 * math.tau + 1.3) + np.sin(yy / H * 2 * math.tau) + 0.8 * np.sin((xx / W + yy / H) * 3 * math.tau)
        lab[:] = (blot > 0.6).astype(np.int8)
        n = rng.random((H, W))
        lab[n < 0.025] = 3
        lab[(xx % U) == 0] = 2; lab[(yy % V) == 0] = 2
    img = np.zeros((H, W, 4), np.uint8); img[..., 3] = 255
    for v, kk in enumerate(("base", "alt", "seam", "grain")): img[lab == v, :3] = cols[kk]
    return img

# ================================================================================================
# Render, crop, detect, pack

def proj_rel(p):
    """World point -> offset from the origin anchor in 1x px."""
    return [round(p[0] * PX, 1), round(-(p[1] * COS + p[2] * SIN) * PX, 1)]

def frame_for(objs):
    bpy.context.view_layer.update()
    xs, ys = [], []
    for o in objs:
        mw = o.matrix_world
        for c in o.bound_box:
            w = mw @ Vector(c); xs.append(w.x * PX); ys.append(-(w.y * COS + w.z * SIN) * PX)
    Mg = 4
    ax = math.ceil(-min(xs)) + Mg; ay = math.ceil(-min(ys)) + Mg
    cw = ax + math.ceil(max(xs)) + Mg; ch = ay + math.ceil(max(ys)) + Mg
    cw += cw % 2; ch += ch % 2
    tx = (cw / 2 - ax) / PX; tz = (ay - ch / 2) / (PX * SIN)
    return (cw, ch), (ax, ay), (tx, 0.0, tz)

def components(mask):
    h, w = mask.shape; seen = np.zeros_like(mask); out = []
    for y0 in range(h):
        for x0 in range(w):
            if mask[y0, x0] and not seen[y0, x0]:
                st = [(y0, x0)]; seen[y0, x0] = True; pts = []
                while st:
                    y, x = st.pop(); pts.append((y, x))
                    for yy, xx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                        if 0 <= yy < h and 0 <= xx < w and mask[yy, xx] and not seen[yy, xx]:
                            seen[yy, xx] = True; st.append((yy, xx))
                ys_, xs_ = zip(*pts); out.append((min(xs_), min(ys_), max(xs_) + 1, max(ys_) + 1, pts[0]))
    return out

CONVENTIONS = [
    "Sprite rects (x, y, w, h) are 1x sheet pixels; on the 2x sheet multiply everything by 2.",
    "anchor = where the sprite's world origin lands inside its rect. Draw at (X - anchor.x*scale, Y - anchor.y*scale).",
    "Furniture origins are footprint centres on the floor; props sit on desk slots; fx items are free-floating.",
    "points.* are offsets in 1x px from the anchor (dx right, dy down), x2 at 2x. Arrays are lists of points.",
    "detected.*['1x'|'2x'] are measured from the pixels at that scale: rects [dx, dy, w, h], spots [cx, cy, w, h, paletteName], offsets from the anchor at that scale.",
    "Pieces with the same group origin (cubicle, review, lead) are drawn at the same screen point, in the order of compositions.*",
    "tile 'x' sprites repeat every footprint width (wall runs); tile 'y' repeat vertically (side walls); floor tiles repeat in x and y.",
    "translucent sprites contain partial alpha (glass, smoke, scorch); draw with normal alpha blending.",
]

def build(stem, only=None, tiles=None, **meta):
    """Render the registry into <stem>_1x.png, <stem>_2x.png and <stem>.json in R.OUT.
    tiles: {name: f(scale) -> rgba} floor tiles; only: a set of sprite names (a partial build);
    meta: more keys for the JSON (a function is called after rendering, when the palette is complete)."""
    tiles = tiles or {}
    MESHES = [o for o in bpy.data.objects if o.type == "MESH"]
    todo = [n for n in ORDER if only is None or n in only]
    RESULTS = {}
    for name in todo:
        d = SPR[name]; objset = set(d["objs"])
        for o in MESHES: o.hide_render = o not in objset
        cell, (ax, ay), tgt = frame_for(d["objs"])
        imgs = {}
        for s in (1, 2):
            R.set_hull(s)
            imgs[s] = R.render_cells(f"furn_{name}_{s}x", tgt, cell, s, ring=d["ring"])[0][0]
        names, pal, ink = R.palette_arrays(); NI = {n: i for i, n in enumerate(names)}
        # crop: union of both scales' opaque bounds (so 2x rect == 2 x 1x rect), or a tiling crop
        def bb(idx, s):
            ys_, xs_ = np.nonzero(idx >= 0)
            return xs_.min() / s, ys_.min() / s, (xs_.max() + 1) / s, (ys_.max() + 1) / s
        b1, b2 = bb(imgs[1], 1), bb(imgs[2], 2)
        x0, y0 = math.floor(min(b1[0], b2[0])), math.floor(min(b1[1], b2[1]))
        x1, y1 = math.ceil(max(b1[2], b2[2])), math.ceil(max(b1[3], b2[3]))
        cr = d["crop"]
        if cr and "x" in cr:
            cx0, cx1 = ax + round(cr["x"][0] * PX), ax + round(cr["x"][1] * PX)
            x0, x1 = cx0, cx1
        if cr and "yrow" in cr:
            y0 = ay + round(proj_rel(cr["yrow"][0])[1]); y1 = ay + round(proj_rel(cr["yrow"][1])[1])
        out = {}
        for s in (1, 2):
            idx = imgs[s]
            rgba = R.to_rgba(idx)
            for pn, a in d["alpha"].items():
                if pn in NI: rgba[(idx == NI[pn]), 3] = a
            out[s] = rgba[y0 * s:y1 * s, x0 * s:x1 * s]
        det = {}
        for key, (kind, pals) in d["detect"].items():
            det[key] = {}
            for s in (1, 2):
                idx = imgs[s]; ids = [NI[p] for p in pals if p in NI]
                mask = np.isin(idx, ids)
                if kind == "rect":
                    ys_, xs_ = np.nonzero(mask)
                    if len(xs_): det[key][f"{s}x"] = [int(xs_.min() - ax * s), int(ys_.min() - ay * s), int(xs_.max() + 1 - xs_.min()), int(ys_.max() + 1 - ys_.min())]
                else:
                    sp = []
                    for (a0, b0, a1, b1_, p0) in components(mask):
                        pn = names[idx[p0]]
                        sp.append([round((a0 + a1) / 2 - ax * s, 1), round((b0 + b1_) / 2 - ay * s, 1), a1 - a0, b1_ - b0, pn])
                    det[key][f"{s}x"] = sp
        pts = {}
        for k, p in d["pts"].items():
            pts[k] = [proj_rel(q) for q in p] if isinstance(p, list) else proj_rel(p)
        RESULTS[name] = dict(img=out, anchor=[ax - x0, ay - y0], pts=pts, det=det)
        print(f"[{time.time() - t0:6.1f}s] {name}: cell {cell} crop {x1 - x0}x{y1 - y0}", flush=True)

    for name, draw in tiles.items():
        RESULTS[name] = dict(img={1: draw(1), 2: draw(2)}, anchor=[0, 0], pts={}, det={}, tile="xy")

    # Shelf pack at 1x; the 2x sheet uses exactly doubled positions.
    SHEET_W, PAD = 640, 2
    order = sorted(RESULTS, key=lambda n: (-RESULTS[n]["img"][1].shape[0], -RESULTS[n]["img"][1].shape[1]))
    pos, x, y, shelf = {}, 0, 0, 0
    for n in order:
        h, w = RESULTS[n]["img"][1].shape[:2]
        if x + w > SHEET_W: x, y, shelf = 0, y + shelf + PAD, 0
        pos[n] = (x, y); x += w + PAD; shelf = max(shelf, h)
    H = y + shelf
    suffix = "" if only is None else "_partial"
    for s in (1, 2):
        sheet = np.zeros((H * s, SHEET_W * s, 4), np.uint8)
        for n in order:
            img = RESULTS[n]["img"][s]; px_, py_ = pos[n]
            sheet[py_ * s:py_ * s + img.shape[0], px_ * s:px_ * s + img.shape[1]] = img
        R.write_png(os.path.join(R.OUT, f"{stem}{suffix}_{s}x.png"), sheet)

    sprites = {}
    for n in ORDER + list(tiles):
        if n not in RESULTS: continue
        r = RESULTS[n]; h, w = r["img"][1].shape[:2]
        e = {"x": pos[n][0], "y": pos[n][1], "w": w, "h": h, "anchor": r["anchor"]}
        if n in SPR:
            d = SPR[n]
            e["group"] = d["group"]
            e["footprint"] = {"units": [d["fp"][0], d["fp"][1]], "px": [round(d["fp"][0] * PX, 1), round(d["fp"][1] * PX * COS, 1)]}
            e["heightUnits"] = d["h"]
            for k in ("layer", "tile", "anim"):
                if k in d["meta"]: e[k] = d["meta"][k]
            if d["alpha"]: e["translucent"] = True
        else:
            e["group"] = "floor"; e["tile"] = "xy"
        if r["pts"]: e["points"] = r["pts"]
        if r["det"]: e["detected"] = r["det"]
        sprites[n] = e

    out = {
        "version": 1,
        "sheets": {"1": f"{stem}{suffix}_1x.png", "2": f"{stem}{suffix}_2x.png"},
        "pxPerUnit": PX, "camTiltDeg": R.CAM_TILT,
        "projection": {"xPerUnit": PX, "yPerUnitDepth": round(PX * COS, 3), "yPerUnitHeight": round(PX * SIN, 3),
                       "formula": "screen = origin + (x*xPerUnit, -(y*yPerUnitDepth + z*yPerUnitHeight)) * scale; world Y points away from the camera"},
        "conventions": CONVENTIONS,
        **{k: v() if callable(v) else v for k, v in meta.items()},
        "palette": dict(R.PALETTE),
        "sprites": sprites,
    }
    with open(os.path.join(R.OUT, f"{stem}{suffix}.json"), "w") as f: json.dump(out, f, indent=1)
    if only is None: R.save_blend(os.path.join(R.LAB, f"{stem}_scene.blend"))
    print(f"DONE {stem}: {len(sprites)} sprites in {time.time() - t0:.1f}s; sheet {SHEET_W}x{H} (1x)", flush=True)

def only_arg():
    """--only=a,b after "--": those sprites only, into art/tmp/partial/ so the served sheets stay intact."""
    for a in sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []:
        if a.startswith("--only="):
            R.OUT = os.path.join(R.TMP, "partial"); os.makedirs(R.OUT, exist_ok=True)
            return set(a[7:].split(","))
    return None
