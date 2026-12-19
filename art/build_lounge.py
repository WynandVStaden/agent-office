# Agent Office art: the LOUNGE, the PLAYGROUND and the office CAT. Same look and pipeline as
# build_furniture.py (lib_props.py): same camera, toon bands, ink outline and JSON format.
#
# Run (from the repo root): /Applications/Blender.app/Contents/MacOS/Blender -b --python art/build_lounge.py
#        ... -- --only=sofa,cat_sit_0      (a subset, quick look -> art/tmp/partial/)
# Out:   public/art/lounge_{1x,2x}.png + lounge.json   furniture, walls, floor tiles
#        public/art/cat_{1x,2x}.png + cat.json         the cat: walk (4), sit (2), sleep (2), stretch (2)
#
# Origins are footprint centres on the floor, fronts face the camera (-Y). People are 0.9 units tall;
# a seated figure's point is the floor straight under the hips, with the seat top 0.25 above it.
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib_props import *
import lib_props as L
import lib_render as R

ONLY = only_arg()
rad = math.radians

# warm versions of the office colours
wood, wood2, dark = T("walnut", "#7a5238"), T("walnut2", "#5c3d2a"), T("walnut3", "#3f2b20")
rust, rust2 = T("rust", "#8e5040"), T("rustcush", "#a8644e")
teal, teal2 = T("teal", "#3f6274"), T("tealcush", "#4a7186")
cream, mustard, sage = T("cream", "#d9c9a8"), T("mustard", "#c99a3e"), T("sage", "#6f8f76")
black, steel = T("black", "#2a2d36"), M["steel"]
CUPS = [T("cup_cream", "#dcd3c0"), T("cup_teal", "#5f9a98"), T("cup_rust", "#b5654c"), T("cup_must", "#c99a3e")]
BULBS = ["bulb_y", "bulb_r", "bulb_t"]
BULB = [F("bulb_y", "#ffd98a"), F("bulb_r", "#f09a78"), F("bulb_t", "#8fd6c8")]
PIX = {"P": "111 101 111 100 100", "L": "100 100 100 100 111", "A": "010 101 111 101 101", "Y": "101 101 010 010 010"}

def plane(w, h, x, y, z, mat, **kw):
    """A thin unlined rectangle on a front face."""
    return box((w, 0.006, h), (x, y, z), mat, bevel=0, hull=False, **kw)

# ================================================================================================
# SEATS

def feet(w, d, mat=dark):
    for x in (w / 2 - 0.09, 0.09 - w / 2):
        for y in (d / 2 - 0.07, 0.07 - d / 2): box((0.05, 0.05, 0.07), (x, y, 0.035), mat, bevel=0.008)

def couch(w, base, cush, n):
    """A soft low couch seen from the front: n seat cushions, round arms."""
    feet(w, 0.70)
    box((w, 0.64, 0.14), (0, 0, 0.13), base, bevel=0.03)
    box((w, 0.20, 0.46), (0, 0.24, 0.36), base, bevel=0.06, seg=3)
    for x in (1, -1): box((0.17, 0.68, 0.30), ((w / 2 - 0.085) * x, 0, 0.27), base, bevel=0.06, seg=3)
    cw = (w - 0.34) / n
    for i in range(n):
        x = (i - (n - 1) / 2) * cw
        box((cw, 0.50, 0.11), (x, -0.07, 0.215), cush, bevel=0.04, seg=3)
        box((cw - 0.02, 0.12, 0.28), (x, 0.11, 0.42), cush, bevel=0.05, seg=3)

with S("sofa", "lounge", fp=(1.7, 0.70), h=0.6) as s:
    couch(1.7, rust, rust2, 2)
    box((0.20, 0.08, 0.19), (-0.60, 0.02, 0.37), cream, bevel=0.05, seg=3, rot=(0, rad(12), 0))
    box((0.19, 0.08, 0.18), (0.61, 0.02, 0.365), mustard, bevel=0.05, seg=3, rot=(0, rad(-9), 0))
    s.pt("seats", [(-0.34, -0.06, 0), (0.34, -0.06, 0)])
with S("armchair", "lounge", fp=(0.94, 0.70), h=0.62) as s:
    couch(0.94, teal, teal2, 1)
    s.pt("seats", [(0, -0.06, 0)])
with S("sofa_back", "lounge", fp=(1.7, 0.70), h=0.6) as s:      # facing the tv: people sit on its far side
    feet(1.7, 0.70)
    for x in (1, -1): box((0.17, 0.66, 0.32), (0.765 * x, 0.01, 0.27), rust, bevel=0.06, seg=3)
    box((1.36, 0.46, 0.11), (0, 0.08, 0.215), rust2, bevel=0.04, seg=3)
    box((1.7, 0.20, 0.48), (0, -0.24, 0.34), rust, bevel=0.06, seg=3)
    plane(1.50, 0.012, 0, -0.343, 0.20, F("rustseam", "#6b3a2e"))
    box((0.46, 0.215, 0.20), (0.44, -0.245, 0.50), sage, bevel=0.05, seg=3)                # a throw over the back
    for i in range(3): plane(0.40, 0.014, 0.44, -0.357, 0.45 + i * 0.05, F("throwline", "#93b096"))
    s.pt("seats", [(-0.34, 0.05, 0), (0.34, 0.05, 0)])
