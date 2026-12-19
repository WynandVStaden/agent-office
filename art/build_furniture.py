# Agent Office art lab: FURNITURE + PROPS, built from code in Blender with the shared lib_render
# pipeline (same camera, toon bands, 1px ink, 4x render + palette snap + mode downsample).
#
# Run (from the repo root): /Applications/Blender.app/Contents/MacOS/Blender -b --python art/build_furniture.py
#        ... --python art/build_furniture.py -- --only=desk_up,server_rack     (render a subset, quick look -> art/tmp/partial/)
# Out:   public/art/furniture_1x.png, public/art/furniture_2x.png, public/art/furniture.json
#
# Conventions (also written into furniture.json -> "conventions"):
#  * Every sprite has an ANCHOR: the pixel (inside the sprite rect) where its world origin lands.
#    Draw a sprite at screen (X - anchor.x, Y - anchor.y) to put its origin at (X, Y).
#  * Pieces of one composition (a cubicle, the review table, the lead desk) share one origin, so
#    drawing them all at the same (X, Y) in the listed order stacks them correctly.
#  * Points are offsets from the anchor in 1x px (dx right, dy down); multiply by 2 for the 2x sheet.
#    Detected rects/spots (screen, LEDs, plate) are given per scale because pixel rounding differs.
#  * The 2x sheet is exactly the 1x layout doubled (same rects x2).
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib_props import *
import lib_render as R

ONLY = only_arg()

# ================================================================================================
# CUBICLE (origin = cubicle centre on the floor; 1.5 x 1.1 units; back panel at +Y)

CUB_W, PANEL_H, BACK_Y = 1.50, 0.95, 0.52
SEAT_UP, SEAT_DOWN = (0, -0.27, 0), (0, 0.22, 0)

with S("cub_back", "cubicle", fp=(CUB_W, 0.06), h=PANEL_H, layer=0) as s:
    box((CUB_W, 0.06, PANEL_H), (0, BACK_Y, PANEL_H / 2), M["panel"], bevel=0.01)
    box((CUB_W + 0.02, 0.08, 0.035), (0, BACK_Y, PANEL_H + 0.01), M["cap"], bevel=0.008)
    box((CUB_W - 0.04, 0.004, 0.012), (0, BACK_Y - 0.032, 0.30), F("panelseam", "#2d3846"), bevel=0, hull=False)
for side, x in (("l", -CUB_W / 2), ("r", CUB_W / 2)):
    with S(f"cub_side_{side}", "cubicle", fp=(0.06, 1.1), h=PANEL_H, layer=0) as s:
        box((0.06, 1.04, PANEL_H), (x, 0.0, PANEL_H / 2), M["panel"], bevel=0.01)
        box((0.08, 1.06, 0.035), (x, 0.0, PANEL_H + 0.01), M["cap"], bevel=0.008)
with S("cub_shell", "cubicle", fp=(CUB_W, 1.1), h=PANEL_H, layer=0) as s:
    s.include("cub_back", "cub_side_l", "cub_side_r")

with S("pinboard", "cubicle", fp=(0.36, 0.02), h=0.83, layer=1) as s:
    box((0.38, 0.015, 0.23), (0.40, BACK_Y - 0.038, 0.71), M["cork"], bevel=0.004)
    for i, (x, z, w, h, m) in enumerate(((0.30, 0.75, 0.09, 0.08, NOTES[3]), (0.42, 0.68, 0.08, 0.08, NOTES[0]),
                                         (0.52, 0.75, 0.08, 0.09, NOTES[1]), (0.38, 0.64, 0.10, 0.05, NOTES[2]))):
        box((w, 0.01, h), (x, BACK_Y - 0.048, z), m, bevel=0, hull=False)
        box((0.018, 0.01, 0.018), (x, BACK_Y - 0.054, z + h / 2 - 0.015), RED, bevel=0, hull=False)

def desk_props_slots(s, cy, facing):
    z = 0.42
    if facing < 0:
        sl = {"L": (-0.40, cy - 0.12), "R": (0.40, cy - 0.12), "BL": (-0.41, cy + 0.14), "BR": (0.41, cy + 0.14)}
    else:
        sl = {"L": (-0.40, cy + 0.12), "R": (0.40, cy + 0.12), "FL": (-0.38, cy - 0.14), "FR": (0.38, cy - 0.14)}
    for k, (x, y) in sl.items(): s.pt("slot" + k, (x, y, z))

with S("desk_up", "cubicle", fp=(1.10, 0.56), h=0.94, layer=2) as s:
    cy = 0.20
    desk(cy, -1)
    monitor(0, 0.34, 0.52, 0.33, 0.775, -1)
    box((0.34, 0.12, 0.022), (0, 0.03, 0.431), M["kbd"], bevel=0.006)
    box((0.30, 0.08, 0.004), (0, 0.03, 0.443), F("keys", "#3b4554"), bevel=0, hull=False)
    box((0.045, 0.07, 0.02), (0.26, 0.03, 0.43), M["kbd"], bevel=0.008)
    s.rect("screen", ["screen"]); s.pt("seat", SEAT_UP); s.pt("screenCenter", (0, 0.316, 0.78))
    desk_props_slots(s, cy, -1)

with S("desk_down", "cubicle", fp=(1.10, 0.56), h=0.94, layer=4) as s:
    cy = -0.22
    desk(cy, +1)
    monitor(0, -0.36, 0.52, 0.33, 0.775, +1)
    box((0.34, 0.12, 0.022), (0, -0.10, 0.431), M["kbd"], bevel=0.006)
    box((0.045, 0.07, 0.02), (-0.26, -0.10, 0.43), M["kbd"], bevel=0.008)
    s.pt("seat", SEAT_DOWN); s.pt("screenCenter", (0, -0.334, 0.78)); s.pt("glow", (0, -0.30, 0.95))
    desk_props_slots(s, cy, +1)

with S("chair_up_base", "cubicle", fp=(0.4, 0.4), h=0.3, layer=3) as s:
    chair(SEAT_UP[0], SEAT_UP[1] - 0.03, -1, "base")
with S("chair_up_back", "cubicle", fp=(0.4, 0.1), h=0.45, layer=6) as s:
    chair(SEAT_UP[0], SEAT_UP[1] - 0.03, -1, "back")
with S("chair_up", "cubicle", fp=(0.4, 0.4), h=0.45, layer=3) as s:
    s.include("chair_up_base", "chair_up_back")
with S("chair_down", "cubicle", fp=(0.4, 0.4), h=0.45, layer=3) as s:
    chair(SEAT_DOWN[0], SEAT_DOWN[1] + 0.03, +1, "base"); chair(SEAT_DOWN[0], SEAT_DOWN[1] + 0.03, +1, "back")

# ================================================================================================
# DESK PROPS (origin = base centre of the prop; place on a desk slot)

with S("prop_books", "prop", fp=(0.22, 0.16), h=0.11) as s:
    for i, (c, rz, dx) in enumerate(((0, 4, 0), (1, -8, 0.01), (2, 6, -0.008))):
        box((0.21, 0.15, 0.034), (dx, 0, 0.018 + i * 0.035), BOOKS[c], bevel=0.006, rot=(0, 0, math.radians(rz)))
        box((0.19, 0.135, 0.026), (dx + 0.014, 0.002, 0.018 + i * 0.035), PAPERF, bevel=0, hull=False, rot=(0, 0, math.radians(rz)))
