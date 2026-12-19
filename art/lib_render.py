# Shared Blender render setup for the agent-office sprite pipeline (Blender 5.x, run headless).
#
#   import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # this art/ folder
#   import lib_render as R
#   R.init_scene()                       # fresh scene: EEVEE, ortho camera at 40 deg elevation, sun, ink
#   m = R.toon("desk_top", "#6a5442")    # 3-band toon material (adds 3 palette entries name.0/.1/.2)
#   R.box("desk", (1.1, .56, .05), (0, .15, .395), m)
#   R.set_hull(scale)                    # outline thickness for this output scale (1 or 2)
#   cells = R.render_cells("desk", target=(0, 0, .48), cell=(112, 96), scale=1)   # -> [[idx]]
#   pk = R.Packer(); pk.add("desk", R.to_rgba(cells[0][0])); frames = pk.save(os.path.join(R.OUT, "x_1x.png"))
#
# World: X right, Y away from camera (north), Z up. Characters face -Y (toward the camera) at rest.
# Look: flat emission toon (shadow/base/highlight = 0.50/1.0/1.32 x base in linear light), no shadows,
# 1 output-px inverted-hull ink outline, render at SS x then palette-snap + block-mode downsample
# (ink wins a block when >= INK_MIN of its SS*SS samples are ink), then a 1px ink silhouette ring.
# Every output pixel is an exact PALETTE entry, so colours can be swapped at runtime by exact RGB.
import bpy, bmesh, math, os, zlib, struct
import numpy as np
from mathutils import Vector, Euler

LAB = os.path.dirname(os.path.abspath(__file__))             # <repo>/art: scripts, .blend files, tmp/
REPO = os.path.dirname(LAB)
OUT = os.environ.get("ART_OUT") or os.path.join(REPO, "public", "art")   # served by server.js as /art/...
TMP = os.path.join(LAB, "tmp")                                 # per-frame renders and quick/partial builds (gitignored)

SS = 4                 # supersample factor
PX = 56.0              # output pixels per world unit at 1x
CAM_TILT = 50.0        # degrees from straight down = 40 deg elevation
INK = "#0a0e15"
INK_MIN = 5
TONES = (0.50, 1.0, 1.32)
LIGHT_DIR = (-0.5, -0.6, 0.8)   # toward the light: upper-left-front

PALETTE = {}           # name -> [r, g, b] (0..255), filled as materials are made
MATS = {}
HULLED = []
REST = {}              # pivot name -> rest world location
scene = cam = cam_d = COL = INKM = None
_tilt = math.radians(CAM_TILT)
FWD = Vector((0, math.sin(_tilt), -math.cos(_tilt)))
UP = Vector((0, math.cos(_tilt), math.sin(_tilt)))
RIGHT = Vector((1, 0, 0))

# ------------------------------------------------------------------------------------------------
# Colour