for k, c, c2, seam in (("a", "#b0874a", "#c79d5c", "#8a6838"), ("b", "#5d7f8a", "#6f93a0", "#47636c")):
    with S(f"beanbag_{k}", "play", fp=(0.72, 0.62), h=0.42) as s:
        a, b = T("bean_" + k, c), T("bean2_" + k, c2)
        ball(1.0, (0, 0, 0.12), a, scale=(0.37, 0.31, 0.15), seg=18, rings=10)
        ball(1.0, (0, 0.12, 0.25), a, scale=(0.31, 0.19, 0.20), seg=16, rings=10)
        ball(1.0, (0, -0.06, 0.16), b, scale=(0.26, 0.20, 0.08), seg=16, rings=8, hull=False)
        box((0.05, 0.03, 0.06), (0, 0.13, 0.46), a, bevel=0.01)
        s.pt("seats", [(0, -0.05, 0)])

# ================================================================================================
# LOUNGE

with S("coffee_table", "lounge", fp=(0.80, 0.42), h=0.25) as s:
    box((0.80, 0.42, 0.04), (0, 0, 0.21), wood, bevel=0.015)
    for x in (0.33, -0.33):
        for y in (0.15, -0.15): box((0.04, 0.04, 0.19), (x, y, 0.095), wood2, bevel=0.006)
    for i, (bk, rz) in enumerate(((2, 6), (3, -10))):
        box((0.20, 0.14, 0.03), (-0.20, 0.03, 0.247 + i * 0.03), BOOKS[bk], bevel=0.006, rot=(0, 0, rad(rz)))
    cyl(0.045, 0.08, (0.20, -0.04, 0.27), CUPS[0], seg=12)
    cyl(0.036, 0.003, (0.20, -0.04, 0.311), F("coffee", "#4e3324"), seg=10, hull=False)
    s.pt("steam", (0.20, -0.04, 0.32))

with S("coffee_bar", "lounge", fp=(2.0, 0.50), h=1.25) as s:
    # counter with panels, a worktop, the machine and a shelf of cups on the back
    box((1.96, 0.44, 0.50), (0, 0, 0.25), wood2, bevel=0.01)
    for i in range(5): box((0.35, 0.02, 0.36), (-0.76 + i * 0.38, -0.225, 0.25), wood, bevel=0.008)
    box((2.02, 0.52, 0.05), (0, 0, 0.525), cream, bevel=0.012)
    for x in (0.94, -0.94): box((0.05, 0.05, 0.70), (x, 0.20, 0.90), wood2, bevel=0.008)
    box((1.96, 0.20, 0.04), (0, 0.17, 0.95), wood, bevel=0.008)
    box((1.96, 0.20, 0.04), (0, 0.17, 1.23), wood, bevel=0.008)
    for i in range(7):
        if i == 3: continue
        x = -0.80 + i * 0.145 + (0.16 if i > 3 else 0)
        cyl(0.05, 0.09, (x, 0.12, 1.02), CUPS[i % 4], seg=12)
        if i < 3: cyl(0.05, 0.09, (x, 0.12, 1.115), CUPS[(i + 2) % 4], seg=12)
    for i, c in enumerate(("#7d4b34", "#c99a3e", "#6f8f76")):                              # jars of beans
        cyl(0.065, 0.15, (0.42 + i * 0.17, 0.13, 1.045), T(f"jar{i}", c), seg=12)
        cyl(0.068, 0.03, (0.42 + i * 0.17, 0.13, 1.135), cream, seg=12)
    # espresso machine
    box((0.50, 0.30, 0.08), (-0.42, 0.04, 0.59), T("espbase", "#4b525e"), bevel=0.015)
    box((0.50, 0.14, 0.16), (-0.42, 0.11, 0.70), T("espbase", "#4b525e"), bevel=0.01)
    box((0.52, 0.32, 0.13), (-0.42, 0.04, 0.83), T("esp", "#b5503f"), bevel=0.03, seg=3)
    plane(0.40, 0.03, -0.42, -0.123, 0.82, F("esptrim", "#e8d6b0"))
    for x in (-0.54, -0.30):
        cyl(0.035, 0.05, (x, -0.06, 0.745), steel, seg=10)
        box((0.03, 0.12, 0.025), (x, -0.13, 0.735), dark, bevel=0.006)
    cyl(0.035, 0.055, (-0.54, -0.06, 0.66), CUPS[0], seg=10)
    F("esplight", "#7dffb0"); plane(0.03, 0.03, -0.20, -0.126, 0.82, F("esplight", "#7dffb0"))
    # grinder, cake stand, till-side mug
    box((0.14, 0.16, 0.16), (0.02, 0.06, 0.63), black, bevel=0.015)
    cyl(0.05, 0.12, (0.02, 0.06, 0.77), T("beans", "#8c6244"), r2=0.085, seg=12)
    cyl(0.025, 0.07, (0.45, -0.02, 0.585), cream, seg=10)
    cyl(0.16, 0.02, (0.45, -0.02, 0.625), cream, seg=18)
    for i, (x, y) in enumerate(((0.38, -0.05), (0.50, -0.08), (0.45, 0.06), (0.56, 0.03))):
        ball(0.05, (x, y, 0.655), T("bun", "#c08a4e"), scale=(1, 1, 0.75), seg=10, rings=6)
    cyl(0.05, 0.085, (0.80, -0.08, 0.59), CUPS[1], seg=12)
    cyl(0.04, 0.003, (0.80, -0.08, 0.634), F("coffee", "#4e3324"), seg=10, hull=False)
    s.spots("light", ["esplight"])
    s.pt("steam", [(-0.54, -0.06, 0.72), (0.80, -0.08, 0.65)]); s.pt("stand", [(-0.64, -0.62, 0), (0, -0.62, 0), (0.64, -0.62, 0)])