with S("prop_tablet", "prop", fp=(0.27, 0.2), h=0.02) as s:
    box((0.26, 0.17, 0.014), (0, 0, 0.007), T("tablet", "#2a2f38"), bevel=0.006)
    box((0.18, 0.12, 0.004), (0.02, 0.005, 0.0145), F("tablet_area", "#3a4456"), bevel=0, hull=False)
    box((0.02, 0.10, 0.004), (-0.10, 0.0, 0.0145), F("tablet_keys", "#46526a"), bevel=0, hull=False)
    cyl(0.008, 0.15, (0.02, -0.105, 0.01), M["mug"], axis="X", seg=6)
with S("prop_monitor2_up", "prop", fp=(0.3, 0.12), h=0.41) as s:
    box((0.30, 0.035, 0.21), (0, 0.02, 0.30), M["bezel"], bevel=0.01)
    box((0.26, 0.01, 0.17), (0, 0.0, 0.305), SCREEN, bevel=0, hull=False)
    box((0.04, 0.03, 0.19), (0, 0.045, 0.105), M["bezel"], bevel=0.005)
    box((0.16, 0.10, 0.02), (0, 0.04, 0.01), M["bezel"], bevel=0.006)
    s.rect("screen", ["screen"])
with S("prop_monitor2_down", "prop", fp=(0.3, 0.12), h=0.41) as s:
    box((0.30, 0.035, 0.21), (0, -0.02, 0.30), M["bezel"], bevel=0.01)
    box((0.21, 0.04, 0.14), (0, -0.045, 0.29), M["monback"], bevel=0.012)
    box((0.04, 0.03, 0.19), (0, -0.045, 0.105), M["bezel"], bevel=0.005)
    box((0.16, 0.10, 0.02), (0, -0.04, 0.01), M["bezel"], bevel=0.006)
    s.pt("glow", (0, 0.0, 0.32))
with S("prop_chart", "prop", fp=(0.22, 0.1), h=0.19) as s:
    pv = piv((0, 0, 0)); pv.rotation_euler = (math.radians(-14), 0, 0)
    box((0.22, 0.015, 0.16), (0, 0, 0.085), T("chartcard", "#dfe4ea"), parent=pv, bevel=0.004)
    for i, (h, m) in enumerate(((0.05, "#4f8fe0"), (0.08, "#5fb8a8"), (0.06, "#4f8fe0"), (0.11, "#e0a84f"))):
        box((0.03, 0.01, h), (-0.06 + i * 0.04, -0.01, 0.03 + h / 2), F(f"bar{m}", m), parent=pv, bevel=0, hull=False)
    box((0.17, 0.01, 0.006), (0, -0.01, 0.028), INKF, parent=pv, bevel=0, hull=False)
    beam((0, 0.0, 0.01), (0, 0.06, 0.0), 0.012, M["metal"])
with S("prop_clipboard", "prop", fp=(0.2, 0.25), h=0.03) as s:
    rz = (0, 0, math.radians(9))
    box((0.17, 0.23, 0.01), (0, 0, 0.005), T("clipb", "#8a6a48"), bevel=0.004, rot=rz)
    box((0.14, 0.18, 0.004), (0.002, -0.012, 0.012), PAPERF, bevel=0, hull=False, rot=rz)
    for i in range(4):
        box((0.10 - (i % 2) * 0.03, 0.008, 0.002), (-0.003 + 0.0035 * i, -0.06 + i * 0.03, 0.0145), TEXTF, bevel=0, hull=False, rot=rz)
    box((0.07, 0.03, 0.018), (-0.016, 0.105, 0.016), M["steel"], bevel=0.005, rot=rz)
with S("prop_padlock", "prop", fp=(0.1, 0.06), h=0.14) as s:
    box((0.13, 0.06, 0.11), (0, 0, 0.055), M["brass"], bevel=0.018)
    arc(0.042, 0.018, (0, 0, 0.11), M["steel"], n=10)
    box((0.02, 0.01, 0.04), (0, -0.031, 0.05), INKF, bevel=0, hull=False)
with S("prop_redpen", "prop", fp=(0.24, 0.24), h=0.03) as s:
    for i, rz in enumerate((-6, 5, -2)):
        box((0.16, 0.21, 0.004), (0.005 * i, 0.004 * i, 0.003 + i * 0.005), PAPERF, bevel=0, rot=(0, 0, math.radians(rz)))
    for i in range(5):
        box((0.11 - (i % 3) * 0.025, 0.007, 0.002), (-0.01, 0.06 - i * 0.03, 0.0145), TEXTF, bevel=0, hull=False)
    box((0.04, 0.008, 0.002), (0.035, 0.045, 0.0155), RED, bevel=0, hull=False)
    box((0.03, 0.03, 0.002), (-0.04, -0.03, 0.0155), RED, bevel=0, hull=False)
    cyl(0.009, 0.15, (0.03, -0.03, 0.03), T("redpen", "#d03a30"), axis="X", seg=6)
with S("prop_notebook_tea", "prop", fp=(0.3, 0.22), h=0.07) as s:
    box((0.15, 0.20, 0.022), (-0.05, 0, 0.011), T("notebook", "#3f5f7f"), bevel=0.006, rot=(0, 0, math.radians(-7)))
    box((0.012, 0.205, 0.004), (-0.01, 0, 0.0235), F("nb_band", "#1f2f40"), bevel=0, hull=False, rot=(0, 0, math.radians(-7)))
    cyl(0.06, 0.008, (0.10, -0.02, 0.004), M["mug"], seg=12)
    cyl(0.038, 0.05, (0.10, -0.02, 0.033), M["mug"], seg=10)
    cyl(0.032, 0.003, (0.10, -0.02, 0.058), F("tea", "#a8743c"), seg=10, hull=False)
    arc(0.017, 0.01, (0.14, -0.02, 0.035), M["mug"], a0=-math.pi / 2, a1=math.pi / 2, n=6)
    s.pt("steam", (0.10, -0.02, 0.07))
with S("prop_box_small", "prop", fp=(0.14, 0.12), h=0.1) as s:
    box((0.14, 0.12, 0.10), (0, 0, 0.05), M["card"], bevel=0.006)
    box((0.03, 0.125, 0.004), (0, 0, 0.1005), F("tape", "#d2b88a"), bevel=0, hull=False)
with S("prop_mug", "prop", fp=(0.1, 0.08), h=0.09) as s:
    cyl(0.048, 0.10, (0, 0, 0.05), T("mugblue", "#5a7fa8"), seg=12)
    cyl(0.04, 0.003, (0, 0, 0.10), F("coffee", "#4e3324"), seg=10, hull=False)
    arc(0.026, 0.014, (0.048, 0, 0.052), T("mugblue", "#5a7fa8"), a0=-math.pi / 2, a1=math.pi / 2, n=6)
    s.pt("steam", (0, 0, 0.105))
