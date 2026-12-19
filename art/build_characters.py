# Full character set for the agent office: 11 department outfits x 4 hair shapes x 68 frames,
# at 1x (48x60 cell) and 2x (96x120, rendered native), plus chair layers. Uses lib_render.py.
#
# Run (from the repo root): /Applications/Blender.app/Contents/MacOS/Blender -b --python art/build_characters.py [-- --quick]
# Output: public/art/characters/<outfit>_1x.png, <outfit>_2x.png, chairs_1x.png, chairs_2x.png, public/art/characters.json
#         (--quick: 3 outfits only, written to art/tmp/quick/ instead, so the served sheets stay intact)
#
# All 44 outfit/hair combos are posed identically and rendered in ONE grid render per frame
# (orthographic camera + sun light = every cell renders exactly the same as if alone).
import sys, os, math, json, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
from mathutils import Vector
import lib_render as R

QUICK = "--quick" in sys.argv
if QUICK: R.OUT = os.path.join(R.TMP, "quick")
CELL = (48, 60)
TARGET = Vector((0, 0, 0.505))
PAD = (10, 14)                               # render margin per side (1x px) so nothing bleeds between grid cells
RCELL = (CELL[0] + 2 * PAD[0], CELL[1] + 2 * PAD[1])
BLEED = [0, 0]                               # extra px kept around the cell per side (the life sheets set it: arms reach further)
CHAR_SCALE = 0.9                             # whole character (and chair) scale, so every pose fits 48x60 at PX=56                  # world point at the centre of cell (0, 0)
OUTDIR = os.path.join(R.OUT, "characters"); os.makedirs(OUTDIR, exist_ok=True)

# Reserved swap colours: every character renders skin/hair/blush with these exact keys
SKIN_KEY, HAIR_KEY, BLUSH_KEY = "#dba47f", "#5a3922", "#e0907a"
APP_SKIN = ["#f2cba7", "#dba47f", "#b77c57", "#8c5839", "#5f3b27"]
APP_HAIR = ["#2a1d17", "#5a3922", "#a5672f", "#d9b66b", "#9ca5af", "#b9473a", "#3d4270"]

HAIRS = ["short", "bob", "bun", "curly"]
OUTFITS = {
    "research": dict(label="Research: lab coat", top="#e3e7ec", sleeve="#e3e7ec", legs="#3a4252", shoes="#2a2320", inner="#7d62a8"),
    "frontend": dict(label="Design & UI: bright hoodie + big headphones", top="#f0709a", sleeve="#f0709a", legs="#34506f", shoes="#eef0f2", pocket="#d45a84", phones="#3fd0c0", band="#f4f1ea"),
    "backend": dict(label="Server & API: dark hoodie + headset with mic", top="#2c3550", sleeve="#2c3550", legs="#23293a", shoes="#59606c", pocket="#232b42", phones="#7a8499", mic="#5fb8ff"),
    "data": dict(label="Data: vest over a shirt", top="#eef0f0", sleeve="#eef0f0", legs="#3d4a5a", shoes="#3a2b22", vest="#2f8f86"),
    "qa": dict(label="QA & Testing: polo + ID badge on lanyard", top="#5fae55", sleeve="#5fae55", legs="#4a4f5c", shoes="#e7e9ec", collar="#7fcf74", lanyard="#1f2a3a", badge="#f4f6f8", stripe="#8be37f"),
    "security": dict(label="Security: dark jacket + cap", top="#3a4356", sleeve="#3a4356", legs="#262b36", shoes="#15181e", cap="#344062", capbadge="#ff6b6b"),
    "review": dict(label="Code Review: shirt + tie + glasses", top="#cfe0f2", sleeve="#cfe0f2", legs="#3b3f4a", shoes="#2a2320", tie="#e6b84a"),
    "docs": dict(label="Docs & Writing: cardigan + scarf", top="#b8743f", sleeve="#b8743f", legs="#4a3f3a", shoes="#3d2a20", inner="#efe6d2", scarf="#c2453b"),
    "ops": dict(label="Build & Release: hi-vis vest + hard hat", top="#6b7380", sleeve="#6b7380", legs="#6e6a52", shoes="#5a3d2a", vest="#f08a24", hat="#f2c230"),
    "general": dict(label="General: plain shirt", top="#7fb8ab", sleeve="#7fb8ab", legs="#39414f", shoes="#2a2320", collar="#a3d3c7"),
    "lead": dict(label="Lead: blazer", top="#3b4357", sleeve="#3b4357", legs="#2c3240", shoes="#1b1d22", inner="#f2f2ee", square="#ffd166"),
}
if QUICK:
    OUTFITS = {k: OUTFITS[k] for k in ("research", "backend", "ops")}
HATTED = {"ops", "security"}

R.init_scene()
SKIN = R.toon("skin", SKIN_KEY); HAIR = R.toon("hair", HAIR_KEY); BLUSH = R.flat("blush", BLUSH_KEY)
INK = R.INKM
EYE = R.flat("eye", "#1b1d26"); MOUTH = R.flat("mouth", "#6b3a33")
WHITE = R.flat("eyewhite", "#f4f6f8"); MOUTHOPEN = R.flat("mouthopen", "#4a1f22"); SWEAT = R.flat("sweat", "#9fd6f5")
LENS = R.flat("lens", "#cfe3f0")

# ------------------------------------------------------------------------------------------------
# Character