with S("tv", "lounge", fp=(1.3, 0.40), h=1.2) as s:
    box((1.30, 0.40, 0.30), (0, 0, 0.20), wood, bevel=0.015)
    for x in (0.55, -0.55): box((0.05, 0.30, 0.06), (x, 0, 0.03), dark, bevel=0.008)
    for x in (0.43, -0.43): box((0.38, 0.015, 0.20), (x, -0.20, 0.20), wood2, bevel=0.006)
    box((0.38, 0.02, 0.20), (0, -0.195, 0.20), F("shelfdark", "#221a17"), bevel=0, hull=False)
    box((0.28, 0.06, 0.06), (0, -0.19, 0.14), black, bevel=0.008)                            # a game console
    plane(0.03, 0.02, 0.09, -0.222, 0.14, F("led_g", "#6dffa0"))
    box((0.30, 0.16, 0.02), (0, 0.03, 0.36), black, bevel=0.006); box((0.08, 0.05, 0.10), (0, 0.05, 0.41), black, bevel=0.006)
    box((1.10, 0.06, 0.66), (0, 0.04, 0.80), black, bevel=0.02)
    plane(1.02, 0.58, 0, 0.007, 0.80, SCREEN)
    cyl(0.055, 0.10, (0.53, -0.06, 0.40), M["pot"], seg=10); ball(0.08, (0.53, -0.06, 0.50), M["leaf"], seg=10, rings=7)
    s.rect("screen", ["screen"]); s.pt("glow", (0, 0, 0.8))

with S("jukebox", "lounge", fp=(0.70, 0.46), h=1.2) as s:
    red, trim = T("jukebody", "#8a3f38"), T("juketrim", "#d0a650")
    box((0.70, 0.44, 0.70), (0, 0, 0.35), red, bevel=0.03, seg=3)
    cyl(0.35, 0.44, (0, 0, 0.82), red, axis="Y", seg=28)
    box((0.70, 0.44, 0.22), (0, 0, 0.74), red, bevel=0.0)
    box((0.74, 0.48, 0.06), (0, 0, 0.03), dark, bevel=0.01)
    arc(0.285, 0.05, (0, -0.225, 0.82), F("juke_a", "#ffb45e"), n=18, hull=False)            # lit arch
    for x in (1, -1):
        plane(0.05, 0.34, 0.285 * x, -0.227, 0.65, F("juke_b", "#f07f6a"))
        plane(0.05, 0.26, 0.285 * x, -0.227, 0.33, F("juke_c", "#7fd0c4"))
    cyl(0.22, 0.02, (0, -0.215, 0.82), F("jukewin", "#2a2230"), axis="Y", seg=22, hull=False)
    box((0.42, 0.02, 0.14), (0, -0.215, 0.76), F("jukewin", "#2a2230"), bevel=0, hull=False)
    cyl(0.13, 0.02, (0, -0.222, 0.80), F("disc", "#12131a"), axis="Y", seg=20, hull=False)
    cyl(0.045, 0.02, (0, -0.228, 0.80), F("disclabel", "#e0b050"), axis="Y", seg=12, hull=False)
    box((0.46, 0.06, 0.06), (0, -0.235, 0.60), trim, bevel=0.012)
    for i in range(6): plane(0.04, 0.03, -0.175 + i * 0.07, -0.268, 0.605, PAPERF if i % 2 else F("jukebtn", "#c2453b"))
    plane(0.42, 0.36, 0, -0.222, 0.32, F("jukegrill", "#4a2420"))
    for i in range(6): plane(0.015, 0.34, -0.17 + i * 0.068, -0.227, 0.32, F("jukebar", "#c99a3e"))
    s.spots("lights", ["juke_a", "juke_b", "juke_c"]); s.pt("glow", (0, -0.22, 0.70)); s.pt("notes", (0, 0, 1.28))