with S("prop_plant", "prop", fp=(0.13, 0.13), h=0.2) as s:
    cyl(0.055, 0.08, (0, 0, 0.04), M["pot"])
    cyl(0.047, 0.004, (0, 0, 0.081), F("soil", "#3a2a20"), hull=False)
    for i, (x, y, z, r) in enumerate(((0, 0, 0.13, 0.065), (-0.045, -0.02, 0.105, 0.05), (0.045, 0.015, 0.11, 0.05), (0.01, -0.035, 0.16, 0.04))):
        ball(r, (x, y, z), M["leaf"] if i % 2 == 0 else M["leaf2"], seg=8, rings=6)

# ================================================================================================
# SECTION FURNITURE (origin = footprint centre on the floor; front faces the camera, -Y)

with S("bookshelf", "section", fp=(1.0, 0.34), h=1.32) as s:
    wood, dark = T("shelfwood", "#5d4636"), T("shelfback", "#3a2c22")
    for x in (1, -1): box((0.04, 0.34, 1.30), (0.48 * x, 0, 0.65), wood, bevel=0.006)
    box((1.0, 0.34, 0.04), (0, 0, 1.30), wood, bevel=0.006)
    box((1.0, 0.34, 0.08), (0, 0, 0.04), wood, bevel=0.006)
    box((0.92, 0.02, 1.22), (0, 0.155, 0.65), dark, bevel=0.0, hull=False)
    rng = random.Random(7)
    for zi, z in enumerate((0.08, 0.40, 0.72, 1.04)):
        if zi: box((0.92, 0.30, 0.03), (0, 0, z - 0.015), wood, bevel=0.005)
        x = -0.44
        while x < 0.40:
            w = rng.uniform(0.04, 0.065); h = rng.uniform(0.17, 0.25)
            if rng.random() < 0.10: x += 0.06; continue
            lean = math.radians(12) if rng.random() < 0.08 else 0
            box((w, 0.20, h), (x + w / 2, -0.01, z + h / 2), rng.choice(BOOKS), bevel=0.006, rot=(0, lean, 0))
            x += w + 0.004
        if zi == 2:
            ball(0.05, (0.36, -0.02, z + 0.05), M["leaf"], seg=8, rings=6)
with S("server_rack", "section", fp=(0.62, 0.62), h=1.45) as s:
    body, unit = T("rack", "#232a34"), T("rackunit", "#323b49")
    box((0.62, 0.62, 1.42), (0, 0, 0.71), body, bevel=0.012)
    box((0.62, 0.62, 0.03), (0, 0, 1.435), T("racktop", "#2c3440"), bevel=0.008)
    vent = F("rackvent", "#1a2029")
    leds = [F("led_g", "#6dffa0"), F("led_a", "#ffc95a"), F("led_b", "#6ac8ff")]
    rng = random.Random(3)
    for i in range(7):
        z = 0.16 + i * 0.172
        box((0.52, 0.02, 0.14), (0, -0.315, z), unit, bevel=0.005)
        for k in range(3):
            box((0.22, 0.004, 0.012), (0.08, -0.327, z - 0.035 + k * 0.03), vent, bevel=0, hull=False)
        for k in range(rng.choice((2, 3))):
            box((0.036, 0.008, 0.032), (-0.20 + k * 0.055, -0.328, z + 0.02), leds[(i + k) % 3 if k else 0], bevel=0, hull=False)
    s.spots("leds", ["led_g", "led_a", "led_b"])
with S("chartboard", "section", fp=(0.8, 0.5), h=1.45) as s:
    wood = T("easel", "#6a5442")
    beam((-0.30, -0.12, 0.0), (-0.20, 0.0, 1.40), 0.04, wood)
    beam((0.30, -0.12, 0.0), (0.20, 0.0, 1.40), 0.04, wood)
    beam((0.0, 0.30, 0.0), (0.0, 0.02, 1.30), 0.035, wood)
    pv = piv((0, -0.06, 0.55)); pv.rotation_euler = (math.radians(-9), 0, 0)
    box((0.76, 0.03, 0.06), (0, -0.09, 0.56), wood, parent=pv, bevel=0.008)
    box((0.72, 0.025, 0.56), (0, -0.07, 0.87), T("chartpaper", "#dfe4ea"), parent=pv, bevel=0.006)
    ink = INKF
    box((0.008, 0.01, 0.40), (-0.29, -0.085, 0.86), ink, parent=pv, bevel=0, hull=False)
    box((0.58, 0.01, 0.008), (0, -0.085, 0.66), ink, parent=pv, bevel=0, hull=False)
    for i, (h, c) in enumerate(((0.10, "#4f8fe0"), (0.16, "#4f8fe0"), (0.13, "#4f8fe0"), (0.22, "#5fb8a8"), (0.30, "#5fb8a8"))):
        box((0.07, 0.01, h), (-0.20 + i * 0.105, -0.085, 0.665 + h / 2), F(f"bar{c}", c), parent=pv, bevel=0, hull=False)
    pts = [(-0.24, 0.80), (-0.12, 0.86), (0.0, 0.83), (0.12, 0.95), (0.24, 1.06)]
    for (x0, z0), (x1, z1) in zip(pts, pts[1:]):
        d = math.hypot(x1 - x0, z1 - z0); a = math.atan2(z1 - z0, x1 - x0)
        box((d + 0.01, 0.01, 0.014), ((x0 + x1) / 2, -0.088, (z0 + z1) / 2), RED, parent=pv, bevel=0, hull=False, rot=(0, -a, 0))
with S("locker", "section", fp=(0.8, 0.42), h=1.36) as s:
    body, door = T("locker", "#4b6a80"), T("lockerdoor", "#58798f")
    vent, tag = F("lockvent", "#2c3c4a"), F("locktag", "#dfe4ea")
    for i, x in enumerate((-0.2, 0.2)):
        box((0.40, 0.42, 1.34), (x, 0, 0.67), body, bevel=0.008)
        box((0.34, 0.012, 1.22), (x, -0.213, 0.66), door, bevel=0.004)
        for k in range(3): box((0.18, 0.004, 0.012), (x, -0.221, 1.12 + k * 0.035), vent, bevel=0, hull=False)
        box((0.025, 0.02, 0.10), (x + 0.12, -0.225, 0.68), M["steel"], bevel=0.005)
        box((0.10, 0.004, 0.04), (x, -0.221, 0.98), tag, bevel=0, hull=False)
    box((0.82, 0.44, 0.02), (0, 0, 1.35), T("lockertop", "#3d576a"), bevel=0.005)