def build(tag, okey, o, hair, base):
    W = lambda x, y, z: base + Vector((x, y, z))
    P, G = {}, {"face": [], "panic": [], "box": [], "folder": []}
    P["root"] = R.pivot(f"{tag}_root", W(0, 0, 0))
    P["hips"] = R.pivot(f"{tag}_hips", W(0, 0, 0.30), P["root"])
    P["spine"] = R.pivot(f"{tag}_spine", W(0, 0, 0.32), P["hips"])
    P["head"] = R.pivot(f"{tag}_head", W(0, 0, 0.58), P["spine"])
    for s, x in (("L", 1), ("R", -1)):
        P["sh" + s] = R.pivot(f"{tag}_sh{s}", W(0.215 * x, 0, 0.535), P["spine"])
        P["el" + s] = R.pivot(f"{tag}_el{s}", W(0.215 * x, 0, 0.43), P["sh" + s])
        P["hip" + s] = R.pivot(f"{tag}_hip{s}", W(0.08 * x, 0, 0.30), P["hips"])
        P["kn" + s] = R.pivot(f"{tag}_kn{s}", W(0.08 * x, 0, 0.165), P["hip" + s])
    m = lambda k: R.toon(f"{okey}_{k}", o[k])
    f = lambda k: R.flat(f"{okey}_{k}", o[k])
    top, sleeve, legs, shoes = m("top"), m("sleeve"), m("legs"), m("shoes")
    sp, hd, hp = P["spine"], P["head"], P["hips"]
    n = lambda s: f"{tag}_{s}"
    for s, x in (("L", 1), ("R", -1)):
        R.box(n("thigh" + s), (0.115, 0.12, 0.15), W(0.08 * x, 0, 0.235), legs, P["hip" + s], bevel=0.02)
        R.box(n("shin" + s), (0.105, 0.11, 0.12), W(0.08 * x, 0, 0.11), legs, P["kn" + s], bevel=0.02)
        R.box(n("shoe" + s), (0.12, 0.18, 0.07), W(0.08 * x, -0.025, 0.035), shoes, P["kn" + s], bevel=0.025)
        R.box(n("uarm" + s), (0.095, 0.105, 0.13), W(0.215 * x, 0, 0.48), sleeve, P["sh" + s], bevel=0.03)
        R.box(n("farm" + s), (0.088, 0.095, 0.10), W(0.215 * x, 0, 0.385), SKIN if okey == "data" else sleeve, P["el" + s], bevel=0.03)
        R.ball(n("hand" + s), 0.052, W(0.215 * x, -0.005, 0.315), SKIN, P["el" + s], seg=8, rings=6)
    R.box(n("pelvis"), (0.31, 0.20, 0.09), W(0, 0, 0.29), legs, hp, bevel=0.03)
    R.box(n("torso"), (0.35, 0.23, 0.26), W(0, 0, 0.435), top, sp, bevel=0.05, seg=3)
    # head + faces
    R.box(n("headm"), (0.47, 0.41, 0.38), W(0, 0, 0.775), SKIN, hd, bevel=0.085, seg=3)
    for x in (1, -1):
        G["face"].append(R.box(n(f"eye{x}"), (0.06, 0.03, 0.095), W(0.105 * x, -0.198, 0.765), EYE, hd, bevel=0.02, hull=False))
        R.box(n(f"blush{x}"), (0.075, 0.02, 0.035), W(0.175 * x, -0.196, 0.705), BLUSH, hd, bevel=0.01, hull=False)
        G["panic"].append(R.box(n(f"pwhite{x}"), (0.10, 0.03, 0.12), W(0.105 * x, -0.198, 0.77), WHITE, hd, bevel=0.03, hull=False))
        G["panic"].append(R.box(n(f"ppupil{x}"), (0.035, 0.03, 0.045), W(0.105 * x, -0.208, 0.765), EYE, hd, bevel=0.01, hull=False))
        G["panic"].append(R.box(n(f"pbrow{x}"), (0.09, 0.03, 0.022), W(0.11 * x, -0.20, 0.855), EYE, hd, bevel=0.0, hull=False, rot=(0, math.radians(-18 * x), 0)))
    G["face"].append(R.box(n("mouth"), (0.06, 0.02, 0.018), W(0, -0.2, 0.69), MOUTH, hd, bevel=0.005, hull=False))
    G["panic"].append(R.box(n("pmouth"), (0.085, 0.02, 0.07), W(0, -0.2, 0.68), MOUTHOPEN, hd, bevel=0.025, hull=False))
    G["panic"].append(R.ball(n("psweat"), 0.034, W(-0.27, -0.10, 0.90), SWEAT, hd, scale=(1, 1, 1.45), seg=8, rings=6))
    hatted = okey in HATTED
    build_hair(n, hair, hatted, W, hd)
    build_outfit(n, okey, o, m, f, W, P)
    # props held in carry poses (parented to the torso so they move with the body)
    G["box"].append(R.box(n("cbox"), (0.42, 0.22, 0.24), W(0, -0.22, 0.43), R.toon("cardboard", "#b88a55"), sp, bevel=0.012))
    G["box"].append(R.box(n("ctape"), (0.06, 0.225, 0.005), W(0, -0.22, 0.551), R.flat("tape", "#d9c39a"), sp, bevel=0.0, hull=False))
    G["folder"].append(R.box(n("folder"), (0.19, 0.035, 0.25), W(0.10, -0.165, 0.43), R.toon("folder", "#e2c27a"), sp, bevel=0.008, rot=(0, math.radians(8), 0)))
    G["folder"].append(R.box(n("ftab"), (0.07, 0.036, 0.03), W(0.05, -0.165, 0.565), R.toon("folder", "#e2c27a"), sp, bevel=0.005))
    P["root"].scale = (CHAR_SCALE,) * 3
    objs = [ob for ob in bpy.data.objects if ob.name.startswith(tag + "_") and ob.type == "MESH"]
    return P, G, objs