with S("bookshelf_low", "lounge", fp=(1.2, 0.34), h=0.7) as s:
    for x in (0.58, -0.58, 0): box((0.04, 0.32, 0.64), (x, 0, 0.32), wood, bevel=0.006)
    box((1.24, 0.34, 0.04), (0, 0, 0.66), wood, bevel=0.008); box((1.2, 0.32, 0.05), (0, 0, 0.025), wood, bevel=0.006)
    box((1.12, 0.02, 0.60), (0, 0.14, 0.34), F("shelfdark", "#221a17"), bevel=0, hull=False)
    box((1.12, 0.28, 0.03), (0, 0, 0.345), wood, bevel=0.005)
    rng = random.Random(19)
    for z in (0.05, 0.36):
        for x0 in (-0.55, 0.03):
            x = x0
            while x < x0 + 0.44:
                w, h = rng.uniform(0.045, 0.07), rng.uniform(0.17, 0.24)
                box((w, 0.20, h), (x + w / 2, -0.02, z + h / 2), rng.choice(BOOKS), bevel=0.006); x += w + 0.004
    for i, bk in enumerate((5, 1)): box((0.20, 0.15, 0.035), (0.34, 0, 0.70 + i * 0.035), BOOKS[bk], bevel=0.006, rot=(0, 0, rad(8 - 14 * i)))
    cyl(0.06, 0.09, (-0.42, 0, 0.725), M["pot"], seg=12)
    for dx, dz, r in ((0, 0.83, 0.075), (-0.07, 0.79, 0.055), (0.07, 0.80, 0.055)): ball(r, (-0.42 + dx, 0, dz), M["leaf"] if r > 0.06 else M["leaf2"], seg=10, rings=7)
    box((0.13, 0.02, 0.14), (0, 0.02, 0.75), mustard, bevel=0.006, rot=(rad(-8), 0, 0)); plane(0.09, 0.10, 0, 0.005, 0.75, F("photo", "#5f86a0"))

with S("plant_big", "lounge", fp=(0.5, 0.5), h=1.4) as s:
    cyl(0.17, 0.26, (0, 0, 0.15), T("basket", "#a5855a"), r2=0.21, seg=16)
    for z in (0.09, 0.16, 0.23): cyl(0.185 + z * 0.1, 0.012, (0, 0, z), F("basketline", "#7d6341"), seg=16, hull=False)
    cyl(0.18, 0.004, (0, 0, 0.283), F("soil", "#3a2a20"), seg=14, hull=False)
    rng = random.Random(4)
    for i in range(11):                                                                     # long arching leaves
        a = i / 11 * math.tau + rng.uniform(-0.15, 0.15); reach, top = rng.uniform(0.24, 0.36), rng.uniform(0.75, 1.20)
        pts = [Vector((math.cos(a) * reach * k * k, math.sin(a) * reach * 0.7 * k * k, 0.28 + (top - 0.28) * (k * 1.25 - 0.35 * k * k))) for k in (0, 0.4, 0.75, 1.0)]
        m = M["leaf"] if i % 3 else M["leaf2"]
        for p0, p1, t in zip(pts, pts[1:], (0.03, 0.075, 0.10)): beam(p0, p1, (t, t * 0.5), m, bevel=0.01)
        ball(1.0, pts[3], m, scale=(0.055, 0.05, 0.065), seg=8, rings=6)

with S("floor_lamp", "lounge", fp=(0.3, 0.3), h=1.3) as s:
    cyl(0.13, 0.03, (0, 0, 0.015), black, seg=16); cyl(0.016, 1.02, (0, 0, 0.53), M["brass"], seg=8)
    cyl(0.20, 0.24, (0, 0, 1.12), F("lampshade", "#f0d49a"), r2=0.13, seg=18)
    cyl(0.205, 0.015, (0, 0, 1.005), F("shadeline", "#c9a566"), seg=18, hull=False)
    s.pt("glow", (0, 0, 1.08)); s.pt("pool", (0, 0, 0))

def rug(shape, w, d, rings):
    """Flat rug: nested shapes from the outside in, each slightly higher."""
    for i, (inset, m) in enumerate(rings):
        if shape == "round": cyl(1.0, 0.004, (0, 0, 0.003 + i * 0.002), m, seg=48, hull=False); CURO()[-1].scale = (w / 2 - inset, d / 2 - inset, 1)
        else: box((w - 2 * inset, d - 2 * inset, 0.004), (0, 0, 0.003 + i * 0.002), m, bevel=0, hull=False)
CURO = lambda: L.CUR["objs"]
with S("rug", "lounge", fp=(2.6, 1.4), h=0.0, layer=0) as s:
    rug("box", 2.6, 1.4, [(0, F("rug0", "#6b4038")), (0.06, F("rug1", "#b08f62")), (0.10, F("rug0", "#6b4038")), (0.20, F("rug2", "#5a3630"))])
    for i in range(7):
        box((0.16, 0.16, 0.004), (-0.84 + i * 0.28, 0, 0.012), F("rug1", "#b08f62"), bevel=0, hull=False, rot=(0, 0, rad(45)))
        box((0.08, 0.08, 0.004), (-0.84 + i * 0.28, 0, 0.014), F("rug0", "#6b4038"), bevel=0, hull=False, rot=(0, 0, rad(45)))
    for x in (1, -1):
        for i in range(12): box((0.05, 0.025, 0.004), (1.315 * x, -0.63 + i * 0.1145, 0.003), F("fringe", "#b9a680"), bevel=0, hull=False)
