# Life animations for the office workers: breaks in the lounge, the playground and small touches at the desk.
# Same people, outfits, cell and anchor as build_characters.py (imported for its rig), in separate sheets.
#
# Run (from the repo root): /Applications/Blender.app/Contents/MacOS/Blender -b --python art/build_characters_life.py
#        [-- --quick] (3 outfits -> art/tmp/quick/)   [--anims=sip,cheer] (only these, implies --quick)
# Output: public/art/characters/life_<outfit>_{1x,2x}.png (indexed colour, about half the bytes) and
#         public/art/characters_life.json
#
# Poses place the HANDS (reach) and the arms follow, so a hand always meets its cup, paddle or book.
# Frames may reach outside the 48x60 cell (ox, oy below 0): they are trimmed, so that costs nothing.
# Seated frames: the anchor is the floor point straight under the hips.
import sys, os, math, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
ONLY = next((a.split("=", 1)[1].split(",") for a in sys.argv if a.startswith("--anims=")), None)
if ONLY and "--quick" not in sys.argv: sys.argv.append("--quick")
from mathutils import Vector
import build_characters as C
import lib_render as R
from build_characters import rot, lift, reset

# ------------------------------------------------------------------------------------------------
# Extra faces and props, added to every character of the grid

CLOSED, HAPPY, CUP, BOOK, PADDLE, LAPTOP = "closed", "happy", "cup", "book", "paddle", "laptop"

def extras(okey, hair, P, G):
    base, tag = R.REST[P["root"].name], f"{okey}_{hair}"
    W, n = lambda x, y, z: base + Vector((x, y, z)), lambda s: f"{tag}_life_{s}"
    hd, sp, deg = P["head"], P["spine"], math.radians
    G.update({k: [] for k in (CLOSED, HAPPY, CUP, BOOK, PADDLE, LAPTOP)})
    for x in (1, -1):
        G[CLOSED].append(R.box(n(f"lid{x}"), (0.085, 0.034, 0.036), W(0.105 * x, -0.198, 0.755), C.EYE, hd, bevel=0.0, hull=False))
        for s in (1, -1):                                              # a small ^ for each eye
            G[HAPPY].append(R.box(n(f"joy{x}{s}"), (0.06, 0.034, 0.026), W((0.105 * x) + 0.022 * s, -0.198, 0.77), C.EYE, hd, bevel=0.0, hull=False, rot=(0, deg(42 * s), 0)))
    G[CLOSED].append(R.box(n("lmouth"), (0.045, 0.02, 0.03), W(0, -0.2, 0.69), C.MOUTH, hd, bevel=0.0, hull=False))
    G[HAPPY].append(R.box(n("grin"), (0.10, 0.02, 0.045), W(0, -0.2, 0.69), C.MOUTHOPEN, hd, bevel=0.015, hull=False))
    for k in (CUP, BOOK, PADDLE, LAPTOP): P[k] = R.pivot(n(k), base, sp)   # placed per frame (hold)
    china = R.toon("life_china", "#e9e4d8")
    G[CUP] += [R.cyl(n("mug"), 0.052, 0.10, W(0, 0, 0.02), china, P[CUP], seg=10),
               R.cyl(n("brew"), 0.038, 0.012, W(0, 0, 0.068), R.flat("life_coffee", "#5b3a28"), P[CUP], seg=10, hull=False),
               R.box(n("band"), (0.108, 0.108, 0.022), W(0, 0, 0.012), R.toon("life_band", "#5f86a8"), P[CUP], bevel=0.03, hull=False)]
    cover, paper = R.toon("life_cover", "#7f4a52"), R.toon("life_paper", "#e9e2cf")
    for x in (1, -1):
        G[BOOK].append(R.box(n(f"cover{x}"), (0.135, 0.018, 0.17), W(0.066 * x, 0.012, 0), cover, P[BOOK], bevel=0.004, rot=(0, 0, deg(16 * x))))
        G[BOOK].append(R.box(n(f"pages{x}"), (0.122, 0.02, 0.155), W(0.062 * x, 0.032, 0.008), paper, P[BOOK], bevel=0.0, hull=False, rot=(0, 0, deg(16 * x))))
    G[PADDLE] += [R.cyl(n("bat"), 0.085, 0.022, W(0, 0, 0.12), R.toon("life_bat", "#b8473f"), P[PADDLE], axis="Y", seg=12),
                  R.box(n("grip"), (0.03, 0.028, 0.09), W(0, 0, 0.02), R.toon("life_grip", "#c79a62"), P[PADDLE], bevel=0.005)]
    shell = R.toon("life_shell", "#a9b2bf")
    G[LAPTOP] += [R.box(n("deck"), (0.27, 0.18, 0.018), W(0, 0.02, 0), shell, P[LAPTOP], bevel=0.005),
                  R.box(n("lid"), (0.27, 0.018, 0.18), W(0, -0.085, 0.085), shell, P[LAPTOP], bevel=0.005, rot=(deg(14), 0, 0)),
                  R.box(n("logo"), (0.045, 0.02, 0.045), W(0, -0.092, 0.09), R.flat("life_logo", "#eef3f7"), P[LAPTOP], bevel=0.0, hull=False, rot=(deg(14), 0, 0))]