def build_hair(n, style, hatted, W, hd):
    if not hatted:
        if style == "curly":
            k = 0
            for (u, v) in [(a, b) for b in (0.35, 0.75, 1.15) for a in range(0, 360, 40 if b < 1 else 72)]:
                th, ph = math.radians(u), v
                x, y, z = 0.25 * math.cos(th) * math.cos(ph * 0.8), 0.02 + 0.22 * math.sin(th) * math.cos(ph * 0.8), 0.86 + 0.16 * math.sin(ph * 0.9)
                if y < -0.12 and z < 0.93: continue          # keep the face clear
                R.ball(n(f"curl{k}"), 0.085, W(x, y, z), HAIR, hd, seg=8, rings=6); k += 1
            R.ball(n("curltop"), 1.0, W(0, 0.02, 0.93), HAIR, hd, scale=(0.24, 0.22, 0.12), seg=12, rings=8)
            for i, x in enumerate((-0.15, -0.05, 0.05, 0.15)):
                R.ball(n(f"curlf{i}"), 0.06, W(x, -0.18, 0.895 - 0.01 * (i % 2)), HAIR, hd, seg=8, rings=6, hull=False)
        else:
            R.ball(n("hairtop"), 1.0, W(0, 0.02, 0.905), HAIR, hd, scale=(0.265, 0.235, 0.135), seg=16, rings=10)
            if style == "bob":
                R.box(n("fringe"), (0.47, 0.07, 0.085), W(0, -0.18, 0.885), HAIR, hd, bevel=0.03, hull=False)
            else:
                for i, (x, w) in enumerate(((-0.11, 0.15), (0.05, 0.20), (0.18, 0.10))):
                    R.ball(n(f"fringe{i}"), 1.0, W(x, -0.17, 0.88 - (0.012 if i == 1 else 0)), HAIR, hd, scale=(w / 2 + 0.03, 0.06, 0.07), seg=10, rings=6, hull=False)
    # back + sides (also visible under hats)
    if style == "bob":
        R.box(n("hairback"), (0.53, 0.17, 0.40), W(0, 0.15, 0.76), HAIR, hd, bevel=0.06, seg=3)
        for x in (1, -1):
            R.box(n(f"hairside{x}"), (0.08, 0.36, 0.34), W(0.24 * x, 0.02, 0.75), HAIR, hd, bevel=0.035)
    elif style == "curly":
        for i, (x, z) in enumerate(((-0.2, 0.70), (0, 0.66), (0.2, 0.70), (-0.12, 0.80), (0.12, 0.80))):
            R.ball(n(f"curlb{i}"), 0.09, W(x, 0.17, z), HAIR, hd, seg=8, rings=6)
        for x in (1, -1):
            for j, (y, z) in enumerate(((0.06, 0.82), (-0.02, 0.73))):
                R.ball(n(f"curls{x}{j}"), 0.07, W(0.245 * x, y, z), HAIR, hd, seg=8, rings=6)
    else:
        R.box(n("hairback"), (0.505, 0.13, 0.30), W(0, 0.155, 0.80), HAIR, hd, bevel=0.05)
        for x in (1, -1):
            R.box(n(f"hairside{x}"), (0.06, 0.30, 0.19), W(0.236 * x, 0.04, 0.84), HAIR, hd, bevel=0.02)
    if style == "bun":
        if hatted: R.ball(n("bun"), 0.095, W(0, 0.22, 0.70), HAIR, hd, seg=10, rings=8)
        else: R.ball(n("bun"), 0.098, W(0, 0.16, 0.965), HAIR, hd, seg=10, rings=8)

def collar(n, W, sp, mat):
    for x in (1, -1):
        R.box(n(f"collar{x}"), (0.11, 0.05, 0.035), W(0.06 * x, -0.10, 0.565), mat, sp, bevel=0.01, rot=(0, 0, math.radians(-14 * x)))