with S("rug_play", "play", fp=(2.0, 2.0), h=0.0, layer=0) as s:
    rug("round", 2.0, 2.0, [(0, F("ring0", "#3d5a60")), (0.10, F("ring1", "#7f7350")), (0.18, F("ring0", "#3d5a60")), (0.42, F("ring2", "#6b4c44")), (0.50, F("ring0", "#3d5a60"))])
with S("cat_bed", "lounge", fp=(0.52, 0.42), h=0.1) as s:
    cyl(0.26, 0.07, (0, 0, 0.045), teal, seg=20); CURO()[-1].scale = (1, 0.8, 1)
    cyl(0.20, 0.01, (0, 0, 0.083), F("catcush", "#c9b48a"), seg=20, hull=False); CURO()[-1].scale = (1, 0.78, 1)
    s.pt("cat", (0, -0.06, 0.05))

# ================================================================================================
# PLAYGROUND

with S("arcade", "play", fp=(0.62, 0.66), h=1.45) as s:
    side, body = T("arcside", "#3d4f78"), T("arcbody", "#2c3350")
    for x in (0.29, -0.29):
        box((0.04, 0.40, 1.42), (x, 0.11, 0.71), side, bevel=0.01); box((0.04, 0.60, 0.44), (x, -0.02, 0.22), side, bevel=0.01)
    box((0.56, 0.38, 1.38), (0, 0.13, 0.69), body, bevel=0.006)
    box((0.56, 0.28, 0.38), (0, -0.16, 0.19), body, bevel=0.006)
    box((0.60, 0.30, 0.05), (0, -0.18, 0.41), T("arcpanel", "#4a587f"), bevel=0.012)           # control panel
    cyl(0.012, 0.09, (-0.15, -0.20, 0.47), steel, seg=8); ball(0.035, (-0.15, -0.20, 0.53), T("stick", "#d05a48"), seg=10, rings=7)
    for i, c in enumerate(("#e0b050", "#6fc2b4", "#e07a5a")): cyl(0.026, 0.02, (0.04 + i * 0.08, -0.20 + (i % 2) * 0.03, 0.442), F(f"arcb{i}", c), seg=8, hull=False)
    box((0.50, 0.04, 0.46), (0, -0.065, 0.84), black, bevel=0.015); plane(0.42, 0.38, 0, -0.09, 0.84, SCREEN)
    box((0.58, 0.10, 0.20), (0, -0.09, 1.28), T("marquee", "#b5823e"), bevel=0.012)
    for dx, dz, m in ((-0.18, 0, 0), (-0.11, 0.03, 0), (0.14, 0, 2), (0.07, -0.02, 2), (0.0, 0.0, 1)): plane(0.05, 0.05, dx, -0.145, 1.28 + dz, BULB[m])
    for x in (-0.10, 0.10): plane(0.09, 0.13, x, -0.303, 0.20, F("coin", "#1a1f33")); plane(0.03, 0.04, x, -0.307, 0.21, F("coinlit", "#f09a58"))
    s.rect("screen", ["screen"]); s.spots("bulbs", BULBS + ["coinlit"]); s.pt("stand", [(0, -0.56, 0)]); s.pt("glow", (0, -0.2, 0.84))

with S("pingpong_table", "play", fp=(1.9, 1.0), h=0.48) as s:
    top, line = T("pptop", "#3f7a68"), F("ppline", "#dfe6dc")
    for x in (0.80, -0.80):
        for y in (0.38, -0.38): box((0.05, 0.05, 0.32), (x, y, 0.16), black, bevel=0.006)
    box((1.90, 1.00, 0.045), (0, 0, 0.34), top, bevel=0.008)
    for y in (0.48, -0.48): box((1.88, 0.02, 0.004), (0, y, 0.365), line, bevel=0, hull=False)
    for x in (0.93, -0.93): box((0.02, 0.98, 0.004), (x, 0, 0.365), line, bevel=0, hull=False)
    box((1.86, 0.014, 0.004), (0, 0, 0.365), line, bevel=0, hull=False)
    box((0.025, 1.08, 0.11), (0, 0, 0.42), T("ppnet", "#cfd6da"), bevel=0.004)
    s.pt("players", [(-1.22, -0.04, 0), (1.22, -0.04, 0)]); s.pt("ball", [(-0.95, -0.04, 0.46), (0.95, -0.04, 0.46)]); s.pt("bounce", (0, -0.04, 0.36))

with S("play_sign", "play", fp=(1.1, 0.06), h=1.22) as s:                                     # hangs on the wall
    box((1.10, 0.05, 0.42), (0, 0, 1.0), wood2, bevel=0.015); box((1.02, 0.02, 0.34), (0, -0.025, 1.0), F("signface", "#2b2a38"), bevel=0, hull=False)
    px = 0.0358
    for li, ch in enumerate("PLAY"):
        for r, row in enumerate(PIX[ch].split()):
            for c, on in enumerate(row):
                if on == "1": plane(px, px, (-7 + li * 4 + c) * px, -0.04, 1.0 + (2 - r) * px, F(f"letter{li}", ("#f0b96a", "#7fcabb", "#ef8f72", "#b9a0e0")[li]))
    for i in range(8):
        for z in (0.865, 1.135): plane(0.03, 0.03, -0.455 + i * 0.13, -0.04, z, BULB[0])
    s.spots("bulbs", ["bulb_y"]); s.rect("face", [f"letter{i}" for i in range(4)])