for okey, hair, P, G, objs in C.CHARS: extras(okey, hair, P, G)
C.BLEED[:] = [9, 12]
GROUPS = ("box", "folder", "panic", "face", CLOSED, HAPPY, CUP, BOOK, PADDLE, LAPTOP)

# ------------------------------------------------------------------------------------------------
# Posing helpers. Points are in the torso's own space at rest: x to the character's left, -y in front, z up.

UPPER, FORE, DOWN = 0.105, 0.115, Vector((0, 0, -1))
def reach(P, side, to, elbow=(0, 0.3, -1)):
    """Put a hand at a point. The shoulder gives way when the (short) arm cannot span it; elbow: which way it bends."""
    s, t = Vector((0.215 if side == "L" else -0.215, 0, 0.535)), Vector(to)
    d, span = (t - s).length, (UPPER + FORE) * 0.97
    if d > span: s = t + (s - t).normalized() * span; d = span
    ax = (t - s).normalized(); a = (UPPER ** 2 - FORE ** 2 + d * d) / (2 * d)
    e = Vector(elbow); e.x *= 1 if side == "L" else -1
    e = (e - ax * e.dot(ax)).normalized() if e.cross(ax).length > 1e-4 else Vector((0, 1, 0))
    el = s + ax * a + e * math.sqrt(max(0, UPPER ** 2 - a * a))
    q = DOWN.rotation_difference((el - s).normalized())
    sh, lo = P["sh" + side], P["el" + side]
    sh.location += s - Vector((0.215 if side == "L" else -0.215, 0, 0.535)); sh.rotation_euler = q.to_euler()
    lo.rotation_euler = DOWN.rotation_difference(q.inverted() @ (t - el).normalized()).to_euler()
def hold(P, prop, at, x=0, y=0, z=0):
    """Put a prop's grip point at a point, tilted by x, y, z degrees."""
    P[prop].location += Vector(at); rot(P, prop, x, y, z)
def legs(P, hip=(-88, -88), knee=(88, 88), drop=-0.015, spread=0):
    lift(P, "hips", drop)
    rot(P, "hipL", hip[0], 0, spread); rot(P, "hipR", hip[1], 0, -spread); rot(P, "knL", knee[0]); rot(P, "knR", knee[1])
def side_arms(P, out=0.0):
    for s, x in (("L", 1), ("R", -1)): reach(P, s, ((0.235 + out) * x, -0.03, 0.335))
def lap_arms(P):
    reach(P, "L", (0.10, -0.20, 0.375), (1, 0.3, -0.6)); reach(P, "R", (-0.10, -0.20, 0.375), (1, 0.3, -0.6))

# ------------------------------------------------------------------------------------------------
# Poses: fn(P, i) -> the face to show (None: the usual one)

def p_sofa(P, i):                             # sunk back, one arm along the backrest; 1 breathe, 2 look over, 3 foot tap
    legs(P, (-82, -82), (56, 70 if i != 3 else 40), spread=5); rot(P, "spine", -9)
    reach(P, "R", (-0.40, 0.06, 0.53), (0, 0.5, -1)); reach(P, "L", (0.11, -0.20, 0.36), (1, 0.3, -0.6))
    rot(P, "head", [5, 7, 4, 4][i], 0, [0, 0, 26, 26][i])
    if i == 1: lift(P, "spine", -0.014)
def p_sofa_back(P, i):
    p_sofa(P, i); rot(P, "head", [3, 7][i], [0, 5][i], 0)
def p_sleep(P, i):                            # out for the count, head on one shoulder
    legs(P, (-80, -80), (50, 58), spread=6); rot(P, "spine", -7, 4)
    lap_arms(P); rot(P, "head", 12, 15, 8)
    if i: lift(P, "spine", -0.016); rot(P, "head", 15, 17, 8)
    return CLOSED