def build_outfit(n, k, o, m, f, W, P):
    sp, hd, hp = P["spine"], P["head"], P["hips"]
    if k == "research":
        R.box(n("coattail"), (0.37, 0.25, 0.17), W(0, 0, 0.245), m("top"), hp, bevel=0.03)
        R.box(n("shirtv"), (0.10, 0.02, 0.15), W(0, -0.115, 0.48), m("inner"), sp, bevel=0.01, hull=False)
        for x in (1, -1):
            R.box(n(f"lapel{x}"), (0.012, 0.02, 0.24), W(0.058 * x, -0.118, 0.44), INK, sp, bevel=0.0, hull=False)
        R.box(n("pen"), (0.025, 0.02, 0.07), W(0.115, -0.118, 0.515), R.toon("pen", "#4f8fe0"), sp, bevel=0.005, hull=False)
        R.box(n("pocket"), (0.08, 0.02, 0.05), W(0.115, -0.117, 0.47), R.toon("research_pock", "#c9ced6"), sp, bevel=0.005, hull=False)
    elif k in ("frontend", "backend"):
        R.box(n("hood"), (0.38, 0.16, 0.15), W(0, 0.115, 0.605), m("top"), sp, bevel=0.06, seg=3)
        R.box(n("pocket"), (0.22, 0.02, 0.075), W(0, -0.117, 0.365), m("pocket"), sp, bevel=0.01, hull=False)
        for x in (1, -1):
            R.box(n(f"string{x}"), (0.016, 0.02, 0.075), W(0.045 * x, -0.118, 0.51), R.flat("string", "#e8e4da"), sp, bevel=0.0, hull=False)
        if k == "frontend":   # big over-ear headphones
            R.arc(n("band"), 0.275, 0.05, W(0, 0.01, 0.80), m("band"), hd)
            for x in (1, -1):
                R.cyl(n(f"cup{x}"), 0.105, 0.09, W(0.27 * x, 0.01, 0.77), m("phones"), hd, axis="X", seg=12)
        else:                 # slim headset, one ear, mic boom to the mouth
            R.arc(n("band"), 0.262, 0.032, W(0, 0.0, 0.80), m("phones"), hd)
            R.cyl(n("cup"), 0.07, 0.06, W(0.255, 0.0, 0.78), m("phones"), hd, axis="X")
            R.cyl(n("padR"), 0.035, 0.03, W(-0.25, 0.0, 0.78), m("phones"), hd, axis="X")
            R.box(n("boom"), (0.025, 0.20, 0.025), W(0.235, -0.10, 0.72), m("phones"), hd, bevel=0.0, rot=(math.radians(25), 0, math.radians(-20)))
            R.ball(n("mic"), 0.03, W(0.19, -0.205, 0.675), R.flat("backend_micc", o["mic"]), hd, seg=8, rings=6)
    elif k == "data":
        R.box(n("vest"), (0.365, 0.24, 0.21), W(0, 0, 0.425), m("vest"), sp, bevel=0.04, seg=3)
        R.box(n("vneck"), (0.11, 0.02, 0.08), W(0, -0.122, 0.505), m("top"), sp, bevel=0.0, hull=False, rot=(0, math.radians(45), 0))
        for z in (0.44, 0.38):
            R.box(n(f"btn{z}"), (0.02, 0.02, 0.02), W(0, -0.123, z), R.flat("btn", "#d9dfe4"), sp, bevel=0.0, hull=False)
        collar(n, W, sp, m("top"))
        R.box(n("watch"), (0.10, 0.105, 0.025), W(0.215, 0, 0.35), R.toon("watch", "#2a2f3a"), P["elL"], bevel=0.005, hull=False)
    elif k == "qa":
        R.box(n("collarring"), (0.30, 0.21, 0.04), W(0, 0, 0.57), m("collar"), sp, bevel=0.015)
        R.box(n("placket"), (0.04, 0.02, 0.08), W(0, -0.118, 0.52), m("collar"), sp, bevel=0.0, hull=False)
        for x in (1, -1):
            R.box(n(f"lan{x}"), (0.018, 0.02, 0.16), W(0.04 * x, -0.12, 0.49), m("lanyard"), sp, bevel=0.0, hull=False, rot=(0, math.radians(-20 * x), 0))
        R.box(n("badge"), (0.09, 0.02, 0.11), W(0, -0.125, 0.40), f("badge"), sp, bevel=0.008)
        R.box(n("badgestripe"), (0.09, 0.022, 0.025), W(0, -0.127, 0.435), f("stripe"), sp, bevel=0.0, hull=False)
    elif k == "security":
        R.box(n("jcollar"), (0.33, 0.25, 0.07), W(0, 0, 0.575), m("top"), sp, bevel=0.02)
        R.box(n("zip"), (0.015, 0.02, 0.24), W(0, -0.118, 0.44), R.flat("zip", "#8b93a1"), sp, bevel=0.0, hull=False)
        R.box(n("hem"), (0.36, 0.24, 0.05), W(0, 0, 0.31), m("top"), hp, bevel=0.02)
        R.ball(n("capdome"), 0.25, W(0, 0.015, 0.93), m("cap"), hd, scale=(1.0, 0.95, 0.5), seg=14, rings=10, half=True)
        R.box(n("visor"), (0.30, 0.10, 0.025), W(0, -0.255, 0.945), m("cap"), hd, bevel=0.01, rot=(math.radians(-12), 0, 0))
        R.box(n("capbadge"), (0.07, 0.02, 0.05), W(0, -0.185, 1.02), f("capbadge"), hd, bevel=0.0, hull=False)
    elif k == "review":
        collar(n, W, sp, R.toon("collarwhite", "#f4f6f8"))
        R.box(n("knot"), (0.05, 0.02, 0.035), W(0, -0.12, 0.545), m("tie"), sp, bevel=0.005, hull=False)
        R.box(n("tie"), (0.05, 0.02, 0.19), W(0, -0.12, 0.43), m("tie"), sp, bevel=0.008, hull=False)
        for x in (1, -1):
            R.box(n(f"lens{x}"), (0.11, 0.02, 0.105), W(0.105 * x, -0.195, 0.77), LENS, hd, bevel=0.03, hull=False)
            R.box(n(f"rim{x}"), (0.125, 0.015, 0.12), W(0.105 * x, -0.192, 0.77), INK, hd, bevel=0.035, hull=False)
        R.box(n("bridge"), (0.06, 0.02, 0.02), W(0, -0.197, 0.79), INK, hd, bevel=0.0, hull=False)
    elif k == "docs":
        R.box(n("inner"), (0.11, 0.02, 0.25), W(0, -0.117, 0.44), m("inner"), sp, bevel=0.0, hull=False)
        for z in (0.48, 0.42, 0.36):
            R.box(n(f"cbtn{z}"), (0.022, 0.02, 0.022), W(0.07, -0.119, z), R.flat("cbtn", "#5a3a22"), sp, bevel=0.0, hull=False)
        R.box(n("scarf"), (0.37, 0.27, 0.075), W(0, 0, 0.59), m("scarf"), sp, bevel=0.03, seg=3)
        R.box(n("scarftail"), (0.08, 0.035, 0.20), W(0.09, -0.13, 0.47), m("scarf"), sp, bevel=0.015)
        R.box(n("hem"), (0.36, 0.24, 0.06), W(0, 0, 0.31), m("top"), hp, bevel=0.02)
    elif k == "ops":
        R.box(n("vestm"), (0.37, 0.245, 0.23), W(0, 0, 0.45), m("vest"), sp, bevel=0.04, seg=3)
        for z in (0.405, 0.48):
            R.box(n(f"stripe{z}"), (0.375, 0.25, 0.028), W(0, 0, z), R.flat("reflect", "#e9eef2"), sp, bevel=0.0, hull=False)
        R.ball(n("dome"), 0.25, W(0, 0.0, 0.905), m("hat"), hd, scale=(1.0, 0.92, 0.62), seg=14, rings=10, half=True)
        R.cyl(n("brim"), 0.30, 0.03, W(0, -0.02, 0.905), m("hat"), hd, seg=16)
        R.box(n("ridge"), (0.05, 0.40, 0.04), W(0, 0.0, 1.06), m("hat"), hd, bevel=0.015, hull=False)
    elif k == "general":
        collar(n, W, sp, m("collar"))
        R.box(n("placket"), (0.02, 0.02, 0.20), W(0, -0.118, 0.45), R.toon("general_line", "#5f9a8d"), sp, bevel=0.0, hull=False)
    elif k == "lead":
        R.box(n("shirtv"), (0.12, 0.02, 0.15), W(0, -0.116, 0.49), m("inner"), sp, bevel=0.0, hull=False)
        R.box(n("ltie"), (0.035, 0.022, 0.13), W(0, -0.12, 0.47), R.toon("lead_tie", "#8a2f3a"), sp, bevel=0.005, hull=False)
        for x in (1, -1):
            R.box(n(f"lapel{x}"), (0.05, 0.03, 0.17), W(0.07 * x, -0.12, 0.49), R.toon("lead_lapel", "#4a536a"), sp, bevel=0.01, hull=False, rot=(0, math.radians(-16 * x), 0))
        R.box(n("square"), (0.06, 0.02, 0.03), W(-0.115, -0.119, 0.50), f("square"), sp, bevel=0.0, hull=False)
        R.box(n("hem"), (0.37, 0.25, 0.09), W(0, 0, 0.30), m("top"), hp, bevel=0.03)