def h2srgb(h):
    h = h.lstrip("#"); return [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
def s2l(c): return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
def l2s(c): return [x * 12.92 if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055 for x in c]
def to255(srgb): return [int(round(max(0, min(1, v)) * 255)) for v in srgb]

def toon_tones(hexc, tones=TONES):
    """The 3 RGB (0..255) tones a toon material of this colour renders: [shadow, base, highlight]."""
    base = s2l(h2srgb(hexc))
    return [to255(l2s([min(1, c * k) for c in base])) for k in tones]

def addpal(name, rgb255):
    PALETTE[name] = list(rgb255)

# ------------------------------------------------------------------------------------------------
# Scene

def init_scene():
    """Reset Blender to an empty scene with the shared render settings, camera, sun and ink."""
    global scene, cam, cam_d, COL, INKM
    PALETTE.clear(); MATS.clear(); HULLED.clear(); REST.clear()
    os.makedirs(OUT, exist_ok=True); os.makedirs(TMP, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.film_transparent = True
    scene.render.filter_size = 0.0
    try: scene.eevee.taa_render_samples = 1
    except Exception: pass
    vs = scene.view_settings
    vs.view_transform = "Standard"; vs.look = "None"; vs.exposure = 0; vs.gamma = 1
    st = scene.render.image_settings
    st.file_format = "PNG"; st.color_mode = "RGBA"; st.color_depth = "8"
    scene.render.resolution_percentage = 100
    world = bpy.data.worlds.new("W"); scene.world = world; world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg: bg.inputs[1].default_value = 0.0
    COL = scene.collection
    sun_d = bpy.data.lights.new("Sun", "SUN"); sun_d.energy = math.pi; sun_d.use_shadow = False
    try: sun_d.angle = 0
    except Exception: pass
    sun = bpy.data.objects.new("Sun", sun_d); COL.objects.link(sun)
    sun.rotation_euler = Vector(LIGHT_DIR).normalized().to_track_quat("Z", "Y").to_euler()
    cam_d = bpy.data.cameras.new("Cam"); cam_d.type = "ORTHO"
    cam = bpy.data.objects.new("Cam", cam_d); COL.objects.link(cam); scene.camera = cam
    cam_d.clip_start, cam_d.clip_end = 0.1, 60
    INKM = flat("ink", INK, cull=True)
    return scene

# ------------------------------------------------------------------------------------------------
# Materials

def toon(name, hexc, tones=TONES):
    """3-band toon: Diffuse -> Shader to RGB -> constant ramp -> x colour -> Emission.
    Adds palette entries name.0 (shadow), name.1 (base), name.2 (highlight). Cached by name."""
    if name in MATS: return MATS[name]
    base = s2l(h2srgb(hexc))
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    dif = nt.nodes.new("ShaderNodeBsdfDiffuse"); dif.inputs[0].default_value = (1, 1, 1, 1)
    s2r = nt.nodes.new("ShaderNodeShaderToRGB")
    ramp = nt.nodes.new("ShaderNodeValToRGB"); cr = ramp.color_ramp; cr.interpolation = "CONSTANT"
    cr.elements[0].position = 0.0; cr.elements[0].color = (tones[0],) * 3 + (1,)
    cr.elements[1].position = 0.35; cr.elements[1].color = (tones[1],) * 3 + (1,)
    e = cr.elements.new(0.80); e.color = (tones[2],) * 3 + (1,)
    mul = nt.nodes.new("ShaderNodeVectorMath"); mul.operation = "MULTIPLY"; mul.inputs[1].default_value = base
    em = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(dif.outputs[0], s2r.inputs[0]); nt.links.new(s2r.outputs[0], ramp.inputs[0])
    nt.links.new(ramp.outputs[0], mul.inputs[0]); nt.links.new(mul.outputs[0], em.inputs[0])
    nt.links.new(em.outputs[0], out.inputs[0])
    for i, c in enumerate(toon_tones(hexc, tones)): addpal(f"{name}.{i}", c)
    MATS[name] = m; return m

def flat(name, hexc, strength=1.0, cull=False):
    """Unlit flat colour (screens, eyes, stripes). Adds palette entry `name`. Cached by name."""
    if name in MATS: return MATS[name]
    base = s2l(h2srgb(hexc))
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial"); em = nt.nodes.new("ShaderNodeEmission")
    em.inputs[0].default_value = base + [1]; em.inputs[1].default_value = strength
    nt.links.new(em.outputs[0], out.inputs[0])
    m.use_backface_culling = cull
    addpal(name, to255(l2s([min(1, c * strength) for c in base])))
    MATS[name] = m; return m

# ------------------------------------------------------------------------------------------------
# Geometry (bmesh only). loc is a WORLD location at rest; parent is a pivot empty or None.
# hull=True adds the outline shell (Solidify, flipped normals, ink slot, backface culled).

def _finish(name, bm, mat, loc, parent, bevel=0.0, seg=2, hull=True, smooth=False):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    if smooth:
        for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(name, me); COL.objects.link(o)
    me.materials.append(mat); me.materials.append(INKM)
    if bevel > 0:
        b = o.modifiers.new("bevel", "BEVEL"); b.width = bevel; b.segments = seg; b.limit_method = "NONE"
    if hull:
        s = o.modifiers.new("hull", "SOLIDIFY"); s.thickness = 1.0 / PX; s.offset = 1.0
        s.use_flip_normals = True; s.material_offset = 1; s.use_rim = False
        HULLED.append(s)
    set_parent(o, parent, loc)
    return o

def set_parent(o, parent, wloc):
    """Parent o to a pivot (or None) keeping o at world location wloc in the rest pose."""
    o.parent = parent
    o.location = Vector(wloc) - (REST[parent.name] if parent is not None and parent.name in REST else (parent.location if parent is not None else Vector()))

def box(name, size, loc, mat, parent=None, bevel=0.015, seg=2, hull=True, rot=None):
    """Bevelled box of size (x, y, z). rot: optional Euler (radians) applied to the mesh."""
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts: v.co = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
    if rot: bmesh.ops.rotate(bm, verts=bm.verts, matrix=Euler(rot).to_matrix())
    return _finish(name, bm, mat, loc, parent, bevel=min(bevel, min(size) * 0.45), seg=seg, hull=hull)

def ball(name, r, loc, mat, parent=None, scale=(1, 1, 1), seg=10, rings=7, half=False, hull=True):
    """UV sphere / ellipsoid (smooth). half=True keeps only the top half (domes)."""
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=r)
    if half: bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -1e-4], context="VERTS")
    for v in bm.verts: v.co = Vector((v.co.x * scale[0], v.co.y * scale[1], v.co.z * scale[2]))
    return _finish(name, bm, mat, loc, parent, smooth=True, hull=hull)