SIP = [(-0.13, -0.25, 0.44), (-0.10, -0.29, 0.58), (-0.02, -0.31, 0.715), (-0.13, -0.25, 0.43)]
def sip_arm(P, i):
    at = Vector(SIP[i]); reach(P, "R", at + Vector((-0.045, 0.01, -0.01)), (1, 0.4, -0.6)); hold(P, CUP, at, [0, -8, -38, 0][i])
def p_sip(P, i):                              # 0 hold, 1 raise, 2 drink, 3 ahh
    rot(P, "hipL", 0, 0, 8); rot(P, "hipR", 0, 0, -8); sip_arm(P, i)
    reach(P, "L", (0.235, -0.03, 0.335)); rot(P, "head", [2, 0, -9, 3][i], [0, 0, 0, 6][i]); rot(P, "spine", [0, 0, -4, 0][i])
    return [None, None, CLOSED, HAPPY][i]
def p_sit_sip(P, i, at):                      # 0 raise, 1 drink; held high and to the side, clear of the monitor (front) or the head (back)
    C.p_sit_base(P); at = Vector(at)
    reach(P, "R", at + Vector((-0.045, 0.01, -0.01)), (1.5, 0.3, -0.6)); hold(P, CUP, at, [0, -30][i]); reach(P, "L", (0.13, -0.22, 0.40), (1, 0.3, -0.6))
def p_sit_sip_front(P, i):
    p_sit_sip(P, i, [(-0.36, -0.20, 0.76), (-0.07, -0.33, 0.765)][i]); rot(P, "head", [0, -7][i], 0, [-6, -10][i])
    return [None, CLOSED][i]
def p_sit_sip_back(P, i):
    p_sit_sip(P, i, [(-0.33, -0.12, 0.56), (-0.27, -0.22, 0.70)][i]); rot(P, "head", [0, -10][i], [0, 5][i], [0, 14][i])

def p_pong(P, i):                             # 0 ready, 1 swing back, 2 hit, 3 follow through
    legs(P, (-24, 6), (34, 26), -0.022, 7)
    at, face = [((-0.19, -0.28, 0.52), 0), ((-0.42, 0.00, 0.44), -40), ((-0.10, -0.38, 0.66), 12), ((0.06, -0.31, 0.78), 48)][i]
    reach(P, "R", at, (1, 0.6, -0.8)); hold(P, PADDLE, at, -14, [-22, -60, -16, 34][i], face)
    reach(P, "L", [(0.24, -0.16, 0.40), (0.28, -0.16, 0.46), (0.30, 0.02, 0.44), (0.28, 0.06, 0.42)][i], (1, 0.4, -0.6))
    rot(P, "spine", [10, 6, 13, 11][i], 0, [0, -16, 8, 18][i]); rot(P, "head", -7, 0, [0, 14, -6, -12][i])
    if i == 1: lift(P, "hips", -0.01)

def p_arcade(P, i):                           # 0/1 hammer the buttons, 2/3 lean into a turn
    s = [0, 0, 1, -1][i]
    rot(P, "hipL", -6, 0, 10); rot(P, "hipR", -6, 0, -10); rot(P, "knL", 10); rot(P, "knR", 10)
    P["hips"].location.x += 0.03 * s; rot(P, "spine", 7, 9 * s); rot(P, "head", 3, 5 * s, [5, -5, 0, 0][i])
    dz = [(0.0, 0.045), (0.045, 0.0), (0.02, 0.0), (0.0, 0.02)][i]
    reach(P, "L", (0.25, -0.20, 0.42 + dz[0]), (2, 0.4, -0.2)); reach(P, "R", (-0.25, -0.20, 0.42 + dz[1]), (2, 0.4, -0.2))

def p_read(P, i):                             # 0 left page, 1 right page, 2 turn the page
    legs(P, (-82, -82), (62, 62), spread=3); rot(P, "spine", -7)
    at = (0, -0.28, 0.475); hold(P, BOOK, at, -16)
    reach(P, "L", (0.135, -0.27, 0.45), (1, 0.3, -0.8))
    reach(P, "R", (0.0, -0.31, 0.56) if i == 2 else (-0.135, -0.27, 0.45), (1, 0.3, -0.8))
    rot(P, "head", 9, 0, [-9, 9, 0][i])