# ------------------------------------------------------------------------------------------------
# Build the grid: rows = outfits, cols = hairs

CHARS = []          # (okey, hair, P, G, objs)
for r_, (okey, o) in enumerate(OUTFITS.items()):
    for c_, hair in enumerate(HAIRS):
        base = R.cell_offset(c_, r_, RCELL)
        P, G, objs = build(f"{okey}_{hair}", okey, o, hair, base)
        CHARS.append((okey, hair, P, G, objs))
COLS, ROWS = len(HAIRS), len(OUTFITS)

# Chair (for layering), built at the general/short cell if present else the first
ref = next((c for c in CHARS if c[0] == "general" and c[1] == "short"), CHARS[0])
ref_base = R.REST[ref[2]["root"].name]
chair_root = R.pivot("chair_root", ref_base)
def build_chair():
    W = lambda x, y, z: ref_base + Vector((x, y, z))
    seat, back, metal = R.toon("chair_seat", "#3a4556"), R.toon("chair_back", "#4b5a70"), R.toon("chair_metal", "#59616e")
    R.box("chair_seatm", (0.36, 0.34, 0.06), W(0, 0.03, 0.25), seat, chair_root, bevel=0.02)
    R.box("chair_backm", (0.36, 0.06, 0.13), W(0, 0.21, 0.345), back, chair_root, bevel=0.025, seg=3)
    R.box("chair_backpost", (0.05, 0.04, 0.06), W(0, 0.20, 0.27), metal, chair_root, bevel=0.005)
    R.cyl("chair_post", 0.022, 0.18, W(0, 0.03, 0.13), metal, chair_root)
    for a in (0, 1):
        R.box(f"chair_star{a}", (0.38 if a == 0 else 0.04, 0.04 if a == 0 else 0.38, 0.03), W(0, 0.03, 0.03), metal, chair_root, bevel=0.005)
    return [ob for ob in bpy.data.objects if ob.name.startswith("chair_") and ob.type == "MESH"]
CHAIR = build_chair()
chair_root.scale = (CHAR_SCALE,) * 3

# ------------------------------------------------------------------------------------------------
# Poses. Character faces -Y at rest. Pivot X rotation: negative swings a limb forward; positive on
# spine/head bends forward. Y rotation on a shoulder: negative raises the left (+X) arm sideways.

FACE = {"down": 0.0, "up": math.pi, "side": math.radians(66), "front": 0.0, "back": math.pi}
def rot(P, k, x=0.0, y=0.0, z=0.0): P[k].rotation_euler = (math.radians(x), math.radians(y), math.radians(z))
def reset(P):
    for k, e in P.items():
        if k != "root": R.reset_pivot(e)
def lift(P, k, dz): P[k].location.z += dz