with S("whiteboard", "section", fp=(1.3, 0.45), h=1.5) as s:
    frame, legs = T("wbframe", "#8d99a6"), T("wblegs", "#6a7480")
    for x in (0.63, -0.63):
        box((0.04, 0.04, 1.45), (x, 0, 0.725), legs, bevel=0.006)
        box((0.05, 0.44, 0.03), (x, 0, 0.04), legs, bevel=0.006)
        for y in (0.2, -0.2): ball(0.025, (x, y, 0.025), M["kbd"], seg=8, rings=5)
    box((1.22, 0.04, 0.84), (0, 0, 1.02), frame, bevel=0.01)
    box((1.16, 0.01, 0.78), (0, -0.022, 1.02), F("wbface", "#d9e0e6"), bevel=0, hull=False)
    box((0.9, 0.08, 0.02), (0, -0.05, 0.61), frame, bevel=0.005)
    for i, c in enumerate(("#d8453a", "#3a68c8", "#2f8f5a")):
        cyl(0.008, 0.09, (-0.25 + i * 0.12, -0.06, 0.63), F(f"marker{c}", c), axis="X", seg=6, hull=False)
    blue = F("wbblue", "#3a68c8")
    for i, (x, z, w) in enumerate(((-0.42, 1.33, 0.30), (-0.44, 1.28, 0.22), (0.05, 1.33, 0.26))):
        box((w, 0.006, 0.014), (x + w / 2, -0.03, z), blue, bevel=0, hull=False)
    for i, (x, z) in enumerate(((-0.40, 1.10), (-0.05, 1.05), (0.30, 1.15))):   # bugs: body, head, legs
        ball(1.0, (x, -0.028, z), RED, scale=(0.045, 0.006, 0.035), seg=10, rings=5, hull=False)
        ball(1.0, (x + 0.05, -0.028, z + 0.005), RED, scale=(0.018, 0.006, 0.016), seg=8, rings=5, hull=False)
        for k in (-1, 0, 1):
            box((0.10, 0.005, 0.008), (x + k * 0.025, -0.029, z), INKF, bevel=0, hull=False, rot=(0, math.radians(90 + k * 25), 0))
    box((0.09, 0.006, 0.012), (0.30, -0.031, 1.15), INKF, bevel=0, hull=False, rot=(0, math.radians(45), 0))
    box((0.09, 0.006, 0.012), (0.30, -0.031, 1.15), INKF, bevel=0, hull=False, rot=(0, math.radians(-45), 0))
    for i, (x, z, m) in enumerate(((0.22, 0.85, 0), (0.36, 0.88, 2), (-0.25, 0.80, 0), (0.48, 1.30, 1), (-0.18, 0.92, 3))):
        box((0.10, 0.006, 0.10), (x, -0.032, z), NOTES[m], bevel=0, hull=False)

# Review table: far chairs -> far workers -> table -> near chair bases -> near workers -> near chair backs
RT_SEATS_FAR = [(-0.7, 0.62, 0), (0, 0.62, 0), (0.7, 0.62, 0)]
RT_SEATS_NEAR = [(-0.7, -0.62, 0), (0, -0.62, 0), (0.7, -0.62, 0)]
with S("review_chairs_far", "review", fp=(2.2, 0.5), h=0.6, layer=0) as s:
    for x, y, _ in RT_SEATS_FAR: chair(x, y + 0.03, +1, "base"); chair(x, y + 0.03, +1, "back")
with S("review_table", "review", fp=(2.2, 0.8), h=0.45, layer=2) as s:
    top = T("rtable", "#5e4a3c")
    box((2.2, 0.8, 0.05), (0, 0, 0.395), top, bevel=0.015)
    for x in (0.9, -0.9): box((0.06, 0.6, 0.37), (x, 0, 0.185), T("rtleg", "#3f3129"), bevel=0.01)
    box((1.7, 0.04, 0.10), (0, 0, 0.32), T("rtleg", "#3f3129"), bevel=0.008)
    s.pt("seatsFar", RT_SEATS_FAR); s.pt("seatsNear", RT_SEATS_NEAR)
    s.pt("tableTop", [(-0.7, 0.15, 0.42), (0, 0.15, 0.42), (0.7, 0.15, 0.42), (-0.7, -0.15, 0.42), (0, -0.15, 0.42), (0.7, -0.15, 0.42)])
with S("review_chairs_near_base", "review", fp=(2.2, 0.5), h=0.3, layer=3) as s:
    for x, y, _ in RT_SEATS_NEAR: chair(x, y - 0.03, -1, "base")
with S("review_chairs_near_back", "review", fp=(2.2, 0.1), h=0.45, layer=5) as s:
    for x, y, _ in RT_SEATS_NEAR: chair(x, y - 0.03, -1, "back")

with S("shelving_boxes", "section", fp=(1.1, 0.45), h=1.36) as s:
    post, shelf = T("rackpost", "#7d8794"), T("rackshelf", "#5f6975")
    for x in (0.54, -0.54):
        for y in (0.21, -0.21): box((0.03, 0.03, 1.36), (x, y, 0.68), post, bevel=0.004)
    rng = random.Random(11)
    lab = F("boxlabel", "#e8e2d2")
    for zi, z in enumerate((0.06, 0.46, 0.86, 1.26)):
        box((1.1, 0.45, 0.025), (0, 0, z), shelf, bevel=0.004)
        if zi == 3: continue
        x = -0.50
        while x < 0.42:
            w = rng.uniform(0.18, 0.30); h = rng.uniform(0.18, 0.32); d = rng.uniform(0.28, 0.38)
            if x + w > 0.52: break
            box((w, d, h), (x + w / 2, 0.02, z + 0.0125 + h / 2), M["card"] if rng.random() < 0.8 else T("box2", "#8f9aa6"), bevel=0.006)
            box((0.03, d + 0.004, 0.004), (x + w / 2, 0.02, z + 0.0125 + h + 0.001), F("tape", "#d2b88a"), bevel=0, hull=False)
            if rng.random() < 0.6: box((w * 0.45, 0.004, h * 0.25), (x + w / 2, 0.02 - d / 2 - 0.003, z + 0.0125 + h * 0.55), lab, bevel=0, hull=False)
            x += w + 0.03