def p_beanbag(P, i):                          # low in the bag, legs out, laptop on the lap; 2 look up and think, 3 it works!
    legs(P, (-86, -82), (22, 30), -0.13, 9); rot(P, "spine", -13)
    hold(P, LAPTOP, (0, -0.25, 0.375), 8)
    dz = [(0.03, 0), (0, 0.03), (0, 0), (0, 0)][i]
    if i == 3:
        for s, x in (("L", 1), ("R", -1)): reach(P, s, (0.33 * x, -0.05, 0.80), (1, 0.2, -0.3))
        return HAPPY
    reach(P, "L", (0.125, -0.22, 0.40 + dz[0]), (1.2, 0.3, -0.4)); reach(P, "R", (-0.125, -0.22, 0.40 + dz[1]), (1.2, 0.3, -0.4))
    rot(P, "head", [9, 11, -5][i], [0, 0, 7][i], [0, 0, 14][i])

def up_arms(P, i):                            # fists up, in turn
    a, b = [((0.35, -0.04, 0.84), (-0.30, -0.06, 0.74)), ((0.30, -0.06, 0.74), (-0.35, -0.04, 0.84))][i]
    reach(P, "L", a, (1, 0.2, -0.3)); reach(P, "R", b, (1, 0.2, -0.3))
def p_cheer(P, i):                            # 0 crouch, 1 jump, 2 top, 3 land
    if i in (0, 3): legs(P, (-30, -30), (46, 46), -0.035, 8)
    else:
        lift(P, "hips", [0, 0.05, 0.085][i]); rot(P, "knL", 30); rot(P, "knR", 30)
        rot(P, "hipL", [0, 8, -20][i], -10); rot(P, "hipR", [0, 8, -20][i], 10)
    if i == 0: rot(P, "spine", 10); reach(P, "L", (0.27, -0.10, 0.40), (1, 0.6, -0.4)); reach(P, "R", (-0.27, -0.10, 0.40), (1, 0.6, -0.4))
    else: up_arms(P, i % 2); rot(P, "head", -4, 0, [0, 6, -6, 0][i])
    return HAPPY
def p_sit_cheer(P, i):
    C.p_sit_base(P); up_arms(P, i); rot(P, "head", -3, [4, -4][i]); lift(P, "spine", [0.012, 0][i])
    return HAPPY

WAVE = [(0.34, -0.05, 0.83), (0.43, -0.05, 0.74)]
def p_wave(P, i):
    rot(P, "hipL", 0, 0, 8); rot(P, "hipR", 0, 0, -8); reach(P, "L", WAVE[i], (1, 0.1, -0.6)); reach(P, "R", (-0.235, -0.03, 0.335))
    rot(P, "head", 0, -5); rot(P, "spine", 0, 2)
    return HAPPY
def p_sit_wave(P, i):
    C.p_sit_base(P); reach(P, "L", WAVE[i], (1, 0.1, -0.6)); reach(P, "R", (-0.13, -0.22, 0.40), (1, 0.3, -0.6)); rot(P, "head", 0, -5)
    return HAPPY
def p_sit_wave_back(P, i):                    # turns round in the chair to look at you
    C.p_sit_base(P); rot(P, "spine", -4, 0, 45); rot(P, "head", -4, 0, 92)
    reach(P, "R", [(-0.40, 0.20, 0.82), (-0.47, 0.22, 0.71)][i], (1, -0.2, -0.6)); reach(P, "L", (0.13, -0.22, 0.40), (1, 0.3, -0.6))
    return HAPPY

def long_stretch(P, i):                       # 0 arms coming up, 1 all the way, 2 and over to one side
    for s, x in (("L", 1), ("R", -1)): reach(P, s, [(0.36 * x, -0.06, 0.66), (0.17 * x, 0.02, 1.13), (0.17 * x, 0.02, 1.13)][i], (1, 0.1, -0.3))
    rot(P, "spine", [-2, -8, -6][i], [0, 0, 11][i]); rot(P, "head", [0, -8, -5][i], [0, 0, 6][i])
    return CLOSED if i else None
def p_stretch(P, i):
    rot(P, "hipL", 0, 0, 8); rot(P, "hipR", 0, 0, -8); lift(P, "hips", [0, 0.012, 0.006][i]); return long_stretch(P, i)
def p_sit_stretch(P, i): C.p_sit_base(P); return long_stretch(P, i)