def legs_walk(P, i, stride=26, knee=18):
    sw = [stride, 0, -stride, 0][i]
    rot(P, "hipL", -sw); rot(P, "hipR", sw)
    rot(P, "knL", knee if sw < 0 else 6); rot(P, "knR", knee if sw > 0 else 6)
    lift(P, "hips", 0.012 if i % 2 else -0.006)
    return sw

def p_walk(P, i):
    sw = legs_walk(P, i)
    rot(P, "shL", sw * 0.9); rot(P, "shR", -sw * 0.9); rot(P, "elL", -12); rot(P, "elR", -12); rot(P, "spine", 3)

def p_sit_base(P):
    lift(P, "hips", -0.015)
    rot(P, "hipL", -88); rot(P, "hipR", -88); rot(P, "knL", 88); rot(P, "knR", 88); rot(P, "spine", -4)

def p_sit_type(P, i):
    p_sit_base(P)
    up = [(10, 0), (0, 0), (0, 10), (0, 0)][i]
    rot(P, "shL", -46 + up[0] * 0.5, -30); rot(P, "shR", -46 + up[1] * 0.5, 30)
    rot(P, "elL", -38 + up[0] * 0.8); rot(P, "elR", -38 + up[1] * 0.8)
    rot(P, "head", [2, 4, 2, 0][i])

def p_sit_idle(P, i):
    p_sit_base(P)
    rot(P, "shL", -40, -22); rot(P, "shR", -40, 22); rot(P, "elL", -40); rot(P, "elR", -40)
    if i == 1: lift(P, "spine", -0.016); rot(P, "head", 5)

def p_sit_read(P, i):
    p_sit_base(P)
    rot(P, "shL", -40, -22); rot(P, "shR", -40, 22); rot(P, "elL", -40); rot(P, "elR", -40)
    rot(P, "head", 9, [-9, 9][i], [6, -6][i])

def p_stand_up(P, i):
    # 0: half risen, knees bent, leaning forward; 1: almost straight
    k = [1.0, 0.45][i]
    rot(P, "hipL", -48 * k); rot(P, "hipR", -48 * k); rot(P, "knL", 55 * k); rot(P, "knR", 55 * k)
    lift(P, "hips", -0.06 * k); rot(P, "spine", 24 * k); rot(P, "head", -10 * k)
    rot(P, "shL", -30 * k, -10); rot(P, "shR", -30 * k, 10); rot(P, "elL", -25); rot(P, "elR", -25)

def p_carry_box(P, i):
    legs_walk(P, i, stride=20, knee=14)
    rot(P, "shL", -72, -6); rot(P, "shR", -72, 6); rot(P, "elL", -22); rot(P, "elR", -22)
    rot(P, "spine", -3)

def p_carry_folder(P, i):
    sw = legs_walk(P, i)
    rot(P, "shL", -28, -4); rot(P, "elL", -105)
    rot(P, "shR", -sw * 0.9); rot(P, "elR", -12); rot(P, "spine", 3)

def p_flail(P, i):
    lift(P, "hips", [0.0, 0.03, 0.0, 0.03][i])
    lift(P, "shL", 0.21); lift(P, "shR", 0.21)
    a = [(-168, -150), (-150, -170), (-172, -152), (-152, -166)][i]
    rot(P, "shL", [-18, -8, -18, -8][i], a[0]); rot(P, "shR", [-8, -18, -8, -18][i], -a[1])
    rot(P, "elL", [-25, 20, -20, 25][i]); rot(P, "elR", [20, -25, 25, -20][i])
    rot(P, "hipL", [-6, 10, -6, 10][i]); rot(P, "hipR", [10, -6, 10, -6][i])
    rot(P, "knL", 12); rot(P, "knR", 12)
    rot(P, "head", 0, [6, -6, 6, -6][i], [10, -10, 10, -10][i])

def p_fire_run(P, i):
    legs_walk(P, i, stride=40, knee=40)
    lift(P, "hips", 0.012 if i % 2 else 0)
    rot(P, "spine", 12)
    lift(P, "shL", 0.18); lift(P, "shR", 0.18)
    rot(P, "shL", [-30, 20, -30, 20][i], [-165, -145, -158, -170][i]); rot(P, "shR", [20, -30, 20, -30][i], [150, 170, 165, 145][i])
    rot(P, "elL", [-20, 10, -25, 15][i]); rot(P, "elR", [10, -20, 15, -25][i])
    rot(P, "head", -8, 0, [8, -8, 8, -8][i])

# name, n frames, pose fn, facing, props group, panic face
ANIMS = [
    ("walk_down", 4, p_walk, "down", None, False), ("walk_up", 4, p_walk, "up", None, False), ("walk_side", 4, p_walk, "side", None, False),
    ("sit_type_back", 4, p_sit_type, "back", None, False), ("sit_type_front", 4, p_sit_type, "front", None, False),
    ("sit_idle_back", 2, p_sit_idle, "back", None, False), ("sit_idle_front", 2, p_sit_idle, "front", None, False),
    ("sit_read_back", 2, p_sit_read, "back", None, False), ("sit_read_front", 2, p_sit_read, "front", None, False),
    ("stand_up", 2, p_stand_up, "front", None, False), ("stand_up_back", 2, p_stand_up, "back", None, False),
    ("carry_box_down", 4, p_carry_box, "down", "box", False), ("carry_box_up", 4, p_carry_box, "up", "box", False), ("carry_box_side", 4, p_carry_box, "side", "box", False),
    ("carry_folder_down", 4, p_carry_folder, "down", "folder", False), ("carry_folder_up", 4, p_carry_folder, "up", "folder", False), ("carry_folder_side", 4, p_carry_folder, "side", "folder", False),
    ("fire_flail", 4, p_flail, "down", None, True),
    ("fire_run_side", 4, p_fire_run, "side", None, True), ("fire_run_down", 4, p_fire_run, "down", None, True),
]
if QUICK:
    ANIMS = [a for a in ANIMS if a[0] in ("walk_down", "sit_type_back", "carry_box_side", "fire_flail", "fire_run_side")]