with S("easel_toy", "play", fp=(0.6, 0.45), h=0.95) as s:
    for x in (1, -1): beam((0.27 * x, -0.16, 0), (0.20 * x, 0.0, 0.92), 0.04, wood)
    beam((0, 0.22, 0), (0, 0.02, 0.85), 0.035, wood)
    pv = piv((0, -0.08, 0.35)); pv.rotation_euler = (rad(-10), 0, 0)
    box((0.60, 0.06, 0.04), (0, -0.11, 0.34), wood, parent=pv, bevel=0.008)
    box((0.50, 0.02, 0.42), (0, -0.09, 0.58), T("kidpaper", "#e6ddc8"), parent=pv, bevel=0.005)
    pic = lambda w, h, x, z, c, **k: plane(w, h, x, -0.104, z, F("kid" + c, c), parent=pv, **k)
    pic(0.44, 0.09, 0, 0.43, "#7fae74"); pic(0.16, 0.14, -0.06, 0.53, "#d9745a"); pic(0.05, 0.08, -0.06, 0.50, "#6b4434")
    plane(0.13, 0.13, -0.06, -0.103, 0.60, F("kid#8a5a9a", "#8a5a9a"), parent=pv, rot=(0, rad(45), 0))
    ball(0.045, (0.15, -0.10, 0.70), F("kid#f0c050", "#f0c050"), parent=pv, scale=(1, 0.15, 1), seg=12, rings=6, hull=False)
    for i, c in enumerate(("#d05a48", "#e0b050", "#5f9a98")): cyl(0.028, 0.05, (-0.12 + i * 0.12, -0.12, 0.385), T(f"paint{i}", c), parent=pv, seg=8)

with S("robot_toy", "play", fp=(0.34, 0.3), h=0.55) as s:
    rb, rb2 = T("robo", "#9fb0b8"), T("robo2", "#d08a4a")
    for x in (0.07, -0.07): box((0.09, 0.14, 0.06), (x, -0.01, 0.03), black, bevel=0.012); cyl(0.025, 0.06, (x, 0, 0.08), steel, seg=8)
    box((0.24, 0.18, 0.16), (0, 0, 0.18), rb2, bevel=0.025); box((0.22, 0.17, 0.14), (0, 0, 0.345), rb, bevel=0.03)
    for x in (1, -1): beam((0.135 * x, 0, 0.23), (0.17 * x, -0.04, 0.12), 0.04, rb, bevel=0.01)
    plane(0.16, 0.07, 0, -0.087, 0.35, F("roboface", "#1b2430"))
    for x in (0.04, -0.04): plane(0.03, 0.035, x, -0.092, 0.35, F("roboeye", "#8ff0dc"))
    plane(0.08, 0.06, 0, -0.092, 0.18, cream); cyl(0.008, 0.08, (0, 0, 0.45), steel, seg=6); ball(0.026, (0, 0, 0.50), F("roboled", "#ff9a6a"), seg=8, rings=6)
    s.spots("eyes", ["roboeye"]); s.spots("led", ["roboled"])

with S("toy_blocks", "play", fp=(0.46, 0.34), h=0.36) as s:
    B = [T(f"block{i}", c) for i, c in enumerate(("#c96a50", "#d8aa4c", "#5f9a98", "#8a78b0"))]
    for x, y, z, r, i in ((-0.13, 0.04, 0.07, 8, 0), (0.05, 0.06, 0.07, -5, 2), (-0.04, 0.05, 0.21, 14, 1), (0.16, -0.08, 0.07, 25, 3)):
        box((0.135, 0.135, 0.135), (x, y, z), B[i], bevel=0.012, rot=(0, 0, rad(r)))
    cyl(0.07, 0.12, (-0.12, -0.12, 0.06), B[2], r2=0.004, seg=12)

# ================================================================================================
# ROOM: warm walls on the office's wall grid, floor tiles

WARM = dict(face=T("wallwarm", "#4b3d40"), cap=T("capwarm", "#6d5750"), skirt=T("skirtwarm", "#33261f"), wainscot=F("wainwarm", "#54392a"))
def warm_wall(mid=None):
    ws = wall_with_neighbours(mid, **WARM)
    clear = lambda x: not mid or abs(x) > 0.5                                               # not across a window
    for i in range(24):
        if clear(x := -1.4375 + i * 0.125): plane(0.012, 0.50, x, -0.062, 1.10, F("papers", "#544549"))           # paper stripes
    for i in range(12):
        x = -1.375 + i * 0.25
        if clear(x): plane(0.014, 0.62, x, -0.066, 0.43, F("wainline", "#452e22"))                                   # panelling
    for i in range(3):
        if clear(i - 1): plane(1.0, 0.035, i - 1, -0.068, 0.815, F("rail", "#7a5238"))
    return ws