# name, frames, pose, facing, props, fps, seq (frame order when played, "": 0..n-1)
ANIMS = [
    ("sit_sofa", 4, p_sofa, "front", (), 1.2, "0101012201010133"),
    ("sit_sofa_back", 2, p_sofa_back, "back", (), 0.9, ""),
    ("sleep", 2, p_sleep, "front", (), 0.7, ""),
    ("sip", 4, p_sip, "front", (CUP,), 2.5, "0000122213300000"),
    ("pingpong", 4, p_pong, "side", (PADDLE,), 6, "01230000"),
    ("arcade", 4, p_arcade, "back", (), 6, "0101201013310101"),
    ("sit_read_sofa", 3, p_read, "front", (BOOK,), 1.0, "00001111200001112"),
    ("beanbag_laptop", 4, p_beanbag, "front", (LAPTOP,), 7, "0101010122220101010101010101222201010101010133330101"),
    ("cheer", 4, p_cheer, "front", (), 8, "012123"),
    ("wave", 2, p_wave, "front", (), 5, ""),
    ("stretch", 3, p_stretch, "front", (), 2, "0111222110"),
    ("sit_wave_front", 2, p_sit_wave, "front", (), 5, ""), ("sit_wave_back", 2, p_sit_wave_back, "back", (), 5, ""),
    ("sit_stretch_front", 3, p_sit_stretch, "front", (), 2, "01112210"), ("sit_stretch_back", 3, p_sit_stretch, "back", (), 2, "01112210"),
    ("sit_sip_front", 2, p_sit_sip_front, "front", (CUP,), 2, "011110"), ("sit_sip_back", 2, p_sit_sip_back, "back", (CUP,), 2, "011110"),
    ("sit_cheer_front", 2, p_sit_cheer, "front", (), 6, ""), ("sit_cheer_back", 2, p_sit_cheer, "back", (), 6, ""),
]
if ONLY: ANIMS = [a for a in ANIMS if a[0] in ONLY]

def apply(anim, i):
    for okey, hair, P, G, objs in C.CHARS:
        reset(P); P["root"].rotation_euler = (0, 0, C.FACE[anim[3]])
        face = anim[2](P, i) or "face"
        for g in GROUPS: R.show(G[g], g == face or g in anim[4])

# ------------------------------------------------------------------------------------------------

def main():
    t0 = time.time()
    packers = {s: {ok: R.Packer(width=512 * s) for ok in C.OUTFITS} for s in (1, 2)}
    heads = {"1x": {}, "2x": {}}
    for scale in (1, 2):
        C.set_scale(scale)
        for anim in ANIMS: C.render_anim(anim, scale, packers[scale], heads[f"{scale}x"], apply, "life")
    C.report_clipped(packers)
    names = [f"{a[0]}_{i}" for a in ANIMS for i in range(a[1])]
    sections, total = {}, 0
    for okey in C.OUTFITS:
        for scale in (1, 2):
            path = f"characters/life_{okey}_{scale}x.png"
            frames = packers[scale][okey].save(os.path.join(R.OUT, path), R.write_png8, keep_order=True)
            total += os.path.getsize(os.path.join(R.OUT, path))
            for hair in C.HAIRS:
                f = [frames[f"{hair}/{k}"] for k in names]
                sections.setdefault(f"{okey}/{hair}", {})[f"{scale}x"] = [v for a in f for v in (a["x"], a["y"], a["w"], a["h"], a["ox"] - C.BLEED[0] * scale, a["oy"] - C.BLEED[1] * scale)]
    keys = [R.PALETTE[f"{k}.{i}"] for k in ("skin", "hair") for i in range(3)] + [R.PALETTE["blush"]]
    clash = [k for k, v in R.PALETTE.items() if v in keys and k.split(".")[0] not in ("skin", "hair", "blush")]
    assert not clash, f"palette entries clash with the swap colours: {clash}"
    meta = {
        "version": 1, "generator": "build_characters_life.py",
        "note": "Same cell, anchor and colour swap as characters.json. Sheet: characters/life_<outfit>_<res>.png. sections[outfit/hair][res] = x,y,w,h,ox,oy for each of frameNames, in one flat list. seq: frame order when played.",
        "frameNames": names, "head": heads, "sections": sections,
        "anims": {a[0]: {"frames": a[1], "facing": a[3], "fps": a[5], "seq": [int(c) for c in a[6]] or list(range(a[1]))} for a in ANIMS},
    }
    with open(os.path.join(R.OUT, "characters_life.json"), "w") as fh: json.dump(meta, fh, separators=(",", ":"))
    print(f"DONE {time.time() - t0:.1f}s, PNG total {total / 1024:.0f} KB", flush=True)

if __name__ == "__main__": main()