with S("moodboard", "section", fp=(1.0, 0.45), h=1.5) as s:
    legs = T("mbleg", "#4a3a2c")
    for x in (0.42, -0.42):
        beam((x, -0.15, 0), (x, 0.0, 1.45), 0.035, legs)
        beam((x, 0.25, 0), (x, 0.03, 1.2), 0.03, legs)
    pv = piv((0, -0.05, 0.6)); pv.rotation_euler = (math.radians(-7), 0, 0)
    box((0.96, 0.03, 0.66), (0, -0.07, 0.98), T("felt", "#3d4a5a"), parent=pv, bevel=0.008)
    sw = ["#e07a5f", "#f2cc8f", "#81b29a", "#3d5a80", "#e0aaff", "#98c1d9"]
    for i, c in enumerate(sw):
        box((0.08, 0.008, 0.08), (-0.38 + (i % 3) * 0.10, -0.09, 1.18 - (i // 3) * 0.10), F(f"sw{c}", c), parent=pv, bevel=0, hull=False)
    for i, (x, z, w, h, c) in enumerate(((0.05, 1.12, 0.22, 0.17, "#6d8fb0"), (0.30, 1.13, 0.16, 0.2, "#c9a27a"), (-0.22, 0.83, 0.26, 0.16, "#7aa58a"), (0.16, 0.84, 0.30, 0.18, "#b07a8a"))):
        box((w, 0.008, h), (x, -0.088, z), PAPERF, parent=pv, bevel=0, hull=False)
        box((w - 0.03, 0.008, h - 0.03), (x, -0.093, z), F(f"photo{c}", c), parent=pv, bevel=0, hull=False)
        box((0.02, 0.006, 0.02), (x, -0.098, z + h / 2 - 0.01), RED, parent=pv, bevel=0, hull=False)
    box((0.04, 0.006, 0.5), (0.44, -0.09, 0.98), F("ribbon", "#e0a84f"), parent=pv, bevel=0, hull=False)

for f, ang in enumerate((3.5, -3.5)):
    with S(f"plant_{f}", "section", fp=(0.4, 0.4), h=1.1, anim="plant") as s:
        cyl(0.17, 0.34, (0, 0, 0.17), T("bigpot", "#7a5a48"), r2=0.14, seg=14)
        cyl(0.15, 0.004, (0, 0, 0.342), F("soil", "#3a2a20"), seg=14, hull=False)
        box((0.36, 0.02, 0.03), (0, -0.155, 0.30), T("potband", "#5e463a"), bevel=0.005, hull=False)
        pv = piv((0, 0, 0.34)); pv.rotation_euler = (0, math.radians(ang), 0)
        stem = T("stem", "#5a6b3c")
        beam((0, 0, 0.34), (0.02, 0.0, 0.75), 0.025, stem, parent=pv)
        rng = random.Random(21)
        for i in range(9):
            a = i * 2.4; r = 0.10 + 0.08 * rng.random(); z = 0.48 + i * 0.055
            ball(1.0, (math.cos(a) * r, math.sin(a) * r * 0.7, z), M["leaf"] if i % 3 else M["leaf2"], parent=pv,
                 scale=(0.11, 0.075, 0.05), seg=10, rings=6)
        ball(1.0, (0.01, -0.02, 1.0), M["leaf"], parent=pv, scale=(0.08, 0.06, 0.06), seg=10, rings=6)
with S("water_cooler", "section", fp=(0.36, 0.36), h=1.15) as s:
    cab = T("cooler", "#b9c1ca")
    box((0.34, 0.34, 0.78), (0, 0, 0.39), cab, bevel=0.02)
    box((0.22, 0.02, 0.16), (0, -0.17, 0.55), T("coolerrecess", "#4b5563"), bevel=0.005)
    box((0.03, 0.03, 0.04), (-0.05, -0.18, 0.60), F("tapc", "#6ac8ff"), bevel=0, hull=False)
    box((0.03, 0.03, 0.04), (0.05, -0.18, 0.60), F("taph", "#ff7a6a"), bevel=0, hull=False)
    box((0.18, 0.06, 0.012), (0, -0.17, 0.47), T("drip", "#59616e"), bevel=0.003)
    cyl(0.07, 0.02, (0, 0, 0.79), cab, seg=10)
    water = T("water", "#6fa8d6")
    cyl(0.14, 0.32, (0, 0, 0.98), water, seg=16)
    cyl(0.14, 0.03, (0, 0, 1.15), water, r2=0.06, seg=16)
    box((0.04, 0.004, 0.24), (-0.07, -0.137, 0.98), F("waterhi", "#a8d0ee"), bevel=0, hull=False, rot=(0, 0, math.radians(-25)))
    cyl(0.035, 0.18, (0.21, 0, 0.55), T("cups", "#dfe4ea"), seg=8)
with S("printer", "section", fp=(0.72, 0.56), h=0.88) as s:
    body, dark = T("printer", "#949daa"), T("printerdark", "#6b7480")
    box((0.70, 0.55, 0.42), (0, 0, 0.21), dark, bevel=0.012)
    for k in range(2): box((0.60, 0.01, 0.006), (0, -0.276, 0.13 + k * 0.14), INKF, bevel=0, hull=False)
    for k in range(2): box((0.14, 0.012, 0.02), (0, -0.28, 0.19 + k * 0.14), M["steel"], bevel=0.004)
    box((0.70, 0.55, 0.32), (0, 0, 0.58), body, bevel=0.015)
    box((0.68, 0.52, 0.05), (0, 0.01, 0.765), T("printerlid", "#7c8590"), bevel=0.01)
    box((0.30, 0.18, 0.012), (0.48, -0.02, 0.62), PAPERF, bevel=0.003, rot=(0, math.radians(-8), 0))
    box((0.20, 0.10, 0.04), (-0.19, -0.29, 0.70), T("ppanel", "#3a4250"), bevel=0.008, rot=(math.radians(25), 0, 0))
    box((0.09, 0.006, 0.045), (-0.21, -0.335, 0.705), F("pscreen", "#3a7fae"), bevel=0, hull=False, rot=(math.radians(25), 0, 0))
    box((0.025, 0.008, 0.02), (-0.12, -0.335, 0.70), F("led_g", "#6dffa0"), bevel=0, hull=False)
    box((0.46, 0.012, 0.03), (0.06, -0.276, 0.50), INKF, bevel=0, hull=False)
    s.spots("leds", ["led_g"]); s.pt("paperOut", (0.48, -0.02, 0.64))
with S("sofa", "section", fp=(1.5, 0.72), h=0.78) as s:
    base, cush, acc = T("sofa", "#3f6274"), T("sofacush", "#4a7186"), T("pillow", "#c99a3e")
    for x in (0.65, -0.65):
        for y in (0.25, -0.25): box((0.05, 0.05, 0.08), (x, y, 0.04), M["deskfront"], bevel=0.008)
    box((1.5, 0.66, 0.22), (0, 0, 0.19), base, bevel=0.03)
    box((1.5, 0.20, 0.40), (0, 0.24, 0.50), base, bevel=0.04, seg=3)
    for x in (0.70, -0.70): box((0.16, 0.70, 0.36), (x, 0, 0.36), base, bevel=0.05, seg=3)
    for x in (0.31, -0.31):
        box((0.62, 0.50, 0.12), (x, -0.06, 0.36), cush, bevel=0.04, seg=3)
        box((0.60, 0.12, 0.30), (x, 0.12, 0.56), cush, bevel=0.05, seg=3)
    box((0.22, 0.08, 0.20), (-0.44, 0.04, 0.53), acc, bevel=0.05, seg=3, rot=(0, math.radians(10), 0))
    s.pt("seats", [(-0.31, -0.05, 0), (0.31, -0.05, 0)])

# ================================================================================================
# LEAD OFFICE (desk group origin = desk centre on the floor)

LEAD_SEAT_UP, LEAD_SEAT_DOWN = (0, -0.50, 0), (0, 0.50, 0)
LTOP, LBODY = T("leadtop", "#7a5238"), T("leadbody", "#4e3426")
LEATHER, LEATHER2 = T("leather", "#3b2f2a"), T("leather2", "#4c3d35")
LAMP_GLOW = F("lampglow", "#ffe2a0")

def lead_desk(facing):
    box((1.5, 0.72, 0.05), (0, 0, 0.405), LTOP, bevel=0.015)
    box((1.46, 0.70, 0.02), (0, 0, 0.375), LBODY, bevel=0.005)
    near = -1 if facing < 0 else 1      # worker side: -Y when the worker faces away (up)
    for x in (0.54, -0.54):
        box((0.38, 0.66, 0.37), (x, 0, 0.185), LBODY, bevel=0.012)
        if facing < 0:
            for k in range(3):
                box((0.32, 0.012, 0.09), (x, -0.336, 0.07 + k * 0.11), T("leaddrawer", "#5a3e2e"), bevel=0.004)
                box((0.08, 0.016, 0.014), (x, -0.345, 0.08 + k * 0.11), M["brass"], bevel=0.003, hull=False)
    my = 0.30 if facing < 0 else -0.30
    box((0.74, 0.03, 0.30), (0, my, 0.22), LBODY, bevel=0.006)
    if facing > 0:
        box((0.64, 0.01, 0.20), (0, my - 0.02, 0.22), T("leadinset", "#5a3e2e"), bevel=0.004)
        for x in (0.54, -0.54): box((0.30, 0.01, 0.28), (x, -0.336, 0.19), T("leadinset", "#5a3e2e"), bevel=0.004)
    ly = 0.14 if facing < 0 else -0.14
    cyl(0.065, 0.02, (-0.56, ly, 0.44), M["brass"], seg=12)
    cyl(0.012, 0.26, (-0.56, ly, 0.57), M["brass"], seg=6)
    box((0.26, 0.11, 0.07), (-0.53, ly + 0.02 * -near, 0.71), T("lampshade", "#2f6f55"), bevel=0.03, seg=3)
    box((0.20, 0.06, 0.012), (-0.53, ly + 0.02 * -near, 0.672), LAMP_GLOW, bevel=0, hull=False)
    if facing < 0:
        monitor(0.08, 0.20, 0.58, 0.34, 0.80, -1)
        box((0.36, 0.12, 0.022), (0.05, -0.12, 0.441), M["kbd"], bevel=0.006)
        box((0.30, 0.08, 0.004), (0.05, -0.12, 0.453), F("keys", "#3b4554"), bevel=0, hull=False)
        box((0.045, 0.07, 0.02), (0.33, -0.12, 0.44), M["kbd"], bevel=0.008)
        box((0.12, 0.02, 0.09), (0.56, 0.22, 0.48), T("frame", "#c9a24a"), bevel=0.006, rot=(math.radians(-10), 0, 0))
        box((0.09, 0.01, 0.06), (0.56, 0.205, 0.485), F("photo", "#7aa5c8"), bevel=0, hull=False, rot=(math.radians(-10), 0, 0))
    else:
        monitor(0.08, -0.20, 0.58, 0.34, 0.80, +1)
        box((0.36, 0.12, 0.022), (0.05, 0.12, 0.441), M["kbd"], bevel=0.006)
        box((0.045, 0.07, 0.02), (-0.23, 0.12, 0.44), M["kbd"], bevel=0.008)
        box((0.24, 0.05, 0.06), (0.52, -0.24, 0.455), M["brass"], bevel=0.008, rot=(math.radians(20), 0, 0))
        box((0.20, 0.01, 0.035), (0.52, -0.268, 0.46), F("nameplate", "#2a2320"), bevel=0, hull=False, rot=(math.radians(20), 0, 0))

with S("lead_desk_up", "lead", fp=(1.5, 0.72), h=0.98, layer=2) as s:
    lead_desk(-1); s.rect("screen", ["screen"]); s.pt("seat", LEAD_SEAT_UP)
    s.pt("lampGlow", (-0.53, 0.12, 0.66)); s.pt("screenCenter", (0.08, 0.176, 0.80))
    for k, p in {"L": (-0.30, -0.12), "R": (0.56, -0.05), "BL": (-0.28, 0.18), "BR": (0.56, 0.10)}.items(): s.pt("slot" + k, (p[0], p[1], 0.43))
with S("lead_desk_down", "lead", fp=(1.5, 0.72), h=0.98, layer=4) as s:
    lead_desk(+1); s.pt("seat", LEAD_SEAT_DOWN)
    s.pt("lampGlow", (-0.53, -0.12, 0.66)); s.pt("screenCenter", (0.08, -0.176, 0.80)); s.pt("glow", (0.08, -0.15, 0.98))
    s.rect("nameplate", ["nameplate"])
    for k, p in {"L": (-0.30, 0.12), "R": (0.40, 0.12), "FL": (-0.28, -0.20), "FR": (0.40, -0.05)}.items(): s.pt("slot" + k, (p[0], p[1], 0.43))
with S("lead_chair_up_base", "lead", fp=(0.4, 0.4), h=0.3, layer=3) as s:
    chair(0, LEAD_SEAT_UP[1] - 0.03, -1, "base", seat=LEATHER2, back=LEATHER)
with S("lead_chair_up_back", "lead", fp=(0.44, 0.1), h=0.62, layer=6) as s:
    chair(0, LEAD_SEAT_UP[1] - 0.03, -1, "back", seat=LEATHER2, back=LEATHER, tall=True)
with S("lead_chair_down", "lead", fp=(0.44, 0.4), h=0.62, layer=1) as s:
    chair(0, LEAD_SEAT_DOWN[1] + 0.03, +1, "base", seat=LEATHER2, back=LEATHER)
    chair(0, LEAD_SEAT_DOWN[1] + 0.03, +1, "back", seat=LEATHER2, back=LEATHER, tall=True)

# Glass walls: posts on every segment boundary, rendered 3 segments wide and cropped to the middle.
GLASS = F("glass", "#9cc4e4"); GLASS_HI = F("glass_hi", "#dcefff"); GLASS_BAND = F("glass_band", "#bcd6ea")
GH = 1.4

def glass_run(mid=None, n=3):
    for i in range(n + 1): box((0.06, 0.10, GH), (-1.5 + i, 0, GH / 2), M["alu"], bevel=0.008)
    box((3.0, 0.10, 0.06), (0, 0, GH - 0.03), M["alu"], bevel=0.008)
    box((3.0, 0.10, 0.07), (0, 0, 0.035), M["alu"], bevel=0.008)
    for i in range(n):
        cx = -1.0 + i
        if mid and i == 1: mid(); continue
        glass_pane(cx, 0.94)

def glass_pane(cx, w):
    box((w, 0.01, GH - 0.13), (cx, 0, GH / 2), GLASS, bevel=0, hull=False)
    box((w, 0.012, 0.10), (cx, -0.002, 0.95), GLASS_BAND, bevel=0, hull=False)
    for dx, wd in ((-0.18, 0.05), (-0.06, 0.025)):
        box((wd, 0.012, 0.75), (cx + dx, -0.004, 0.70), GLASS_HI, bevel=0, hull=False, rot=(0, math.radians(32), 0))

with S("glass_wall", "lead", fp=(1.0, 0.1), h=GH, tile="x") as s:
    glass_run(); s.d["crop"] = dict(x=(-0.5, 0.5))
    s.alpha("glass", 60); s.alpha("glass_hi", 120); s.alpha("glass_band", 110)
with S("glass_wall_side", "lead", fp=(0.1, 1.0), h=GH, tile="y") as s:
    for i in range(4): box((0.10, 0.06, GH), (0, -1.5 + i, GH / 2), M["alu"], bevel=0.008)
    box((0.10, 3.0, 0.06), (0, 0, GH - 0.03), M["alu"], bevel=0.008)
    box((0.10, 3.0, 0.07), (0, 0, 0.035), M["alu"], bevel=0.008)
    s.d["crop"] = dict(yrow=((0, 0.5, GH), (0, -0.5, GH)))
with S("glass_post", "lead", fp=(0.1, 0.12), h=GH) as s:
    box((0.08, 0.12, GH + 0.02), (0, 0, GH / 2 + 0.01), M["alu"], bevel=0.008)

def lead_door_mid(angle):
    def mid():
        for x in (-0.40, 0.40): box((0.05, 0.10, GH), (x, 0, GH / 2), M["alu"], bevel=0.006)
        box((0.80, 0.10, 0.05), (0, 0, 1.24), M["alu"], bevel=0.006)
        glass_pane(-0.46, 0.08); glass_pane(0.46, 0.08)
        box((0.76, 0.012, 0.12), (0, 0, 1.33), GLASS, bevel=0, hull=False)
        box((0.74, 0.02, 0.004), (0, 0.04, 0.004), F("void", "#0c1119"), bevel=0, hull=False)
        door_leaf(-0.375, -0.01, 0.75, 1.2, angle, LTOP, T("leadinset2", "#8a6044"), plate=True)
    return mid

for state, ang in (("closed", 0), ("ajar", 32), ("open", 80)):
    with S(f"lead_door_{state}", "lead", fp=(1.0, 0.1), h=GH, tile="x") as s:
        glass_run(lead_door_mid(ang)); s.d["crop"] = dict(x=(-0.5, 0.5))
        s.alpha("glass", 60); s.alpha("glass_hi", 120); s.alpha("glass_band", 110)
        if ang == 0: s.rect("plate", ["plate"])
        s.pt("doorway", (0, 0, 0))
with S("lead_plate", "lead", fp=(0.38, 0.02), h=0.12) as s:
    box((0.38, 0.012, 0.12), (0, 0, 0.06), M["brass"], bevel=0.004)
    box((0.34, 0.01, 0.09), (0, -0.008, 0.06), F("plate", "#d9dfe6"), bevel=0, hull=False)
    s.rect("plate", ["plate"])

# ================================================================================================
# ROOM: walls, doors, window, filing cabinet

WALL_H, WALL_T = 1.4, 0.12

with S("wall", "room", fp=(1.0, WALL_T), h=WALL_H, tile="x") as s:
    wall_with_neighbours(None); s.d["crop"] = dict(x=(-0.5, 0.5))
with S("wall_side", "room", fp=(WALL_T, 1.0), h=WALL_H, tile="y") as s:
    box((WALL_T, 3.0, WALL_H), (0, 0, WALL_H / 2), M["wall"], bevel=0.006)
    box((WALL_T + 0.03, 3.0, 0.04), (0, 0, WALL_H + 0.02), M["wallcap"], bevel=0.006)
    s.d["crop"] = dict(yrow=((0, 0.5, WALL_H + 0.04), (0, -0.5, WALL_H + 0.04)))
with S("wall_post", "room", fp=(0.16, 0.16), h=WALL_H) as s:
    box((0.16, 0.16, WALL_H + 0.05), (0, 0, (WALL_H + 0.05) / 2), M["wallcap"], bevel=0.01)

with S("wall_window", "room", fp=(1.0, WALL_T), h=WALL_H, tile="x") as s:
    wall_with_neighbours(window_mid); s.d["crop"] = dict(x=(-0.5, 0.5))
    s.rect("sky", ["sky0", "sky1", "sky2"])

for state, ang in (("closed", 0), ("ajar", 32), ("open", 82)):
    with S(f"door_{state}", "room", fp=(1.0, WALL_T), h=WALL_H, tile="x") as s:
        wall_with_neighbours(door_mid(ang))
        s.d["crop"] = dict(x=(-0.5, 0.5))
        s.pt("doorway", (0, -0.1, 0))

def filing(open_):
    body, drawer = T("filing", "#6c7783"), T("filingdr", "#7a8692")
    lab = F("filelabel", "#e8e2d2")
    box((0.44, 0.52, 1.0), (0, 0, 0.5), body, bevel=0.01)
    for k in range(3):
        z = 0.18 + k * 0.30
        if open_ and k == 2:
            box((0.40, 0.02, 0.26), (0, -0.62, z), drawer, bevel=0.006)
            box((0.38, 0.38, 0.22), (0, -0.42, z - 0.01), T("filingin", "#59636e"), bevel=0.004)
            box((0.34, 0.34, 0.01), (0, -0.42, z + 0.10), F("drawerdark", "#2a3038"), bevel=0, hull=False)
            for i, c in enumerate(("#d8b46a", "#e4ddcc", "#d8b46a", "#9fd8cb", "#d8b46a", "#e4ddcc")):
                box((0.30, 0.012, 0.09), (0, -0.56 + i * 0.05, z + 0.12), F(f"folder{c}", c), bevel=0, hull=False)
            box((0.12, 0.02, 0.02), (0, -0.64, z + 0.06), M["steel"], bevel=0.004)
            box((0.08, 0.004, 0.04), (0, -0.632, z - 0.03), lab, bevel=0, hull=False)
        else:
            box((0.40, 0.02, 0.26), (0, -0.265, z), drawer, bevel=0.006)
            box((0.12, 0.02, 0.02), (0, -0.28, z + 0.06), M["steel"], bevel=0.004)
            box((0.08, 0.004, 0.04), (0, -0.277, z - 0.03), lab, bevel=0, hull=False)

with S("filing_closed", "room", fp=(0.44, 0.52), h=1.0) as s: filing(False)
with S("filing_open", "room", fp=(0.44, 0.9), h=1.0) as s: filing(True)

# ================================================================================================
# FLYING ITEMS + EFFECTS (origin = item centre-bottom; draw at any height, code moves them)

with S("fly_paper", "fx", fp=(0.2, 0.2), h=0.1) as s:
    pv = piv((0, 0, 0.05)); pv.rotation_euler = (math.radians(28), math.radians(-12), math.radians(14))
    box((0.16, 0.22, 0.006), (0, 0, 0.05), PAPERF, parent=pv, bevel=0)
    for i in range(4): box((0.11 - (i % 2) * 0.03, 0.008, 0.002), (-0.01, 0.06 - i * 0.03, 0.0545), TEXTF, parent=pv, bevel=0, hull=False)
with S("fly_folder", "fx", fp=(0.24, 0.2), h=0.05) as s:
    pv = piv((0, 0, 0.03)); pv.rotation_euler = (math.radians(18), 0, math.radians(-10))
    box((0.24, 0.18, 0.02), (0, 0, 0.03), T("manila", "#d8b46a"), parent=pv, bevel=0.004)
    box((0.08, 0.03, 0.02), (-0.06, 0.10, 0.03), T("manila", "#d8b46a"), parent=pv, bevel=0.004)
    box((0.20, 0.01, 0.004), (0.01, -0.088, 0.043), PAPERF, parent=pv, bevel=0, hull=False)
with S("fly_envelope", "fx", fp=(0.22, 0.15), h=0.05) as s:
    pv = piv((0, 0, 0.03)); pv.rotation_euler = (math.radians(22), math.radians(8), math.radians(8))
    box((0.21, 0.14, 0.01), (0, 0, 0.03), T("envelope", "#e6dcc4"), parent=pv, bevel=0.003)
    for sgn in (1, -1):
        box((0.13, 0.006, 0.003), (0.05 * sgn, 0.025, 0.036), F("envline", "#b9ad92"), parent=pv, bevel=0, hull=False, rot=(0, 0, math.radians(-32 * sgn)))
    box((0.03, 0.03, 0.003), (0, -0.005, 0.0365), RED, parent=pv, bevel=0, hull=False)
with S("fly_box", "fx", fp=(0.3, 0.24), h=0.22) as s:
    box((0.30, 0.24, 0.22), (0, 0, 0.11), M["card"], bevel=0.008)
    box((0.30, 0.004, 0.006), (0, 0.0, 0.222), F("boxseam", "#8a6a44"), bevel=0, hull=False)
    box((0.05, 0.245, 0.004), (0, 0, 0.2225), F("tape", "#d2b88a"), bevel=0, hull=False)
    box((0.05, 0.004, 0.10), (0, -0.121, 0.17), F("tape", "#d2b88a"), bevel=0, hull=False)
    box((0.10, 0.004, 0.05), (-0.08, -0.121, 0.08), F("boxlabel", "#e8e2d2"), bevel=0, hull=False)
    s.pt("hold", (0, -0.12, 0.10))
with S("ash_pile", "fx", fp=(0.45, 0.35), h=0.1) as s:
    ball(1.0, (0, 0, 0), T("ash", "#6b6862"), scale=(0.22, 0.17, 0.09), seg=14, rings=8, half=True)
    ball(1.0, (0.08, -0.04, 0.03), T("ash2", "#4d4a46"), scale=(0.10, 0.08, 0.06), seg=10, rings=6, half=True)
    box((0.10, 0.07, 0.008), (-0.12, -0.10, 0.02), T("char", "#2a2522"), bevel=0.002, rot=(0.3, 0.1, 0.5))
    box((0.07, 0.05, 0.008), (0.14, 0.06, 0.02), T("char", "#2a2522"), bevel=0.002, rot=(-0.2, 0.2, -0.4))
    for x, y in ((-0.06, -0.09), (0.11, -0.06), (0.0, -0.03), (-0.13, -0.02), (0.04, 0.03)):
        z = 0.09 * math.sqrt(max(0.0, 1 - (x / 0.22) ** 2 - (y / 0.17) ** 2)) + 0.012
        box((0.03, 0.03, 0.02), (x, y, z), F("ember", "#ff8a3d"), bevel=0, hull=False)
    s.spots("embers", ["ember"])
for f, (n, rr, rise, a) in enumerate(((3, 0.09, 0.0, 225), (5, 0.12, 0.08, 190), (5, 0.10, 0.22, 140))):
    with S(f"smoke_{f}", "fx", fp=(0.3, 0.3), h=0.4, anim="smoke") as s:
        rng = random.Random(40 + f)
        for i in range(n):
            ang = i / n * math.tau + rng.uniform(-0.3, 0.3); sp = 0.07 + 0.06 * f
            ball(rr * rng.uniform(0.8, 1.2), (math.cos(ang) * sp, math.sin(ang) * sp * 0.5, 0.10 + rise + i * 0.025 * (1 + f)),
                 T("smoke", "#8a90a0"), seg=10, rings=7)
        s.alpha("smoke.0", a); s.alpha("smoke.1", a); s.alpha("smoke.2", a); s.alpha("ink", int(a * 0.7))
with S("scorch", "fx", fp=(0.8, 0.7), h=0.0) as s:
    s.d["ring"] = False
    rng = random.Random(5)
    for i in range(7):
        a = i / 7 * math.tau; r = rng.uniform(0.14, 0.24)
        cyl(rng.uniform(0.09, 0.15), 0.004, (math.cos(a) * r, math.sin(a) * r * 0.9, 0.002), F("scorch2", "#2c241f"), seg=10, hull=False)
    cyl(0.24, 0.004, (0, 0, 0.003), F("scorch2", "#2c241f"), seg=16, hull=False)
    cyl(0.15, 0.004, (0.02, 0, 0.005), F("scorch1", "#1a1512"), seg=14, hull=False)
    s.alpha("scorch2", 170); s.alpha("scorch1", 215)

# ================================================================================================
# FLOOR TILES

FLOORS = {
    "wood":     dict(base="#3a3029", alt="#372e27", seam="#2b231e", grain="#332a24"),
    "carpet":   dict(base="#2b3543", alt="#2d3746", seam="#28313e", grain="#303a49"),
    "tile":     dict(base="#3a4048", alt="#383e46", seam="#2c3138", grain="#3f454e"),
    "concrete": dict(base="#3a3c40", alt="#383a3e", seam="#2f3134", grain="#36383c"),
}
for k, c in FLOORS.items():
    for kk, h in c.items(): R.addpal(f"floor_{k}.{kk}", R.to255(R.h2srgb(h)))
_tile = lambda k, seed: (lambda s: floor_tile(k, s, FLOORS[k], seed))
TILES = {f"floor_{k}": _tile(k, i + 1) for i, k in enumerate(FLOORS)}

build("furniture", ONLY, TILES,
    compositions={
        "cubicle_up": ["cub_shell", "pinboard", "desk_up", "<props on desk_up slots>", "chair_up_base", "<worker type_up at desk_up.points.seat>", "chair_up_back"],
        "cubicle_down": ["cub_shell", "pinboard", "chair_down", "<worker type_down at desk_down.points.seat>", "desk_down", "<props on desk_down slots>"],
        "cubicle_empty_up": ["cub_shell", "pinboard", "desk_up", "chair_up"],
        "review": ["review_chairs_far", "<workers facing down at review_table.points.seatsFar>", "review_table", "review_chairs_near_base", "<workers facing up at review_table.points.seatsNear>", "review_chairs_near_back"],
        "lead_up": ["lead_desk_up", "lead_chair_up_base", "<lead worker type_up at lead_desk_up.points.seat>", "lead_chair_up_back"],
        "lead_down": ["lead_chair_down", "<lead worker type_down at lead_desk_down.points.seat>", "lead_desk_down"],
        "door": ["door_closed | door_ajar | door_open (same origin; segment of a wall run)"],
    },
    anims={"plant": ["plant_0", "plant_1"], "smoke": ["smoke_0", "smoke_1", "smoke_2"],
              "door": ["door_closed", "door_ajar", "door_open"], "leadDoor": ["lead_door_closed", "lead_door_ajar", "lead_door_open"],
              "filing": ["filing_closed", "filing_open"]},
    colors=lambda: {"screen": R.PALETTE["screen"], "glass": R.PALETTE["glass"], "lampGlow": R.PALETTE["lampglow"],
               "ledGreen": R.PALETTE["led_g"], "ledAmber": R.PALETTE["led_a"], "ledBlue": R.PALETTE["led_b"], "plate": R.PALETTE["plate"],
               "ember": R.PALETTE["ember"]})