def warm_window(ws):
    window_mid(ws)
    for x in (1, -1): box((0.16, 0.05, 0.84), (0.43 * x, -0.10, 0.84), T("curtain", "#a0583f"), bevel=0.02, seg=3)
    box((1.0, 0.05, 0.05), (0, -0.09, 1.28), wood, bevel=0.01)

with S("wall_lounge", "room", fp=(1.0, 0.12), h=1.4, tile="x") as s:
    warm_wall(); s.d["crop"] = dict(x=(-0.5, 0.5))
with S("wall_lounge_window", "room", fp=(1.0, 0.12), h=1.4, tile="x") as s:
    warm_wall(warm_window); s.d["crop"] = dict(x=(-0.5, 0.5)); s.rect("sky", ["sky0", "sky1", "sky2"])
for state, ang in (("closed", 0), ("ajar", 32), ("open", 82)):
    with S(f"door_lounge_{state}", "room", fp=(1.0, 0.12), h=1.4, tile="x") as s:
        warm_wall(door_mid(ang, WARM["cap"])); s.d["crop"] = dict(x=(-0.5, 0.5))
with S("wall_lounge_side", "room", fp=(0.12, 1.0), h=1.4, tile="y") as s:
    box((0.12, 3.0, 1.4), (0, 0, 0.7), WARM["face"], bevel=0.006); box((0.15, 3.0, 0.04), (0, 0, 1.42), WARM["cap"], bevel=0.006)
    s.d["crop"] = dict(yrow=((0, 0.5, 1.44), (0, -0.5, 1.44)))
with S("wall_lounge_post", "room", fp=(0.16, 0.16), h=1.4) as s: box((0.16, 0.16, 1.45), (0, 0, 0.725), WARM["cap"], bevel=0.01)

FLOORS = {"lounge": ("wood", dict(base="#54392a", alt="#4d3426", seam="#3a271d", grain="#472f22")),
          "play": ("carpet", dict(base="#3c4443", alt="#424b49", seam="#363d3c", grain="#4d5753"))}
for k, (_, c) in FLOORS.items():
    for kk, h in c.items(): R.addpal(f"floor_{k}.{kk}", R.to255(R.h2srgb(h)))
tile = lambda p, c, seed: (lambda s: floor_tile(p, s, c, seed))
TILES = {f"floor_{k}": tile(p, c, 11 + i) for i, (k, (p, c)) in enumerate(FLOORS.items())}

build("lounge", ONLY, TILES)

# ================================================================================================
# THE CAT (side view, looks right; origin = on the floor between its feet). A fresh registry.

SPR.clear(); ORDER.clear()
fur, fur2, pale = T("catfur", "#d98e4a"), F("catstripe", "#a9622c"), T("catpale", "#f3dfc0")
EYE, PINK = F("cateye", "#1b1d26"), F("catpink", "#d98078")

def cat_head(x, y, z, pv=None, shut=False, turn=-34):
    """Round head turned a little toward the camera (turn about Z at the neck)."""
    h = piv((x, y, z), pv); h.rotation_euler = (0, 0, rad(turn))                            # face on local +X
    k = dict(parent=h)
    ball(1.0, (x, y, z), fur, scale=(0.115, 0.12, 0.105), seg=14, rings=10, **k)
    for s_ in (1, -1):
        cyl(0.045, 0.085, (x - 0.005, y + 0.07 * s_, z + 0.10), fur, r2=0.004, seg=6, **k)
        if shut: box((0.02, 0.05, 0.014), (x + 0.108, y + 0.052 * s_, z + 0.01), EYE, bevel=0, hull=False, **k)
        else: box((0.03, 0.034, 0.05), (x + 0.10, y + 0.052 * s_, z + 0.015), EYE, bevel=0, hull=False, **k)
    ball(1.0, (x + 0.085, y, z - 0.035), pale, scale=(0.045, 0.055, 0.035), seg=10, rings=6, hull=False, **k)
    box((0.02, 0.028, 0.018), (x + 0.132, y, z - 0.018), PINK, bevel=0, hull=False, **k)
    for i in (-1, 0, 1): box((0.06, 0.014, 0.02), (x + 0.02, y + 0.035 * i, z + 0.103), fur2, bevel=0, hull=False, **k)
    return h

def tail(pts, r=0.032):
    for p0, p1 in zip(pts, pts[1:]): beam(p0, p1, r * 1.7, fur, bevel=0.012); ball(r, p1, fur, seg=8, rings=6)
    ball(r * 1.05, pts[-1], pale, seg=8, rings=6)

def body_stripes(cx, cz, rx, rz, xs):
    for x in xs:
        z = cz + rz * math.sqrt(max(0.05, 1 - ((x - cx) / rx) ** 2))
        box((0.026, 0.11, 0.012), (x, -0.02, z), fur2, bevel=0, hull=False); box((0.026, 0.012, 0.07), (x, -0.094, z - 0.065), fur2, bevel=0, hull=False)