FPS = {"walk": 8, "sit_type": 10, "sit_idle": 0.8, "sit_read": 0.42, "stand_up": 8, "carry_box": 8, "carry_folder": 8, "fire_flail": 10, "fire_run": 12}

def apply(anim, i):
    name, n, fn, face, prop, panic = anim
    for okey, hair, P, G, objs in CHARS:
        reset(P)
        P["root"].rotation_euler = (0, 0, FACE[face])
        fn(P, i)
        R.show(G["box"], prop == "box"); R.show(G["folder"], prop == "folder")
        R.show(G["face"], not panic); R.show(G["panic"], panic)

def head_point(P):
    """1x pixel of the top of the head (above the hair) in the cell, for effects."""
    bpy.context.view_layer.update()
    top = P["head"].matrix_world @ Vector((0, 0, 0.47))
    return R.project(top - R.REST[P["root"].name], TARGET, CELL)

# ------------------------------------------------------------------------------------------------
# Render

t0 = time.time()
EXT = {}     # anim key -> [min top, max bottom, min left, max right] in 1x cell px (can be outside 0..cell)
import numpy as np
def crop(idx, scale, key):
    """Padded render cell -> CELL (centred), with the 1px ink ring; track content extents."""
    ys, xs = np.nonzero(idx >= 0)
    if len(xs):
        e = EXT.setdefault(key, [1e9, -1e9, 1e9, -1e9])
        e[0] = min(e[0], ys.min() / scale - PAD[1]); e[1] = max(e[1], (ys.max() + 1) / scale - PAD[1])
        e[2] = min(e[2], xs.min() / scale - PAD[0]); e[3] = max(e[3], (xs.max() + 1) / scale - PAD[0])
    px, py = (PAD[0] - BLEED[0]) * scale, (PAD[1] - BLEED[1]) * scale
    out = idx[py:idx.shape[0] - py, px:idx.shape[1] - px]
    return R.outline_ring(out, R.palette_arrays()[2])
def set_scale(scale):
    R.set_hull(scale)
    for m_ in R.HULLED: m_.thickness /= CHAR_SCALE     # keep the outline 1 output px after scaling

def render_anim(anim, scale, packers, heads, apply=apply, key="chars"):
    """Every frame of one anim for the whole grid: adds "<hair>/<anim>_<i>" to packers[outfit], head points to heads."""
    for i in range(anim[1]):
        fname = f"{anim[0]}_{i}"
        apply(anim, i)
        cells = R.render_cells(f"{key}_{fname}_{scale}x", TARGET, RCELL, scale, COLS, ROWS, ring=False)
        for okey, hair, P, G, objs in CHARS:
            ri, ci = list(OUTFITS).index(okey), HAIRS.index(hair)
            packers[okey].add(f"{hair}/{fname}", R.to_rgba(crop(cells[ri][ci], scale, f"{scale}x:{fname}")))
        heads[fname] = [round(v * scale, 1) for v in head_point(ref[2])]
    print(f"[{time.time() - t0:6.1f}s] {scale}x {anim[0]}", flush=True)

def report_clipped(packers):
    """Print the frames that touch the cell edge (they would be cut off)."""
    clip = {}
    for scale in packers:
        for okey, pk in packers[scale].items():
            for name, img, ox, oy in pk.items:
                h, w = img.shape[:2]
                for e, hit in (("L", ox <= 0), ("T", oy <= 0), ("R", ox + w >= (CELL[0] + 2 * BLEED[0]) * scale), ("B", oy + h >= (CELL[1] + 2 * BLEED[1]) * scale)):
                    if hit: clip.setdefault(f"{scale}x:{name.split('/', 1)[1].rsplit('_', 1)[0]}:{e}", set()).add(f"{okey}/{name.split('/')[0]}")
    print("CLIPPED", {k: len(v) for k, v in clip.items()}, flush=True)
    print("EXTENTS (1x px; cell is 0..%d x 0..%d)" % (CELL[0], CELL[1]), {k: [int(v) for v in e] for k, e in EXT.items() if k.startswith("1x") and k.endswith("_0")}, flush=True)

R.show(CHAIR, False)

# ------------------------------------------------------------------------------------------------
# The full build (build_characters_life.py imports everything above and renders its own anims)