def cyl(name, r, depth, loc, mat, parent=None, axis="Z", seg=10, r2=None, hull=True):
    """Cylinder (or cone with r2) along axis X, Y or Z."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=depth)
    if axis == "X": bmesh.ops.rotate(bm, verts=bm.verts, matrix=Euler((0, math.pi / 2, 0)).to_matrix())
    if axis == "Y": bmesh.ops.rotate(bm, verts=bm.verts, matrix=Euler((math.pi / 2, 0, 0)).to_matrix())
    return _finish(name, bm, mat, loc, parent, smooth=True, hull=hull)

def arc(name, R, t, loc, mat, parent=None, n=12, a0=0.0, a1=math.pi, plane="XZ", hull=True):
    """Square-section tube along an arc of radius R from angle a0 to a1 (XZ plane: headphone band;
    YZ plane: a cap visor / mic boom)."""
    bm = bmesh.new(); rings = []
    for i in range(n + 1):
        a = a0 + (a1 - a0) * i / n; c, s = math.cos(a), math.sin(a)
        ring = []
        for (dr, dy) in ((-t / 2, -t / 2), (t / 2, -t / 2), (t / 2, t / 2), (-t / 2, t / 2)):
            rr = R + dr
            ring.append(bm.verts.new((rr * c, dy, rr * s) if plane == "XZ" else (dy, rr * c, rr * s)))
        rings.append(ring)
    for i in range(n):
        for j in range(4):
            bm.faces.new((rings[i][j], rings[i][(j + 1) % 4], rings[i + 1][(j + 1) % 4], rings[i + 1][j]))
    bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _finish(name, bm, mat, loc, parent, smooth=True, hull=hull)

def pivot(name, wloc, parent=None):
    """Empty used as a rig joint at world rest location wloc (rotate it to pose children)."""
    e = bpy.data.objects.new(name, None); COL.objects.link(e)
    e.empty_display_size = 0.05; e.parent = parent
    e.location = Vector(wloc) - (REST[parent.name] if parent is not None else Vector())
    REST[name] = Vector(wloc); return e

def reset_pivot(e):
    """Back to rest: zero rotation, rest location relative to its parent."""
    e.rotation_euler = (0, 0, 0)
    e.location = REST[e.name] - (REST[e.parent.name] if e.parent is not None and e.parent.name in REST else Vector())

def show(objs, on=True):
    for ob in objs: ob.hide_render = not on

def holdout(objs, on=True):
    """Holdout objects mask whatever is behind them (transparent) without drawing themselves."""
    for ob in objs: ob.is_holdout = on

def set_hull(scale):
    """Outline thickness = 1 output pixel at this output scale (1 = 1x, 2 = 2x)."""
    for s in HULLED: s.thickness = (1.0 / PX) / scale * 1.05

# ------------------------------------------------------------------------------------------------
# Camera, projection, grids. A "cell" is the output frame size at 1x, e.g. (48, 60).
# target is the world point that lands at the centre of cell (0, 0).

def cell_offset(col, row, cell):
    """World offset that moves an object exactly one grid cell (col right, row down) in the image."""
    return RIGHT * (col * cell[0] / PX) - UP * (row * cell[1] / PX)

def aim(target, cell, scale, cols=1, rows=1):
    W, H = cols * cell[0], rows * cell[1]
    scene.render.resolution_x, scene.render.resolution_y = W * scale * SS, H * scale * SS
    cam_d.ortho_scale = max(W, H) / PX
    cam.rotation_euler = (_tilt, 0, 0)
    centre = Vector(target) + cell_offset((cols - 1) / 2, (rows - 1) / 2, cell)
    cam.location = centre - FWD * 20

def project(p, target, cell):
    """1x pixel position of world point p inside cell (0, 0) aimed at target."""
    d = Vector(p) - Vector(target)
    return [round(cell[0] / 2 + d.dot(RIGHT) * PX, 2), round(cell[1] / 2 - d.dot(UP) * PX, 2)]

# ------------------------------------------------------------------------------------------------
# Render + post-process

def palette_arrays():
    names = list(PALETTE.keys())
    return names, np.array([PALETTE[k] for k in names], np.float32), names.index("ink")

def _load_png(path):
    img = bpy.data.images.load(path)
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32); img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return np.flipud(a.reshape(h, w, 4))

def process(rgba, pal_arr, ink_idx):
    """Full-res RGBA float -> palette index image at 1/SS size (-1 = transparent)."""
    h, w, _ = rgba.shape
    rgb = np.round(rgba[..., :3] * 255).astype(np.int32)
    key = (rgb[..., 0] << 16) | (rgb[..., 1] << 8) | rgb[..., 2]
    uk, inv = np.unique(key.ravel(), return_inverse=True)
    ucol = np.stack([(uk >> 16) & 255, (uk >> 8) & 255, uk & 255], -1).astype(np.float32)
    near = ((ucol[:, None, :] - pal_arr[None, :, :]) ** 2).sum(-1).argmin(-1).astype(np.int32)
    idx = near[inv].reshape(h, w)
    idx[rgba[..., 3] <= 0.5] = -1
    oh, ow = h // SS, w // SS
    b = idx.reshape(oh, SS, ow, SS).transpose(0, 2, 1, 3).reshape(oh, ow, SS * SS)
    s = np.sort(b, axis=-1)
    out = np.empty((oh, ow), np.int32)
    for y0 in range(0, oh, 64):                         # chunked block-mode
        sc = s[y0:y0 + 64]
        cnt = (sc[..., :, None] == sc[..., None, :]).sum(-1)
        pick = np.take_along_axis(sc, cnt.argmax(-1)[..., None], -1)[..., 0]
        inkc = (b[y0:y0 + 64] == ink_idx).sum(-1)
        pick[inkc >= INK_MIN] = ink_idx
        out[y0:y0 + 64] = pick
    return out

def outline_ring(idx, ink_idx):
    """1px ink on every transparent pixel 4-touching an opaque one."""
    solid = idx >= 0
    nb = np.zeros_like(solid)
    nb[1:] |= solid[:-1]; nb[:-1] |= solid[1:]; nb[:, 1:] |= solid[:, :-1]; nb[:, :-1] |= solid[:, 1:]
    out = idx.copy(); out[(~solid) & nb] = ink_idx
    return out

def render_cells(key, target, cell, scale, cols=1, rows=1, ring=True):
    """Render a cols x rows grid of cells in one pass (place things with cell_offset).
    Returns cells[row][col] = palette index image (cell*scale size; -1 transparent)."""
    aim(target, cell, scale, cols, rows)
    p = os.path.join(TMP, key + ".png")
    scene.render.filepath = p
    bpy.ops.render.render(write_still=True)
    names, pal, ink = palette_arrays()
    full = process(_load_png(p), pal, ink)
    cw, ch = cell[0] * scale, cell[1] * scale
    return [[outline_ring(full[r * ch:(r + 1) * ch, c * cw:(c + 1) * cw], ink) if ring else full[r * ch:(r + 1) * ch, c * cw:(c + 1) * cw]
             for c in range(cols)] for r in range(rows)]

def render(key, target, cell, scale):
    """Single cell render -> palette index image."""
    return render_cells(key, target, cell, scale)[0][0]

def to_rgba(idx):
    names, pal, ink = palette_arrays()
    h, w = idx.shape
    img = np.zeros((h, w, 4), np.uint8)
    m = idx >= 0
    img[m, :3] = pal[idx[m]].astype(np.uint8); img[m, 3] = 255
    return img

def write_png(path, img):
    """uint8 RGBA (h, w, 4) -> PNG (no dependencies)."""
    h, w, _ = img.shape
    raw = b"".join(b"\x00" + img[y].tobytes() for y in range(h))
    def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
                + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))

def write_png8(path, img):
    """uint8 RGBA (h, w, 4) with at most 256 colours -> indexed PNG, about half the bytes of write_png."""
    h, w, _ = img.shape
    cols, inv = np.unique(img.reshape(-1, 4), axis=0, return_inverse=True)
    assert len(cols) <= 256, f"{path}: {len(cols)} colours"
    rows = inv.reshape(h, w).astype(np.uint8)
    raw = b"".join(b"\x00" + rows[y].tobytes() for y in range(h))
    def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 3, 0, 0, 0))
                + chunk(b"PLTE", cols[:, :3].tobytes()) + chunk(b"tRNS", cols[:, 3].tobytes())
                + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))

class Packer:
    """Packs frames into one sheet. trim=True crops each frame to its opaque bounds and records the
    offset: frame = {x, y, w, h, ox, oy} where (ox, oy) is where the trimmed rect sits inside the
    original cell (draw at cellX + ox, cellY + oy). Identical frames are stored once (dedupe)."""
    def __init__(self, width=1024, trim=True, pad=1):
        self.items, self.width, self.trim, self.pad = [], width, trim, pad
    def add(self, name, rgba):
        ox = oy = 0; img = rgba
        if self.trim:
            ys, xs = np.nonzero(rgba[..., 3])
            if len(xs): oy, ox = int(ys.min()), int(xs.min()); img = rgba[oy:ys.max() + 1, ox:xs.max() + 1]
            else: img = rgba[:1, :1]
        self.items.append((name, img, ox, oy))
    def save(self, path, write=write_png, keep_order=False):
        """Shelf-pack (tallest first, or in the order added: alike frames side by side compress better), write the PNG, return {name: {x, y, w, h, ox, oy}}."""
        uniq, ref = {}, {}
        for name, img, ox, oy in self.items:
            k = (img.shape, img.tobytes())
            if k in uniq: ref[name] = (uniq[k], ox, oy)
            else: uniq[k] = name; ref[name] = (name, ox, oy)
        imgs = {n: i for n, i, _, _ in self.items if ref[n][0] == n}
        order = list(imgs) if keep_order else sorted(imgs, key=lambda n: (-imgs[n].shape[0], -imgs[n].shape[1]))
        W = max(self.width, max(i.shape[1] for i in imgs.values()) + self.pad)
        pos, x, y, shelf = {}, 0, 0, 0
        for n in order:
            h, w = imgs[n].shape[:2]
            if x + w > W: x, y, shelf = 0, y + shelf + self.pad, 0
            pos[n] = (x, y); x += w + self.pad; shelf = max(shelf, h)
        H = y + shelf
        used_w = max(pos[n][0] + imgs[n].shape[1] for n in order)
        sheet = np.zeros((H, used_w, 4), np.uint8)
        for n in order:
            (px, py), img = pos[n], imgs[n]
            sheet[py:py + img.shape[0], px:px + img.shape[1]] = img
        write(path, sheet)
        frames = {}
        for name, img, ox, oy in self.items:
            src = ref[name][0]; px, py = pos[src]; h, w = imgs[src].shape[:2]
            frames[name] = {"x": px, "y": py, "w": w, "h": h, "ox": ox, "oy": oy}
        return frames

def save_blend(path):
    bpy.ops.wm.save_as_mainfile(filepath=path)