def leg(x, y, top, swing):
    pv = piv((x, y, top)); pv.rotation_euler = (0, rad(swing), 0)
    box((0.055, 0.055, top - 0.02), (x, y, (top - 0.02) / 2 + 0.02), fur, parent=pv, bevel=0.018); ball(1.0, (x + 0.01, y, 0.022), pale, parent=pv, scale=(0.042, 0.034, 0.024), seg=8, rings=5)

class Cat(S):
    """A cat frame, built at a comfortable size and shrunk to fit beside people."""
    def __init__(self, name, anim): super().__init__(f"cat_{name}", "cat", fp=(0.40, 0.18), h=0.36, anim=anim)
    def __exit__(self, *a):
        for o in {o.parent or o for o in self.d["objs"]}: o.scale *= 0.82; o.location *= 0.82
        super().__exit__(*a)
for i in range(4):
    with Cat(f"walk_{i}", "walk") as s:
        a, bob = (26, 0, -26, 0)[i], (0, 0.012, 0, 0.012)[i]
        for x, y, k in ((0.12, -0.05, 1), (0.12, 0.05, -1), (-0.14, -0.05, -1), (-0.14, 0.05, 1)): leg(x, y, 0.17, a * k)
        ball(1.0, (0, 0, 0.215 + bob), fur, scale=(0.225, 0.095, 0.09), seg=16, rings=10)
        body_stripes(0, 0.213 + bob, 0.225, 0.09, (-0.11, -0.03, 0.05))
        cat_head(0.245, -0.01, 0.325 + bob)
        w = (0.03, 0.0, -0.03, 0.0)[i]
        tail([(-0.20, 0, 0.24 + bob), (-0.29, 0.02, 0.30), (-0.31 + w, 0.03, 0.40), (-0.27 + w * 1.6, 0.03, 0.48)])
for i in range(2):
    with Cat(f"sit_{i}", "sit") as s:
        ball(1.0, (-0.05, 0, 0.13), fur, scale=(0.15, 0.12, 0.13), seg=16, rings=10)
        pv = piv((-0.02, 0, 0.15)); pv.rotation_euler = (0, rad(18), 0)
        ball(1.0, (0.0, 0, 0.22), fur, parent=pv, scale=(0.095, 0.095, 0.16), seg=14, rings=10)
        ball(1.0, (0.06, -0.02, 0.20), pale, parent=pv, scale=(0.05, 0.065, 0.10), seg=10, rings=8, hull=False)
        for y in (-0.045, 0.045): leg(0.09, y, 0.17, 0)
        for dz in (0.16, 0.20): box((0.07, 0.012, 0.022), (-0.11, -0.105, dz - 0.03), fur2, bevel=0, hull=False)
        cat_head(0.075, -0.01, 0.40, turn=(-48, -70)[i])
        tail([(-0.17, -0.02, 0.05), (-0.20, -0.11, 0.04), (-0.10, -0.19, 0.04), (0.02, -0.20, (0.04, 0.09)[i])])
for i in range(2):
    with Cat(f"sleep_{i}", "sleep") as s:                        # a loaf curled round its tail
        z = (0.085, 0.095)[i]
        ball(1.0, (-0.03, 0.02, z), fur, scale=(0.205, 0.15, z), seg=18, rings=10)
        for x in (-0.12, -0.04, 0.04): box((0.026, 0.13, 0.012), (x, 0.0, 2 * z - 0.006 - abs(x + 0.04) * 0.25), fur2, bevel=0, hull=False)
        cat_head(0.13, -0.09, 0.095, shut=True, turn=-62)
        tail([(-0.20, -0.02, 0.05), (-0.20, -0.12, 0.04), (-0.10, -0.185, 0.04), (0.02, -0.20, 0.04)])
for i in range(2):
    with Cat(f"stretch_{i}", "stretch") as s:                    # chest low, hips high
        k = (0.6, 1.0)[i]
        for y in (-0.05, 0.05):
            leg(-0.15, y, 0.18, 0)
            beam((0.10, y, 0.09), (0.20 + 0.07 * k, y, 0.03), 0.05, fur, bevel=0.015); ball(1.0, (0.22 + 0.07 * k, y, 0.025), pale, scale=(0.04, 0.034, 0.024), seg=8, rings=5)
        pv = piv((-0.14, 0, 0.23)); pv.rotation_euler = (0, rad(20 * k), 0)
        ball(1.0, (0.0, 0, 0.225), fur, parent=pv, scale=(0.235, 0.095, 0.085), seg=16, rings=10)
        for x in (-0.11, -0.03, 0.05): box((0.026, 0.11, 0.012), (x, -0.02, 0.305), fur2, parent=pv, bevel=0, hull=False)
        cat_head(0.21, -0.02, 0.235 - 0.05 * k, shut=i == 1)
        tail([(-0.20, 0, 0.27), (-0.27, 0.02, 0.34), (-0.26, 0.03, 0.44), (-0.20 - 0.03 * k, 0.03, 0.50)])

build("cat", ONLY, anims={"walk": {"frames": 4, "fps": 7}, "sit": {"frames": 2, "fps": 0.4}, "sleep": {"frames": 2, "fps": 0.6}, "stretch": {"frames": 2, "fps": 1.2}}, facing="right")