def main():
    meta = {
        "version": 1, "generator": "build_characters.py (Blender %s)" % bpy.app.version_string,
        "cell": {"1x": list(CELL), "2x": [CELL[0] * 2, CELL[1] * 2]},
        "pxPerUnit1x": R.PX, "cameraElevationDeg": 90 - R.CAM_TILT,
        "hairs": HAIRS, "outfits": {}, "sections": {}, "head": {"1x": {}, "2x": {}},
        "frameNames": [f"{a[0]}_{i}" for a in ANIMS for i in range(a[1])],
        "anims": {a[0]: {"frames": a[1], "facing": a[3], "fps": FPS[next(k for k in FPS if a[0].startswith(k))]} for a in ANIMS},
    }
    meta["anchor"] = {"1x": R.project(Vector((0, 0, 0)), TARGET, CELL)}
    meta["anchor"]["2x"] = [v * 2 for v in meta["anchor"]["1x"]]

    packers = {s: {ok: R.Packer(width=768 * s) for ok in OUTFITS} for s in (1, 2)}
    chairs = {s: R.Packer(width=256 * s) for s in (1, 2)}
    for scale in (1, 2):
        set_scale(scale)
        for anim in ANIMS: render_anim(anim, scale, packers[scale], meta["head"][f"{scale}x"])
        # chair layers, aligned to the same cell/anchor as the seated worker
        others = [ob for c in CHARS for ob in c[4]]
        R.show(others, False); R.show(CHAIR, True)
        ref_objs = ref[4]
        # chair_front: worker faces the camera, chair is behind them -> draw the chair BEFORE the worker
        chair_root.rotation_euler = (0, 0, 0)
        c = R.render_cells(f"chair_front_{scale}x", TARGET + ref_base, RCELL, scale, ring=False)
        chairs[scale].add("chair_front", R.to_rgba(crop(c[0][0], scale, "chair")))
        # chair_back: worker faces away; the chair is drawn AFTER the worker, so the seated worker
        # (sit_idle_back pose) is a holdout: only the chair parts in front of the body remain
        chair_root.rotation_euler = (0, 0, math.pi)
        reset(ref[2]); ref[2]["root"].rotation_euler = (0, 0, math.pi); p_sit_idle(ref[2], 0)
        R.show(ref_objs, True); R.holdout(ref_objs, True)
        for g in ("box", "folder", "panic"): R.show(ref[3][g], False)
        c = R.render_cells(f"chair_back_{scale}x", TARGET + ref_base, RCELL, scale, ring=False)
        chairs[scale].add("chair_back", R.to_rgba(crop(c[0][0], scale, "chair")))
        R.holdout(ref_objs, False)
        # whole chair seen from behind (empty seat)
        R.show(ref_objs, False)
        c = R.render_cells(f"chair_back_empty_{scale}x", TARGET + ref_base, RCELL, scale, ring=False)
        chairs[scale].add("chair_back_empty", R.to_rgba(crop(c[0][0], scale, "chair")))
        R.show(others, True); R.show(CHAIR, False)

    report_clipped(packers)
    # write sheets
    total = 0
    for okey, o in OUTFITS.items():
        meta["outfits"][okey] = {"label": o["label"], "sheets": {}}
        for scale in (1, 2):
            name = f"characters/{okey}_{scale}x.png"
            frames = packers[scale][okey].save(os.path.join(R.OUT, name))
            meta["outfits"][okey]["sheets"][f"{scale}x"] = name
            for hair in HAIRS:
                sec = meta["sections"].setdefault(f"{okey}/{hair}", {"outfit": okey, "hair": hair, "sheet": {}, "frames": {}})
                sec["sheet"][f"{scale}x"] = name
                sec["frames"][f"{scale}x"] = {k.split("/", 1)[1]: v for k, v in frames.items() if k.startswith(hair + "/")}
            total += os.path.getsize(os.path.join(R.OUT, name))
    meta["chairs"] = {"note": "Same cell and anchor as the worker: draw at the worker's cell origin. sit_*_front: chair_front BEFORE the worker. sit_*_back: worker, then chair_back (worker already masked out of it). Empty seat seen from behind: chair_back_empty.", "sheet": {}, "frames": {}}
    for scale in (1, 2):
        name = f"characters/chairs_{scale}x.png"
        meta["chairs"]["sheet"][f"{scale}x"] = name
        meta["chairs"]["frames"][f"{scale}x"] = chairs[scale].save(os.path.join(R.OUT, name))
        total += os.path.getsize(os.path.join(R.OUT, name))

    # palette + runtime swaps
    blush_for = lambda s: R.to255(R.l2s([a * 0.65 + b * 0.35 for a, b in zip(R.s2l(R.h2srgb(s)), R.s2l(R.h2srgb("#d9776a")))]))
    keys = {"skin": [R.PALETTE[f"skin.{i}"] for i in range(3)], "hair": [R.PALETTE[f"hair.{i}"] for i in range(3)], "blush": R.PALETTE["blush"]}
    reserved = {tuple(c) for c in keys["skin"] + keys["hair"] + [keys["blush"]]}
    clash = [k for k, v in R.PALETTE.items() if tuple(v) in reserved and not (k.startswith("skin.") or k.startswith("hair.") or k == "blush")]
    assert not clash, f"palette entries clash with reserved swap keys: {clash}"
    meta["swap"] = {
        "how": "Every pixel is an exact palette colour. To recolour, replace each exact RGB in keys.* with the same index in the chosen option (getImageData once per variant, cache the canvas). Tones are [shadow, base, highlight] = sRGB(linear(colour) x [0.50, 1.0, 1.32]), clamped.",
        "keys": keys,
        "skin": {c: {"tones": R.toon_tones(c), "blush": blush_for(c)} for c in APP_SKIN},
        "hair": {c: {"tones": R.toon_tones(c)} for c in APP_HAIR},
    }
    meta["palette"] = R.PALETTE
    meta["totalPngBytes"] = total
    with open(os.path.join(R.OUT, "characters.json"), "w") as fh: json.dump(meta, fh, separators=(",", ":"))
    R.save_blend(os.path.join(R.LAB, "characters_scene.blend"))
    print(f"DONE {time.time() - t0:.1f}s, PNG total {total / 1024:.0f} KB", flush=True)

if __name__ == "__main__": main()
