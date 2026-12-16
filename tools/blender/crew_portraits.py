"""Render the crew's portrait busts: clay toy figures from the same world as Keani's talk bot.

blender -b -P tools/blender/crew_portraits.py -- <out dir> [--fast] [--only name]

Writes <out dir>/crew-<id>.png for each member: transparent background, lit cool
and neutral from above so they sit in Home's after-hours room. Looks come from LOOKS in
phone/versions/home/silhouette.js; personality from each agent's own file.
"""
import bpy, sys, math, random, os
from mathutils import Vector, Euler

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
out_dir = argv[0] if argv and not argv[0].startswith("--") else "."
fast = "--fast" in argv
only = argv[argv.index("--only") + 1] if "--only" in argv else None
R = math.radians
W, H = 512, 640
HC = Vector((0, 0, 1.72))          # head centre
HEAD_R = (0.5, 0.46, 0.47)


def srgb(hexstr):
    h = hexstr.lstrip("#")
    return tuple(((int(h[i:i + 2], 16) / 255 + 0.055) / 1.055) ** 2.4 if int(h[i:i + 2], 16) / 255 > 0.04045
                 else int(h[i:i + 2], 16) / 255 / 12.92 for i in (0, 2, 4))

def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))

def link(o):
    bpy.context.scene.collection.objects.link(o)


# ---------- materials ----------
def bsdf(name, color, rough):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; p = nt.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Roughness"].default_value = rough
    return m, nt, p

def obj_coords(nt):
    return nt.nodes.new("ShaderNodeTexCoord").outputs["Object"]

def add_bump(nt, p, height, strength, distance=0.02):
    b = nt.nodes.new("ShaderNodeBump")
    b.inputs["Strength"].default_value = strength; b.inputs["Distance"].default_value = distance
    nt.links.new(height, b.inputs["Height"]); nt.links.new(b.outputs["Normal"], p.inputs["Normal"])

def clay(name, color, rough=0.55, lump=0.35, sss=0.1):
    """Matte clay: soft lumps plus shallow thumb-press dents so it never reads as plastic."""
    m, nt, p = bsdf(name, color, rough)
    p.inputs["Subsurface Weight"].default_value = sss
    p.inputs["Subsurface Scale"].default_value = 0.03
    co = obj_coords(nt)
    n = nt.nodes.new("ShaderNodeTexNoise"); n.inputs["Scale"].default_value = 7; n.inputs["Detail"].default_value = 6
    v = nt.nodes.new("ShaderNodeTexVoronoi"); v.inputs["Scale"].default_value = 4.5
    nt.links.new(co, n.inputs["Vector"]); nt.links.new(co, v.inputs["Vector"])
    add = nt.nodes.new("ShaderNodeMath"); add.operation = "MULTIPLY_ADD"; add.inputs[1].default_value = 0.5
    nt.links.new(v.outputs["Distance"], add.inputs[0]); nt.links.new(n.outputs["Fac"], add.inputs[2])
    add_bump(nt, p, add.outputs["Value"], lump * 0.25, 0.03)
    return m

def hair_clay(name, color):
    """Sculpted hair: clay with combed grooves."""
    m, nt, p = bsdf(name, color, 0.5)
    p.inputs["Coat Weight"].default_value = 0.12
    co = obj_coords(nt)
    w = nt.nodes.new("ShaderNodeTexWave"); w.inputs["Scale"].default_value = 24
    w.inputs["Distortion"].default_value = 9; w.inputs["Detail"].default_value = 2; w.bands_direction = "Z"
    nt.links.new(co, w.inputs["Vector"])
    add_bump(nt, p, w.outputs["Fac"], 0.07, 0.01)
    return m

def fabric(name, color, kind="weave"):
    m, nt, p = bsdf(name, color, 0.88)
    p.inputs["Sheen Weight"].default_value = 0.5
    p.inputs["Sheen Roughness"].default_value = 0.4
    co = obj_coords(nt)
    w = nt.nodes.new("ShaderNodeTexWave"); nt.links.new(co, w.inputs["Vector"])
    if kind == "knit":
        w.bands_direction = "X"; w.inputs["Scale"].default_value = 34; w.inputs["Distortion"].default_value = 0.6
    else:
        w.bands_direction = "DIAGONAL"; w.inputs["Scale"].default_value = 70; w.inputs["Distortion"].default_value = 1.5
    n = nt.nodes.new("ShaderNodeTexNoise"); n.inputs["Scale"].default_value = 60; nt.links.new(co, n.inputs["Vector"])
    add = nt.nodes.new("ShaderNodeMath"); add.operation = "MULTIPLY_ADD"; add.inputs[1].default_value = 0.4
    nt.links.new(n.outputs["Fac"], add.inputs[0]); nt.links.new(w.outputs["Fac"], add.inputs[2])
    add_bump(nt, p, add.outputs["Value"], 0.45, 0.012)
    return m

def plastic(name, color, rough=0.32, coat=0.3):
    m, nt, p = bsdf(name, color, rough)
    p.inputs["Coat Weight"].default_value = coat
    p.inputs["Coat Roughness"].default_value = 0.15
    return m

def metal(name, color, rough=0.3, ridges=False):
    m, nt, p = bsdf(name, color, rough)
    p.inputs["Metallic"].default_value = 1.0
    if ridges:
        w = nt.nodes.new("ShaderNodeTexWave"); w.wave_type = "RINGS"; w.inputs["Scale"].default_value = 60
        nt.links.new(obj_coords(nt), w.inputs["Vector"])
        add_bump(nt, p, w.outputs["Fac"], 0.3, 0.005)
    return m

def glass(name, color=(0.95, 0.97, 1.0)):
    m, nt, p = bsdf(name, color, 0.03)
    p.inputs["Transmission Weight"].default_value = 1.0
    p.inputs["IOR"].default_value = 1.45
    return m

def glow(name, color, strength):
    m, nt, p = bsdf(name, color, 0.3)
    p.inputs["Emission Color"].default_value = (*color, 1)
    p.inputs["Emission Strength"].default_value = strength
    return m


# ---------- shape helpers ----------
def active(o):
    for x in bpy.data.objects: x.select_set(x is o)
    bpy.context.view_layer.objects.active = o

def finish(o, m, smooth=True):
    o.data.materials.append(m); active(o)
    if smooth: bpy.ops.object.shade_smooth()
    return o

def apply_all(o):
    active(o)
    for mod in list(o.modifiers): bpy.ops.object.modifier_apply(modifier=mod.name)

def rounded_box(loc, half, m, bevel, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    o = bpy.context.object; o.scale = half
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    mod = o.modifiers.new("round", "BEVEL"); mod.width = bevel; mod.segments = 6; mod.limit_method = "NONE"
    apply_all(o)
    o.rotation_euler = rot
    return finish(o, m)

def blob(loc, scale, m, rot=(0, 0, 0), seg=48):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=seg // 2, location=loc)
    o = bpy.context.object; o.scale = scale; o.rotation_euler = rot
    bpy.ops.object.transform_apply(scale=True, rotation=True)
    return finish(o, m)

def disc(loc, radius, depth, m, rot=(0, 0, 0), bevel=0.3, verts=48):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    o = bpy.context.object
    if bevel:
        mod = o.modifiers.new("round", "BEVEL"); mod.width = min(depth, radius) * bevel; mod.segments = 4
        apply_all(o)
    return finish(o, m)

def cone(loc, r1, r2, depth, m, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cone_add(vertices=48, radius1=r1, radius2=r2, depth=depth, location=loc, rotation=rot)
    return finish(bpy.context.object, m)

def ring(loc, major, minor, m, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=major, minor_radius=minor, major_segments=48, minor_segments=12,
                                     location=loc, rotation=rot)
    return finish(bpy.context.object, m)

def noodle(points, radius, m, radii=None, caps=True):
    cu = bpy.data.curves.new("noodle", "CURVE")
    cu.dimensions = "3D"; cu.bevel_depth = radius; cu.bevel_resolution = 5; cu.use_fill_caps = caps
    sp = cu.splines.new("BEZIER"); sp.bezier_points.add(len(points) - 1)
    for i, (bp, co) in enumerate(zip(sp.bezier_points, points)):
        bp.co = tuple(co); bp.handle_left_type = bp.handle_right_type = "AUTO"
        if radii: bp.radius = radii[i]
    o = bpy.data.objects.new("noodle", cu); link(o)
    o.data.materials.append(m); active(o)
    bpy.ops.object.convert(target="MESH")
    bpy.ops.object.shade_smooth()
    return bpy.context.object

def cut(o, loc, half, rot=(0, 0, 0), keep=False):
    bpy.ops.mesh.primitive_cube_add(location=loc, rotation=rot)
    c = bpy.context.object; c.scale = half
    mod = o.modifiers.new("cut", "BOOLEAN"); mod.operation = "INTERSECT" if keep else "DIFFERENCE"
    mod.object = c; mod.solver = "EXACT"
    apply_all(o); bpy.data.objects.remove(c)
    return o

def carve(o, cutter):
    mod = o.modifiers.new("carve", "BOOLEAN"); mod.operation = "DIFFERENCE"; mod.object = cutter; mod.solver = "EXACT"
    apply_all(o); bpy.data.objects.remove(cutter)
    return o

def join(objs, name):
    for x in bpy.data.objects: x.select_set(x in objs)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    o = bpy.context.object; o.name = name
    return o

def place(objs, loc, rot=(0, 0, 0), scale=1.0):
    """Join parts built around the origin, then pose them as one prop."""
    o = join(objs, "prop")
    # bake each part's own pose first, or the join keeps only the first part's rotation
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    o.scale = (scale,) * 3; o.rotation_euler = Euler(tuple(R(a) for a in rot)); o.location = loc
    return o

def text3d(body, size, depth, m, loc=(0, 0, 0), rot=(R(90), 0, 0)):
    bpy.ops.object.text_add(location=loc, rotation=rot)
    t = bpy.context.object
    try:
        t.data.font = bpy.data.fonts.load("/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf")
    except RuntimeError:
        pass
    t.data.body = body; t.data.align_x = "CENTER"; t.data.align_y = "CENTER"
    t.data.size = size; t.data.extrude = depth; t.data.bevel_depth = depth * 0.4; t.data.bevel_resolution = 3
    t.data.materials.append(m); active(t); bpy.ops.object.convert(target="MESH"); bpy.ops.object.shade_smooth()
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    return bpy.context.object


# ---------- face ----------
def ray_dir(az, el):
    return Vector((math.sin(R(az)) * math.cos(R(el)), -math.cos(R(az)) * math.cos(R(el)), math.sin(R(el))))

class Face:
    def __init__(self, head):
        self.head = head; self.inv = head.matrix_world.inverted()

    def at(self, az, el, lift=0.0):
        d = ray_dir(az, el)
        ok, loc, nor, _ = self.head.ray_cast(self.inv @ (HC + d * 3), d * -1)
        loc = self.head.matrix_world @ loc
        return loc + nor * lift, nor

def facing(nor, roll=0.0):
    e = nor.to_track_quat("-Y", "Z").to_euler()
    if roll: e.rotate(Euler((0, R(roll), 0)))
    return e

def scalp(az, el, r=1.0):
    d = ray_dir(az, el)
    return HC + Vector((d.x * HEAD_R[0], d.y * HEAD_R[1], d.z * HEAD_R[2])) * r


def build_face(f, s, M):
    e = s["eyes"]
    for side in (-1, 1):
        k = 0 if side < 0 else 1
        az = side * e.get("az", 21) + e.get("shift", 0)
        size = tuple(x * (1 + e.get("asym", 0.04) * side) for x in e.get("size", (0.085, 0.05, 0.1)))
        loc, nor = f.at(az, e.get("el", 3) + e.get("el_skew", 0) * side)
        rot = facing(nor)
        mat = rot.to_matrix()
        blob(loc - nor * 0.012, size, M["white"], rot, seg=32)
        gx, gz = e.get("gaze", (0, 0))
        front = loc + nor * (size[1] * 0.86)
        ploc = front + mat @ Vector((gx * size[0] * 0.42, 0, gz * size[2] * 0.36))
        blob(ploc, (size[0] * 0.66, 0.028, size[0] * 0.72), M["iris"], rot, seg=32)
        blob(ploc + nor * 0.012, (size[0] * 0.38, 0.022, size[0] * 0.42), M["pupil"], rot, seg=24)
        blob(ploc + nor * 0.03 + mat @ Vector((-0.02, 0, 0.026)), (0.013, 0.008, 0.015), M["shine"], rot, seg=16)
        lids = e.get("lids", (0.15, 0.15)); tilts = e.get("tilt", (0, 0))
        cover, tilt = lids[k], tilts[k]
        if cover > 0:
            ls = (size[0] * 1.14, size[1] * 1.2, size[2] * 1.12)
            lid = blob(loc - nor * 0.006, ls, M["lid"], rot, seg=32)
            zc = loc.z + ls[2] * (1 - 2 * cover)
            cut(lid, (loc.x, loc.y, zc - 0.5), (0.3, 0.3, 0.5), rot=(0, R(tilt * side), 0))
        low = e.get("lower", 0)
        if low > 0:
            ls = (size[0] * 1.12, size[1] * 1.15, size[2] * 1.1)
            lid = blob(loc - nor * 0.008, ls, M["lid"], rot, seg=32)
            cut(lid, (loc.x, loc.y, loc.z - ls[2] + 2 * ls[2] * low + 0.5), (0.3, 0.3, 0.5))
        if e.get("lashes"):
            o = loc + mat @ Vector((side * size[0] * 0.92, -size[1] * 0.3, size[2] * 0.35))
            for i, (dx, dz) in enumerate(((0.035, 0.03), (0.04, 0.0))):
                noodle([o + mat @ Vector((0, 0, -i * 0.025)), o + mat @ Vector((side * dx, -0.01, dz - i * 0.025))],
                       0.008, M["brow"], radii=[1, 0.3])
        # brow
        b = s["brow"]
        ein, eout = b["L"] if side < 0 else b["R"]
        pts = []
        for t in (0, 0.5, 1):
            baz = side * (b.get("in", 7) + (b.get("out", 33) - b.get("in", 7)) * t) + e.get("shift", 0)
            bel = ein + (eout - ein) * t + b.get("arch", 3) * math.sin(math.pi * t)
            pts.append(f.at(baz, bel, b.get("w", 0.022) * 0.5)[0])
        noodle(pts, b.get("w", 0.022), M["brow"], radii=[0.85, 1.0, 0.55])

    # nose
    n = s.get("nose", (1, 1))
    loc, nor = f.at(e.get("shift", 0) * 0.6, -12)
    blob(loc - nor * 0.01, (0.055 * n[0], 0.05 * n[1], 0.042 * n[1]), M["nose"], facing(nor), seg=32)

    # ears
    for side in (-1, 1):
        loc, nor = f.at(side * 86, -4)
        blob(loc - nor * 0.02, (0.06, 0.05, 0.11), M["skin"], facing(nor, roll=side * 8), seg=32)
        blob(loc + nor * 0.012, (0.03, 0.03, 0.065), M["nose"], facing(nor, roll=side * 8), seg=24)

    # cheeks
    if s.get("blush"):
        for side in (-1, 1):
            loc, nor = f.at(side * 31, -15)
            blob(loc - nor * 0.004, (0.07, 0.012, 0.045), M["blush"], facing(nor), seg=24)
    for az, el in s.get("freckles", []):
        loc, nor = f.at(az, el)
        blob(loc, (0.009, 0.004, 0.008), M["freckle"], facing(nor), seg=12)

    m = s["mouth"]
    if m.get("kind") == "grin":
        w, h = m.get("w", 0.12), m.get("h", 0.07)
        loc, nor = f.at(m.get("shift", 0), m.get("el", -27), 0.0)
        rot = facing(nor, roll=m.get("roll", 0))
        cav = blob(loc - nor * 0.012, (w, 0.03, h), M["mouth"], rot, seg=32)
        top = loc.z + h * 0.1
        cut(cav, (loc.x, loc.y, top + 0.5), (0.4, 0.4, 0.5), rot=(0, R(m.get("roll", 0)), 0))
        teeth = blob(loc - nor * 0.007, (w * 0.97, 0.03, h), M["teeth"], rot, seg=32)
        cut(teeth, (loc.x, loc.y, top + 0.5), (0.4, 0.4, 0.5), rot=(0, R(m.get("roll", 0)), 0))
        cut(teeth, (loc.x, loc.y, top - h * 0.36 - 0.5), (0.4, 0.4, 0.5))
        blob(loc - nor * 0.009 + Vector((0, 0, -h * 0.55)), (w * 0.55, 0.03, h * 0.38), M["tongue"], rot, seg=24)
        lip = [f.at(m.get("shift", 0) + t * m.get("waz", 15), m.get("el", -27) - 7.5 + 3 * abs(t) ** 2, 0.006)[0] for t in (-0.8, 0, 0.8)]
        noodle(lip, 0.009, M["nose"], radii=[0.4, 1, 0.4])
    else:
        waz, el, smile, asym = m.get("waz", 14), m.get("el", -28), m.get("smile", 3), m.get("asym", 0)
        pts = []
        for t in (-1, -0.5, 0, 0.5, 1):
            pts.append(f.at(m.get("shift", 0) + t * waz, el + smile * abs(t) ** 1.7 + asym * t, 0.004)[0])
        noodle(pts, m.get("thick", 0.011), M["mouth"], radii=[0.55, 0.9, 1, 0.9, 0.55])
        for side in (-1, 1):
            if m.get("dimples", 0) * side > 0 or m.get("dimples") == 2:
                p = f.at(m.get("shift", 0) + side * (waz + 3), el + smile + asym * side + 1.5, 0.002)[0]
                blob(p, (0.012, 0.006, 0.01), M["nose"], seg=12)
    for az, el, rot in s.get("lines", []):        # laugh lines / crow's feet
        loc, nor = f.at(az, el, 0.002)
        a = f.at(az + 4 * math.cos(R(rot)), el + 4 * math.sin(R(rot)), 0.002)[0]
        noodle([loc, a], 0.004, M["nose"], radii=[0.3, 1])


# ---------- hair ----------
def shell(M, hairline=24, sides=-6, back=-14, puff=1.05):
    o = blob(HC + Vector((0, 0.025, 0.02)), tuple(r * puff for r in HEAD_R), M["hair"])
    # forehead: the hairline slopes down from the middle toward the temples
    cut(o, (0, -0.95, HC.z + HEAD_R[2] * math.sin(R(hairline)) - 0.5), (1.0, 0.75, 0.5))
    cut(o, (0, -0.2, HC.z + HEAD_R[2] * math.sin(R(sides)) - 0.5), (1.0, 0.55, 0.5))
    cut(o, (0, 0.6, HC.z + HEAD_R[2] * math.sin(R(back)) - 0.5), (1.0, 0.45, 0.5))
    return o

def clump(M, az, el, daz, delv, length, r, lift=0.06, drop=0.0, out=0.0, mat="hair"):
    """One sculpted lock: rooted on the scalp, following the head round, tapering out."""
    pts = []
    for i, t in enumerate((0, 0.33, 0.66, 1.0)):
        p = scalp(az + daz * t, el + delv * t, 1.03 + lift * math.sin(math.pi * min(t * 1.3, 1)))
        p = p + Vector((0, 0, -drop * t * t)) + Vector((p.x - HC.x, p.y - HC.y, 0)).normalized() * out * t
        pts.append(p)
    return noodle(pts, r, M[mat], radii=[0.85, 1.0, 0.75, 0.12])

def spike(M, az, el, length, r, lean=(0, 0), mat="hair", up=0.6):
    base = scalp(az, el, 1.0)
    d = ray_dir(az, el)
    d = Vector((d.x + lean[0], d.y + lean[1], d.z + up)).normalized()
    return noodle([base, base + d * length * 0.5, base + d * length + Vector((lean[0], 0, 0)) * 0.05],
                  r, M[mat], radii=[1.0, 0.6, 0.05])

def hair_short(M, rng, part=None, top=1.0):
    shell(M, hairline=22, sides=-4, back=-16)
    for _ in range(46):
        az = rng.uniform(-150, 150); el = rng.uniform(5, 80) if abs(az) > 75 else rng.uniform(30, 80)
        if part is None:
            daz, de = rng.uniform(-14, 14) * (az / 150), -rng.uniform(10, 22)
            if abs(az) < 45: de = -rng.uniform(6, 14)
        else:
            daz, de = (-38 if az > part else 34), -rng.uniform(2, 8)
        clump(M, az, el, daz, de, 0.2, rng.uniform(0.05, 0.075) * top * (1.15 if part is not None else 1),
              lift=0.045 * top * (0.6 if part is not None else 1))
    # front: a little lift at the hairline so it reads as a cut, not a helmet
    for az in range(-40, 44, 9):
        clump(M, az + rng.uniform(-3, 3), 44, rng.uniform(-6, 6) + (-8 if part else 0), -18, 0.2, 0.06 * top, lift=0.07 * top)

def hair_long(M, rng, length=0.55, part=0, fringe=True, swoop=0):
    shell(M, hairline=26, sides=-10, back=-60, puff=1.05)
    for _ in range(38):
        az = rng.uniform(-170, 170); el = rng.uniform(20, 82)
        daz = (14 if az > part else -14) * rng.uniform(0.4, 1.0)
        clump(M, az, el, daz, -rng.uniform(25, 45), 0.25, rng.uniform(0.06, 0.08))
    # curtains down the sides and back, falling to the shoulders
    for az in list(range(-150, -55, 12)) + list(range(60, 155, 12)):
        a = az + rng.uniform(-3, 3)
        clump(M, a, rng.uniform(5, 25), rng.uniform(-6, 6), -rng.uniform(30, 45), length,
              rng.uniform(0.1, 0.12), lift=0.05, drop=length * rng.uniform(0.75, 1.0), out=0.06)
    if fringe:
        for i, az in enumerate(range(-48, 52, 8)):
            if swoop:
                clump(M, az * 0.6 - swoop * 18, 52, swoop * rng.uniform(30, 44), -rng.uniform(28, 40), 0.3, 0.06, lift=0.08)
            else:
                clump(M, az * 0.5 + part, 50, (1 if az > 0 else -1) * rng.uniform(20, 34), -rng.uniform(28, 40), 0.3, 0.06, lift=0.08)

def hair_bun(M, rng, bun_at=(0, 0.12, 0.52), bun_r=0.17, tie=None, grooves=True):
    shell(M, hairline=30, sides=-4, back=-30, puff=1.035)
    if grooves:
        for az in range(-150, 151, 12):
            a = az + rng.uniform(-3, 3)
            clump(M, a, 30 if abs(a) < 60 else 5, -a * 0.75, 62 - (30 if abs(a) < 60 else 5), 0.3, 0.032, lift=0.012)
    c = HC + Vector(bun_at)
    blob(c, (bun_r, bun_r * 0.95, bun_r * 0.85), M["hair"], seg=48)
    for i in range(7):
        a = i * 52 + rng.uniform(-10, 10)
        pts = [c + Vector((math.cos(R(a + k * 60)) * bun_r * 0.95, math.sin(R(a + k * 60)) * bun_r * 0.9, (k - 2) * 0.03))
               for k in range(5)]
        noodle(pts, 0.03, M["hair"], radii=[0.3, 1, 1, 1, 0.3])
    if tie:
        ring(c + Vector((0, 0, -bun_r * 0.7)), bun_r * 0.6, 0.025, M[tie])
    return c

def hair_spiky(M, rng, n=26, quiff=False, sides=-4):
    shell(M, hairline=26, sides=sides, back=-16, puff=1.04)
    for _ in range(n):
        az = rng.uniform(-140, 140); el = rng.uniform(12, 78)
        if quiff:
            spike(M, az * 0.6, el, rng.uniform(0.3, 0.42) * (1.2 if abs(az) < 50 else 0.75), rng.uniform(0.08, 0.1),
                  lean=(az / 400, 1.0 + rng.uniform(0, 0.4)), up=0.25)
        else:
            spike(M, az, el, rng.uniform(0.16, 0.3), rng.uniform(0.06, 0.085),
                  lean=(rng.uniform(-0.35, 0.35), rng.uniform(-0.2, 0.25)))
    for az in range(-42, 46, 12):
        if quiff:
            clump(M, az, 40, -az * 0.2, 24, 0.25, 0.07, lift=0.16)
        else:
            spike(M, az + rng.uniform(-4, 4), 34, rng.uniform(0.13, 0.2), 0.06, lean=(rng.uniform(-0.3, 0.3), -0.9))


# ---------- body ----------
TOP, DEPTH, ROUND = 1.1, 0.32, 0.3

def body_front(x, z, sw, lift=0.0):
    """y of the torso's front surface: a flat chest that rounds over into the shoulders."""
    y = -DEPTH
    dz = z - (TOP - ROUND); dx = abs(x) - (sw - ROUND)
    if dz > 0 or dx > 0:
        d = math.hypot(max(dz, 0), max(dx, 0))
        y = -DEPTH + ROUND - math.sqrt(max(ROUND ** 2 - min(d, ROUND) ** 2, 0))
    return y + 0.04 - lift

def build_torso(s, M):
    sw = 0.6 if s["build"] == "broad" else 0.5
    # trunk: a soft-cornered block, wider at the shoulders than the waist, like a vinyl toy
    t = rounded_box((0, 0.04, 0.45), (sw, DEPTH, TOP - 0.45), M["cloth"], ROUND)
    for v in t.data.vertices:
        k = v.co.z / (TOP - 0.45)
        v.co.x *= 0.9 + 0.1 * max(min(k, 1), -1)
    
    disc((0, 0.02, 1.2), 0.14, 0.32, M["skin"], bevel=0)
    return sw

def arm(M, sw, side, hand, elbow=None, sleeve="cloth", grip=True, cuff=None):
    """Chunky toy arm from the shoulder, through an elbow, to a mitten hand gripping at `hand`."""
    sh = Vector((side * (sw - 0.1), 0.08, 0.98))
    el = Vector(elbow) if elbow else Vector((side * (sw + 0.02), -0.06, 0.42))
    hd = Vector(hand)
    wrist = hd + (el - hd).normalized() * 0.1
    noodle([sh, sh + Vector((side * 0.06, -0.02, -0.22)), el, wrist], 0.105, M[sleeve], radii=[1.05, 1, 0.95, 0.8])
    ring(wrist, 0.082, 0.024, M[cuff or sleeve], facing((hd - el).normalized()))
    blob(hd, (0.085, 0.075, 0.08), M["skin"], seg=32)
    # fingers wrap toward the viewer, thumb over the top
    for i, dz in enumerate((-0.045, -0.015, 0.015, 0.045)):
        p = hd + Vector((-side * 0.03, -0.06, dz))
        noodle([p + Vector((side * 0.05, 0.02, 0)), p, p + Vector((-side * 0.03, 0.04 if grip else -0.02, -0.005))],
               0.026, M["skin"], radii=[1, 1, 0.8])
    noodle([hd + Vector((side * 0.02, -0.02, 0.06)), hd + Vector((-side * 0.03, -0.07, 0.08)), hd + Vector((-side * 0.07, -0.07, 0.06))],
           0.025, M["skin"], radii=[1, 0.95, 0.8])

def crew_neck(M, mat="cloth", z=1.13, r=0.17):
    ring((0, 0.0, z), r, 0.04, M[mat], (R(-6), 0, 0))

def shirt_collar(M, mat, z=1.12, spread=0.13):
    for side in (-1, 1):
        rounded_box((side * spread, -0.12, z - 0.03), (0.07, 0.012, 0.075), M[mat], 0.01,
                    rot=(R(-30), R(side * 28), R(side * -18)))

def zipper(M, sw, z0=0.5, z1=1.1):
    pts = [(0, body_front(0, z, sw, 0.0), z) for z in (z0, (z0 + z1) / 2, z1)]
    noodle(pts, 0.014, M["metal"])
    rounded_box((0.02, body_front(0, 0.95, sw, 0.03), 0.95), (0.018, 0.006, 0.04), M["metal"], 0.006)

def pocket(M, sw, x, z, mat="cloth", button="metal"):
    y = body_front(x, z, sw, 0.0)
    rounded_box((x, y, z), (0.1, 0.02, 0.11), M[mat], 0.02, rot=(R(-12), 0, R(-x * 40)))
    rounded_box((x, y - 0.012, z + 0.09), (0.105, 0.02, 0.035), M[mat], 0.015, rot=(R(-12), 0, R(-x * 40)))
    disc((x, y - 0.035, z + 0.085), 0.016, 0.01, M[button], rot=(R(80), 0, 0))


# ---------- props ----------
def wrench(M):
    parts = [rounded_box((0, 0, 0), (0.032, 0.014, 0.2), M["steel"], 0.012)]
    head = disc((0, 0, 0.25), 0.075, 0.032, M["steel"], rot=(R(90), 0, 0), bevel=0.2)
    cut(head, (0, 0, 0.32), (0.028, 0.1, 0.06))
    parts.append(head)
    end = disc((0, 0, -0.24), 0.06, 0.032, M["steel"], rot=(R(90), 0, 0), bevel=0.2)
    carve(end, blob((0, 0, -0.24), (0.03, 0.1, 0.03), M["steel"], seg=6))
    parts.append(end)
    parts.append(rounded_box((0, -0.008, 0.02), (0.022, 0.012, 0.12), M["grip"], 0.01))
    return parts

def pencil(M, length=0.3, paint="pencil"):
    parts = [disc((0, 0, 0), 0.02, length, M[paint], verts=6, bevel=0.1)]
    parts.append(cone((0, 0, length / 2 + 0.03), 0.02, 0.004, 0.06, M["wood"]))
    parts.append(cone((0, 0, length / 2 + 0.054), 0.0065, 0.001, 0.014, M["graphite"]))
    parts.append(disc((0, 0, -length / 2 - 0.01), 0.021, 0.024, M["steel"], bevel=0.2))
    parts.append(blob((0, 0, -length / 2 - 0.03), (0.02, 0.02, 0.018), M["eraser"], seg=16))
    return parts

def book(M, half, cover, loc=(0, 0, 0), rot=(0, 0, 0), tabs=()):
    """Hardback: cover boards with a cream page block inset on three sides."""
    hx, hy, hz = half
    parts = [rounded_box(loc, (hx, hy, hz), M[cover], 0.012)]
    pg = rounded_box((loc[0] + 0.012, loc[1], loc[2]), (hx - 0.004, hy * 0.78, hz - 0.012), M["paper"], 0.004)
    parts.append(pg)
    for i, (dx, col) in enumerate(tabs):
        parts.append(rounded_box((loc[0] + dx, loc[1], loc[2] + hz + 0.02), (0.022, 0.003, 0.03), M[col], 0.002))
    for p in parts: p.rotation_euler = rot
    return parts

def magnifier(M):
    parts = [ring((0, 0, 0), 0.13, 0.02, M["brass"], (R(90), 0, 0))]
    parts.append(blob((0, 0, 0), (0.122, 0.022, 0.122), M["glass"], seg=48))
    parts.append(disc((0, 0, -0.15), 0.026, 0.04, M["brass"]))
    parts.append(noodle([(0, 0, -0.17), (0, 0, -0.27), (0, 0, -0.38)], 0.028, M["grip"], radii=[1, 1.1, 0.9]))
    return parts

def red_pen(M):
    parts = [disc((0, 0, 0), 0.02, 0.26, M["red"], bevel=0.4)]
    parts.append(disc((0, 0, 0.08), 0.023, 0.1, M["red"], bevel=0.4))
    parts.append(rounded_box((0, -0.026, 0.08), (0.005, 0.004, 0.05), M["steel"], 0.002))
    parts.append(cone((0, 0, -0.15), 0.019, 0.004, 0.05, M["steel"]))
    return parts

def megaphone(M):
    parts = [cone((0, 0, 0), 0.06, 0.18, 0.4, M["cream"])]
    parts.append(ring((0, 0, 0.2), 0.18, 0.02, M["red"]))
    parts.append(ring((0, 0, -0.04), 0.115, 0.02, M["red"]))
    parts.append(disc((0, 0, -0.25), 0.05, 0.1, M["dark"]))
    parts.append(rounded_box((0, -0.0, -0.13), (0.03, 0.03, 0.04), M["dark"], 0.012))
    parts.append(rounded_box((0, 0.1, -0.12), (0.028, 0.06, 0.03), M["dark"], 0.012))
    return parts

def scroll(M):
    parts = [disc((0, 0, 0), 0.055, 0.44, M["paper"], rot=(0, R(90), 0), bevel=0.15)]
    for x in (-0.25, 0.25):
        parts.append(disc((x, 0, 0), 0.03, 0.06, M["wood"], rot=(0, R(90), 0)))
        parts.append(blob((x * 1.15, 0, 0), (0.035, 0.035, 0.035), M["wood"], seg=24))
    parts.append(ring((0.0, 0, 0), 0.058, 0.009, M["red"], (0, R(90), 0)))
    parts.append(noodle([(0, -0.05, -0.02), (0.01, -0.06, -0.08), (-0.01, -0.055, -0.13)], 0.008, M["red"], radii=[1, 1, 0.6]))
    sheet = rounded_box((0.0, -0.045, -0.12), (0.2, 0.004, 0.11), M["paper"], 0.003)
    parts.append(sheet)
    for i, (x, z) in enumerate(((-0.1, -0.08), (-0.02, -0.07), (0.07, -0.09))):
        parts.append(noodle([(x, -0.052, z), (x + 0.012, -0.052, z - 0.06), (x - 0.006, -0.052, z - 0.12)], 0.009, M["ink"],
                            radii=[0.5, 1.2, 0.4]))
    return parts

def coins(M):
    parts = []
    for i in range(5):
        parts.append(disc((0.004 * (i % 2), 0, i * 0.024), 0.068, 0.022, M["gold"], bevel=0.25, verts=64))
    top = disc((0.1, -0.02, 0.2), 0.07, 0.022, M["gold"], rot=(R(70), R(20), 0), bevel=0.25, verts=64)
    parts.append(top)
    s = text3d("$", 0.09, 0.008, M["gold"])
    s.rotation_euler = (R(-20), R(20), 0); s.location = (0.1 + 0.004, -0.02 - 0.014, 0.2 + 0.005)
    parts.append(s)
    return parts

def planner(M):
    parts = [rounded_box((0, 0, 0), (0.2, 0.035, 0.27), M["leather"], 0.02)]
    parts.append(rounded_box((0.012, 0, 0), (0.192, 0.026, 0.258), M["paper"], 0.004))
    parts.append(noodle([(0.13, -0.04, 0.275), (0.13, -0.045, 0), (0.13, -0.04, -0.275)], 0.009, M["dark"], caps=False))
    parts.append(noodle([(-0.05, 0, -0.27), (-0.04, -0.01, -0.34), (-0.06, -0.01, -0.38)], 0.012, M["red"], radii=[1, 1, 0.8]))
    return parts

def sketchbook(M):
    parts = [rounded_box((0, 0, 0), (0.24, 0.016, 0.3), M["kraft"], 0.01)]
    parts.append(rounded_box((0, -0.014, -0.012), (0.228, 0.01, 0.282), M["paper"], 0.003))
    for x in [i * 0.04 - 0.2 for i in range(11)]:
        parts.append(ring((x, -0.008, 0.29), 0.018, 0.005, M["steel"], (0, R(90), 0)))
    # the drawing on the page: a little lamp and a scribbled swatch
    ink = M["graphite"]
    parts.append(noodle([(-0.12, -0.026, 0.1), (-0.04, -0.026, 0.16), (0.06, -0.026, 0.1)], 0.005, ink))
    parts.append(noodle([(-0.09, -0.026, 0.1), (-0.05, -0.026, -0.12), (-0.02, -0.026, -0.14)], 0.005, ink))
    parts.append(noodle([(-0.1, -0.026, -0.15), (0.0, -0.026, -0.13), (0.06, -0.026, -0.155)], 0.005, ink))
    parts.append(blob((0.1, -0.026, -0.05), (0.06, 0.004, 0.045), M["swatch"], seg=24))
    return parts

def question(M):
    return [text3d("?", 0.5, 0.05, M["lamp"], loc=(0, 0, 0), rot=(R(90), 0, 0))]


# ---------- the crew ----------
SKIN = {
    "fair": "#e8b896", "light": "#d9a07a", "tan": "#c08458", "olive": "#b98a5e",
    "brown": "#8d5a37", "deep": "#5c3720", "umber": "#6e4228",
}

def materials(s):
    skin = srgb(SKIN[s["skin"]])
    hair = srgb(s["hair"])
    cloth = mix(srgb(s["cloth"]), srgb("#6b5a48"), 0.22)     # muted toward warm clay so it sits in the room
    return {
        "skin": clay("skin", skin, 0.5, sss=0.15),
        "lid": clay("lid", mix(skin, (0.0, 0.0, 0.0), 0.08), 0.5),
        "nose": clay("nose", mix(skin, srgb("#a0453a"), 0.22), 0.5),
        "blush": clay("blush", mix(skin, srgb("#d46a5e"), 0.35), 0.6, lump=0.1),
        "freckle": clay("freckle", mix(skin, srgb("#5a2f1c"), 0.6), 0.6),
        "white": plastic("white", srgb("#efe6da"), 0.28, 0.6),
        "iris": plastic("iris", srgb(s.get("iris", "#4a2e1c")), 0.25, 0.8),
        "pupil": plastic("pupil", (0.006, 0.005, 0.005), 0.15, 1.0),
        "shine": glow("shine", (1.0, 0.95, 0.88), 6),
        "brow": hair_clay("brow", mix(hair, (0, 0, 0), 0.25) if s.get("dark_brows", True) else hair),
        "hair": hair_clay("hair", hair),
        "mouth": clay("mouth", srgb("#3a1512"), 0.6, lump=0.05),
        "teeth": clay("teeth", srgb("#f0e8dc"), 0.4, lump=0.05),
        "tongue": clay("tongue", srgb("#c4544e"), 0.5),
        "cloth": fabric("cloth", cloth, s.get("weave", "weave")),
        "cloth2": fabric("cloth2", mix(srgb(s.get("cloth2", "#efe6da")), srgb("#6b5a48"), 0.15), s.get("weave2", "weave")),
        "metal": metal("metal", srgb("#b9b2a8"), 0.35),
        "steel": metal("steel", srgb("#c8c4be"), 0.28),
        "brass": metal("brass", srgb("#d9a04a"), 0.25),
        "gold": metal("gold", srgb("#f0b23a"), 0.22, ridges=True),
        "glass": glass("glass"),
        "grip": clay("grip", srgb("#5a3a22"), 0.6),
        "wood": clay("wood", srgb("#c99b65"), 0.6),
        "graphite": plastic("graphite", srgb("#2a2826"), 0.4, 0.2),
        "pencil": plastic("pencil", srgb("#e8b030"), 0.4, 0.2),
        "eraser": clay("eraser", srgb("#e07a7a"), 0.7),
        "paper": clay("paper", srgb("#efe4cf"), 0.8, lump=0.1),
        "kraft": fabric("kraft", srgb("#7a5a3c")),
        "red": plastic("red", srgb("#c8322a"), 0.35, 0.3),
        "cream": plastic("cream", srgb("#efe2cc"), 0.4, 0.2),
        "dark": clay("dark", srgb("#2a2622"), 0.6),
        "leather": clay("leather", srgb("#3a2a20"), 0.55, lump=0.5),
        "ink": clay("ink", srgb("#1c1a1a"), 0.7, lump=0.05),
        "lamp": clay("lamp", srgb("#ffb36a"), 0.45, lump=0.2, sss=0.25),
        "swatch": clay("swatch", srgb("#e87a4a"), 0.7),
        "b1": fabric("b1", srgb("#a8453a")), "b2": fabric("b2", srgb("#3f6a5a")), "b3": fabric("b3", srgb("#d9b25e")),
        "tabp": clay("tabp", srgb("#ff8fa3"), 0.7), "taby": clay("taby", srgb("#ffd34d"), 0.7),
        "navy": fabric("navy", srgb("#1e2740")),
    }


def build_hexx(s, M, rng):
    # steady, a step ahead of the job: level brows, set mouth, wrench on the shoulder
    hair_short(M, rng, top=0.85)
    p = place(pencil(M, 0.24, "pencil"), scalp(78, 6, 1.12), rot=(75, 0, 10))
    return {"head": [p]}

def after_hexx(s, M, rng, sw):
    crew_neck(M, "cloth2", z=1.095, r=0.165)
    shirt_collar(M, "cloth", z=1.13, spread=0.17)
    pocket(M, sw, 0.27, 0.82)
    patch = disc((-0.27, body_front(-0.27, 0.86, sw, 0.01), 0.86), 0.075, 0.016, M["dark"], rot=(R(78), 0, R(30)), verts=6, bevel=0.2)
    ring((-0.27, body_front(-0.27, 0.86, sw, 0.022), 0.86), 0.05, 0.006, M["brass"], (R(78), 0, 0))
    place(pencil(M, 0.2, "red"), (0.29, body_front(0.29, 0.9, sw, 0.02), 0.95), rot=(0, 8, 0))
    arm(M, sw, 1, (0.5, -0.45, 0.9), elbow=(0.74, -0.1, 0.45))
    place(wrench(M), (0.52, -0.5, 1.08), rot=(0, -15, 0), scale=1.15)

def build_sora(s, M, rng):
    # picky about feel: one brow up, eyes off to the side, a knowing half smile
    hair_long(M, rng, length=0.62, part=12, swoop=1)
    p = place(pencil(M, 0.22, "pencil"), scalp(-80, 4, 1.13), rot=(75, 0, -10))
    return {"head": [p]}

def after_sora(s, M, rng, sw):
    for i in range(5):
        ring((0, 0.0, 1.1 + i * 0.045), 0.17 - i * 0.004, 0.032, M["cloth"])
    arm(M, sw, -1, (-0.18, -0.5, 0.78), elbow=(-0.6, -0.1, 0.45))
    place(sketchbook(M), (0.06, -0.58, 0.82), rot=(-12, 0, -8))
    arm(M, sw, 1, (0.34, -0.56, 0.7), elbow=(0.66, -0.15, 0.42))

def build_maya(s, M, rng):
    # street-smart side-eye: receipts in hand, one brow saying "really?"
    c = hair_bun(M, rng, bun_at=(0.04, 0.14, 0.5), bun_r=0.18)
    p = place(pencil(M, 0.34, "pencil"), c + Vector((0, 0.02, 0.02)), rot=(0, 72, 20))
    hoops = []
    for side in (-1, 1):
        hoops.append(ring(scalp(side * 88, -24, 1.0) + Vector((0, -0.02, -0.05)), 0.055, 0.009, M["gold"], (0, R(90), 0)))
    return {"head": [p] + hoops}

def after_maya(s, M, rng, sw):
    # hoodie, hood down behind the neck
    blob((0, 0.18, 1.08), (0.32, 0.18, 0.14), M["cloth"], seg=48)
    ring((0, 0.0, 1.11), 0.2, 0.05, M["cloth"], (R(-10), 0, 0))
    for side in (-1, 1):
        x = side * 0.09
        noodle([(x, -0.27, 1.06), (x + side * 0.01, body_front(x, 0.85, sw, 0.03), 0.85), (x, body_front(x, 0.7, sw, 0.04), 0.7)], 0.012, M["cream"])
        blob((x, body_front(x, 0.68, sw, 0.04), 0.67), (0.016, 0.016, 0.03), M["metal"], seg=16)
    parts = book(M, (0.2, 0.05, 0.03), "b1", loc=(0, 0, 0), tabs=[(0.08, "tabp"), (-0.05, "taby")])
    parts += book(M, (0.18, 0.045, 0.028), "b2", loc=(0.01, 0, 0.062), tabs=[(0.0, "taby")])
    parts += book(M, (0.17, 0.04, 0.025), "b3", loc=(-0.015, 0, 0.118))
    place(parts, (0.02, -0.6, 0.74), rot=(-5, 0, -6), scale=1.35)
    arm(M, sw, -1, (-0.32, -0.58, 0.74), elbow=(-0.6, -0.12, 0.45))
    arm(M, sw, 1, (0.33, -0.6, 0.7), elbow=(0.62, -0.12, 0.42))

def build_carmina(s, M, rng):
    # "yo, watch this break": wild red spikes, big grin, freckles
    hair_spiky(M, rng, n=30)
    return {"head": []}

def after_carmina(s, M, rng, sw):
    ring((0, 0.0, 1.13), 0.18, 0.045, M["cloth"])
    zipper(M, sw, 0.45, 1.1)
    for side in (-1, 1):
        noodle([(side * 0.26, 0.0, 1.115), (side * (sw - 0.08), 0.0, 1.03), (side * (sw * 0.95 + 0.008), 0.0, 0.75)], 0.018, M["cloth2"])
    arm(M, sw, 1, (0.42, -0.64, 1.36), elbow=(0.72, -0.2, 0.55), cuff="cloth2")
    # the magnifier hangs in front of her left eye; the glass enlarges it
    place(magnifier(M), (0.19, -0.66, 1.74), rot=(0, -30, 0), scale=1.15)

def build_mello(s, M, rng):
    # calm, can't be pressured: half-lidded eyes over round glasses, flat mouth
    hair_long(M, rng, length=0.34, part=0, fringe=True)
    f = s["_face"]
    parts = []
    eyes = []
    for side in (-1, 1):
        loc, nor = f.at(side * 21, 3, 0.075)
        eyes.append(loc)
        parts.append(ring(loc, 0.098, 0.011, M["frame"], facing(nor).copy()))
        parts.append(blob(loc, (0.092, 0.006, 0.092), M["glass"], facing(nor), seg=32))
        ear, _ = f.at(side * 84, 2, 0.02)
        parts.append(noodle([loc + Vector((side * 0.098, 0, 0)), loc + Vector((side * 0.14, 0.08, 0)), ear], 0.009, M["frame"]))
    mid = (eyes[0] + eyes[1]) / 2
    parts.append(noodle([eyes[0] + Vector((0.098, 0, 0.01)), mid + Vector((0, -0.01, 0.025)), eyes[1] + Vector((-0.098, 0, 0.01))], 0.009, M["frame"]))
    return {"head": parts}

def after_mello(s, M, rng, sw):
    crew_neck(M, "cloth", z=1.12, r=0.18)
    shirt_collar(M, "cloth2", z=1.15, spread=0.1)
    arm(M, sw, 1, (0.36, -0.56, 0.92), elbow=(0.66, -0.15, 0.45))
    place(red_pen(M), (0.36, -0.6, 1.02), rot=(-10, -25, 0), scale=1.2)

def build_jig(s, M, rng):
    # skeptical, on your side: hood up, one brow way up, the other squinting
    # hood: a solid shell with the face scooped out of the front
    hood = blob(HC + Vector((0, 0.07, 0.04)), (0.62, 0.6, 0.62), M["cloth"], seg=64)
    carve(hood, blob(HC + Vector((0, -0.4, -0.07)), (0.39, 0.42, 0.47), M["cloth"], seg=48))
    cut(hood, (0, 0, HC.z - 0.5 - 0.5), (1, 1, 0.5))
    rim = ring(HC + Vector((0, -0.27, -0.06)), 0.4, 0.05, M["cloth"], (R(80), 0, 0))
    rim.scale = (0.98, 1.0, 1.18); active(rim); bpy.ops.object.transform_apply(scale=True)
    for az in range(-36, 40, 8):
        clump(M, az + rng.uniform(-3, 3), 36, rng.uniform(-10, 10), -14, 0.15, 0.05, lift=0.03)
    # short boxed beard
    f = s["_face"]
    for az in range(-62, 66, 8):
        for el in (-38, -30):
            p, nor = f.at(az, el + rng.uniform(-2, 2) - (6 if abs(az) < 20 else 0), 0.0)
            blob(p, (0.04, 0.03, 0.035), M["hair"], facing(nor), seg=16)
    return {"head": [hood, rim]}

def after_jig(s, M, rng, sw):
    for side in (-1, 1):
        x = side * 0.11
        noodle([(x, -0.3, 1.12), (x, body_front(x, 0.9, sw, 0.03), 0.9), (x + side * 0.01, body_front(x, 0.7, sw, 0.04), 0.68)], 0.013, M["cream"])
        blob((x + side * 0.01, body_front(x, 0.66, sw, 0.04), 0.65), (0.017, 0.017, 0.032), M["metal"], seg=16)
    q = place(question(M), (0.62, -0.25, 2.2), rot=(0, 14, -18))

def build_mars(s, M, rng):
    # polished, loud for real: swept quiff, wide sure smile
    hair_spiky(M, rng, n=22, quiff=True, sides=6)
    return {"head": [ring(scalp(-90, -26, 1.04) + Vector((0, -0.02, -0.05)), 0.03, 0.008, M["gold"], (0, R(90), 0))]}

def after_mars(s, M, rng, sw):
    crew_neck(M, "cloth2", z=1.095, r=0.17)
    for side in (-1, 1):
        rounded_box((side * 0.14, body_front(side * 0.14, 0.86, sw, 0.012), 0.86), (0.065, 0.016, 0.25), M["cloth"], 0.02,
                    rot=(R(-4), R(side * 18), 0))
    disc((-0.27, body_front(-0.27, 0.9, sw, 0.04), 0.9), 0.03, 0.012, M["gold"], rot=(R(80), 0, 0))
    arm(M, sw, 1, (0.34, -0.6, 1.28), elbow=(0.68, -0.12, 0.5))
    place(megaphone(M), (0.44, -0.62, 1.38), rot=(0, 75, -30), scale=1.0)

def build_neo(s, M, rng):
    # the patient sensei: white top-knot, beard, eyes half closed in a smile
    c = hair_bun(M, rng, bun_at=(0, 0.05, 0.53), bun_r=0.12, tie="navy", grooves=True)
    f = s["_face"]
    for az in range(-58, 62, 7):
        for el in (-34, -42):
            p, nor = f.at(az, el + rng.uniform(-2, 2), 0.0)
            blob(p, (0.045, 0.035, 0.05), M["hair"], facing(nor), seg=16)
    for i in range(9):
        x = (i - 4) * 0.035
        top, _ = f.at(x * 90, -44, 0.0)
        noodle([top, top + Vector((x * 0.1, -0.06, -0.16)), top + Vector((x * 0.2, -0.04, -0.3 + abs(x)))], 0.04, M["hair"], radii=[1, 0.8, 0.15])
    for side in (-1, 1):
        a, _ = f.at(side * 3, -21, 0.01); b, _ = f.at(side * 18, -26, 0.02)
        noodle([a, b, b + Vector((side * 0.05, -0.02, -0.08))], 0.028, M["hair"], radii=[1, 0.9, 0.2])
    return {"head": []}

def after_neo(s, M, rng, sw):
    ring((0, 0.0, 1.12), 0.17, 0.03, M["cloth2"])
    for side in (-1, 1):
        rounded_box((side * 0.12, body_front(side * 0.12, 0.85, sw, 0.0), 0.85), (0.09, 0.02, 0.34), M["navy"], 0.02,
                    rot=(R(-10), R(side * -34), 0))
    arm(M, sw, -1, (-0.26, -0.58, 0.76), elbow=(-0.62, -0.15, 0.45))
    place(scroll(M), (0.0, -0.66, 0.8), rot=(0, -8, 4), scale=1.2)
    arm(M, sw, 1, (0.28, -0.6, 0.78), elbow=(0.62, -0.15, 0.45))

def build_big_bro(s, M, rng):
    # calm, a step ahead: cap, headset, a planner he already filled in
    shell(M, hairline=24, sides=-4, back=-12, puff=1.03)
    crown = blob(HC + Vector((0, 0.03, 0.08)), (0.54, 0.52, 0.47), M["cap"], seg=64)
    cut(crown, (0, 0, HC.z + 0.12 - 0.5), (1, 1, 0.5))
    brim = disc(HC + Vector((0, -0.48, 0.14)), 0.34, 0.035, M["cap"], rot=(R(-6), 0, 0), bevel=0.4)
    brim.scale = (1.0, 0.75, 1); active(brim); bpy.ops.object.transform_apply(scale=True)
    cut(brim, HC + Vector((0, 0.0, 0.14)), (0.5, 0.44, 0.2))
    parts = [crown, brim, blob(HC + Vector((0, 0.03, 0.56)), (0.045, 0.045, 0.025), M["cap"], seg=16)]
    for az in (60, 120, 180, 240, 300):
        pts = [HC + Vector((0, 0.03, 0.08)) + Vector((0.54 * math.cos(R(e)) * math.sin(R(az)), -0.52 * math.cos(R(e)) * math.cos(R(az)), 0.47 * math.sin(R(e)))) * 1.005
               for e in (12, 40, 70, 88)]
        if min(p.z for p in pts) > HC.z + 0.12:
            parts.append(noodle(pts, 0.005, M["dark"]))
    band = ring(HC + Vector((0, 0.04, 0.06)), 0.565, 0.025, M["dark"], (R(90), 0, 0))
    cut(band, (0, 0, HC.z - 0.5), (1, 1, 0.5))
    parts.append(band)
    for side in (-1, 1):
        parts.append(disc(HC + Vector((side * 0.53, 0.02, -0.03)), 0.12, 0.08, M["dark"], rot=(0, R(90), 0), bevel=0.4))
        parts.append(disc(HC + Vector((side * 0.58, 0.02, -0.03)), 0.08, 0.03, M["lamp"], rot=(0, R(90), 0), bevel=0.4))
    f = s["_face"]
    mouth, _ = f.at(-20, -30, 0.05)
    parts.append(noodle([HC + Vector((-0.55, -0.06, -0.1)), HC + Vector((-0.44, -0.4, -0.25)), mouth], 0.014, M["dark"]))
    parts.append(blob(mouth, (0.04, 0.04, 0.035), M["foam"], seg=24))
    return {"head": parts}

def after_big_bro(s, M, rng, sw):
    ring((0, 0.0, 1.13), 0.19, 0.05, M["cloth"])
    zipper(M, sw, 0.45, 1.08)
    arm(M, sw, -1, (-0.3, -0.6, 0.8), elbow=(-0.62, -0.15, 0.45))
    place(planner(M), (-0.12, -0.62, 0.84), rot=(-8, 0, 14))

def build_benjamin(s, M, rng):
    # a homie who's weirdly good with money: side part, smirk, coin stack ready
    hair_short(M, rng, part=-18)
    return {"head": []}

def after_benjamin(s, M, rng, sw):
    shirt_collar(M, "cloth", z=1.13, spread=0.13)
    crew_neck(M, "cloth", z=1.11, r=0.17)
    rounded_box((0, body_front(0, 1.0, sw, 0.0), 1.0), (0.04, 0.012, 0.1), M["cloth"], 0.01, rot=(R(-14), 0, 0))
    for z in (1.04, 0.96):
        disc((0, body_front(0, z, sw, 0.012), z), 0.014, 0.01, M["cream"], rot=(R(76), 0, 0))
    arm(M, sw, 1, (0.34, -0.58, 0.78), elbow=(0.66, -0.15, 0.45))
    place(coins(M), (0.3, -0.64, 0.84), rot=(0, 0, 0), scale=1.5)


CREW = {
    "hexx": dict(skin="brown", hair="#23232b", cloth="#ff7a2f", cloth2="#2a2622", build="broad", iris="#3b2414", weave="weave",
                 eyes=dict(size=(0.08, 0.05, 0.092), gaze=(0.15, -0.05), lids=(0.32, 0.3), tilt=(6, 8)),
                 brow=dict(L=(16, 18), R=(16, 17), arch=1, w=0.026), mouth=dict(smile=1.5, asym=1.5, waz=12),
                 nose=(1.2, 1.1), tilt=(0, -2, -6), cam=14),
    "sora": dict(skin="light", hair="#8a6fd1", cloth="#1fb5a8", build="narrow", iris="#2c3a2a", weave="knit",
                 eyes=dict(gaze=(-0.55, 0.1), lids=(0.22, 0.35), tilt=(0, 6), shift=-2),
                 brow=dict(L=(17, 24), R=(15, 14), arch=4), mouth=dict(smile=3, asym=3.5, waz=11, shift=4, dimples=1),
                 blush=True, tilt=(0, 5, 8), cam=-12),
    "maya": dict(skin="deep", hair="#3a241a", cloth="#6aa338", build="narrow", iris="#3a2010", weave="knit",
                 eyes=dict(gaze=(0.7, 0.0), lids=(0.3, 0.2), tilt=(4, -4), lashes=True),
                 brow=dict(L=(15, 16), R=(19, 25), arch=5), mouth=dict(smile=2, asym=-3, waz=12, shift=-3),
                 tilt=(-3, -4, -10), cam=10),
    "carmina": dict(skin="fair", hair="#c0392b", cloth="#2f6fde", cloth2="#efe6da", build="broad", iris="#3e5a2c",
                    eyes=dict(size=(0.09, 0.05, 0.1), gaze=(0.2, 0.15), lids=(0.05, 0.05), lower=0.18, lashes=True),
                    brow=dict(L=(22, 24), R=(25, 30), arch=6), mouth=dict(kind="grin", w=0.15, h=0.085, el=-27, waz=17, roll=-4),
                    blush=True, freckles=[(a, e) for a, e in ((-30, -10), (-24, -7), (-35, -14), (-27, -15), (27, -9), (33, -12), (22, -6), (30, -16), (-20, -12), (20, -13))],
                    tilt=(4, -6, 6), cam=-8),
    "mello": dict(skin="fair", hair="#e9c46a", cloth="#9b59b6", cloth2="#efe6da", build="narrow", iris="#3d5566", weave="knit",
                  eyes=dict(size=(0.075, 0.05, 0.085), gaze=(0.0, -0.05), lids=(0.48, 0.48), tilt=(-3, -3)),
                  brow=dict(L=(16, 15), R=(16, 15), arch=1, w=0.02), mouth=dict(smile=-0.8, asym=0.6, waz=10, thick=0.01),
                  dark_brows=True, nose=(0.9, 1.0), tilt=(0, 0, 0), cam=4),
    "jig": dict(skin="umber", hair="#1c1a1a", cloth="#4b5563", build="broad", iris="#2a1a10",
                eyes=dict(gaze=(-0.25, 0.05), lids=(0.12, 0.5), tilt=(0, 10), size=(0.082, 0.05, 0.095)),
                brow=dict(L=(23, 30), R=(11, 13), arch=6, w=0.025), mouth=dict(smile=1.5, asym=-3.5, waz=11, shift=-4),
                nose=(1.15, 1.05), tilt=(0, 6, -4), cam=-14),
    "mars": dict(skin="tan", hair="#e74c3c", cloth="#f39c12", cloth2="#2a2622", build="broad", iris="#3a2414",
                 eyes=dict(gaze=(0.0, 0.0), lids=(0.12, 0.12), lower=0.12, lashes=True),
                 brow=dict(L=(19, 22), R=(20, 24), arch=5), mouth=dict(kind="grin", w=0.13, h=0.055, el=-27, waz=15, roll=3),
                 blush=True, nose=(0.9, 0.9), tilt=(-4, 4, -4), cam=-6),
    "neo": dict(skin="olive", hair="#f2f2f2", cloth="#2c3e70", cloth2="#efe6da", build="narrow", iris="#2a1a10",
                eyes=dict(size=(0.078, 0.05, 0.088), gaze=(0.0, -0.1), lids=(0.62, 0.6), tilt=(-6, -6), lower=0.15),
                brow=dict(L=(14, 6), R=(14, 7), arch=4, w=0.034), mouth=dict(smile=2.5, asym=1, waz=10, el=-30),
                dark_brows=False, lines=[(-37, 2, -10), (-37, -4, -40), (37, 2, 190), (37, -4, 220)],
                nose=(1.1, 1.15), tilt=(3, 0, 4), cam=6),
    "big-bro": dict(skin="deep", hair="#151515", cloth="#12806a", build="broad", iris="#2a1a10",
                    eyes=dict(gaze=(0.0, 0.0), lids=(0.25, 0.25), tilt=(2, 2)),
                    brow=dict(L=(16, 17), R=(17, 19), arch=2, w=0.025), mouth=dict(smile=2.2, asym=1.2, waz=12, dimples=2),
                    nose=(1.1, 1.0), tilt=(-2, 3, 0), cam=-10),
    "benjamin": dict(skin="tan", hair="#6b4a2b", cloth="#2e8b57", cloth2="#efe6da", build="broad", iris="#4a3018",
                     eyes=dict(gaze=(-0.3, 0.05), lids=(0.25, 0.3), tilt=(0, 4)),
                     brow=dict(L=(16, 17), R=(21, 26), arch=4), mouth=dict(smile=1.5, asym=3.5, waz=12, shift=3, dimples=1),
                     tilt=(0, -4, 6), cam=12),
}


def shrink_png(path, colours=255, seed=7):
    """Rewrite a render as an 8-bit palette PNG (k-means colours, alpha kept) so it ships small."""
    import numpy as np, zlib, struct
    im = bpy.data.images.load(path)
    w, h = im.size
    px = np.array(im.pixels[:], dtype=np.float32).reshape(h, w, 4)[::-1].reshape(-1, 4)
    bpy.data.images.remove(im)
    seen = px[:, 3] > 0.004
    data = px[seen]
    rng = np.random.default_rng(seed)
    pal = data[rng.choice(len(data), colours, replace=False)].copy()

    def nearest(x):
        out = np.empty(len(x), dtype=np.int64)
        cc = (pal ** 2).sum(1)
        for i in range(0, len(x), 40000):
            ch = x[i:i + 40000]
            out[i:i + 40000] = np.argmin(cc[None, :] - 2 * ch @ pal.T, axis=1)
        return out

    sample = data[rng.choice(len(data), min(len(data), 120000), replace=False)]
    for _ in range(12):
        lab = nearest(sample)
        for k in range(colours):
            hit = sample[lab == k]
            if len(hit): pal[k] = hit.mean(0)
    idx = np.zeros(len(px), dtype=np.uint8)
    idx[seen] = nearest(data).astype(np.uint8) + 1
    pal8 = np.vstack([[0, 0, 0, 0], np.clip(np.round(pal * 255), 0, 255)]).astype(np.uint8)

    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body) & 0xffffffff)
    rows = idx.reshape(h, w)
    raw = b"".join(b"\x00" + rows[y].tobytes() for y in range(h))
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 3, 0, 0, 0))
    png += chunk(b"PLTE", pal8[:, :3].tobytes()) + chunk(b"tRNS", pal8[:, 3].tobytes())
    png += chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    open(path, "wb").write(png)


def setup():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"; prefs.get_devices()
        for d in prefs.devices: d.use = True
        s.cycles.device = "GPU"
    except Exception:
        pass
    s.cycles.samples = 48 if fast else 192
    s.cycles.use_denoising = True
    s.render.resolution_x, s.render.resolution_y = (W // 2, H // 2) if fast else (W, H)
    s.render.film_transparent = True
    s.view_settings.view_transform = "AgX"
    s.view_settings.look = "AgX - Medium High Contrast"
    s.view_settings.exposure = 0.0
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGBA"
    s.render.image_settings.compression = 100
    return s


def render(name):
    s = CREW[name]
    scene = setup()
    rng = random.Random(name)
    M = materials(s)
    M["frame"] = metal("frame", srgb("#3a2a20"), 0.4)
    M["cap"] = fabric("cap", srgb("#151515"))
    M["foam"] = clay("foam", srgb("#222222"), 0.9, lump=0.8)

    before = set(bpy.data.objects)
    head = blob(HC, HEAD_R, M["skin"], seg=64)
    jaw = blob(HC + Vector((0, -0.04, -0.2)), (0.4 if s["build"] == "broad" else 0.37, 0.38, 0.3), M["skin"], seg=48)
    cheeks = [blob(HC + Vector((x, -0.2, -0.12)), (0.17, 0.2, 0.15), M["skin"], seg=32) for x in (-0.22, 0.22)]
    head = join([head, jaw] + cheeks, "head")
    rem = head.modifiers.new("fuse", "REMESH"); rem.mode = "VOXEL"; rem.voxel_size = 0.011
    apply_all(head); bpy.ops.object.shade_smooth()
    s["_face"] = Face(head)
    build_face(s["_face"], s, M)
    globals()["build_" + name.replace("-", "_")](s, M, rng)
    head_objs = [o for o in bpy.data.objects if o not in before]

    pivot = bpy.data.objects.new("pivot", None); link(pivot); pivot.location = (0, 0, 1.25)
    bpy.context.view_layer.update()
    for o in head_objs:
        o.parent = pivot; o.matrix_parent_inverse = pivot.matrix_world.inverted()
    pivot.rotation_euler = tuple(R(a) for a in s.get("tilt", (0, 0, 0)))

    sw = build_torso(s, M)
    globals()["after_" + name.replace("-", "_")](s, M, rng, sw)

    target = bpy.data.objects.new("target", None); target.location = (0, 0, 1.47); link(target)

    def light(loc, energy, color, size):
        bpy.ops.object.light_add(type="AREA", location=loc)
        o = bpy.context.object; o.data.energy = energy; o.data.color = color; o.data.size = size
        o.constraints.new("TRACK_TO").target = target
    light((-1.1, -2.0, 4.8), 620, (0.97, 0.98, 1.0), 2.4)     # the one neutral light, from above
    light((2.0, 2.4, 3.4), 480, (0.78, 0.86, 0.95), 1.6)      # cold slate rim lifts them off the dark
    light((-2.2, 2.0, 2.4), 150, (0.85, 0.9, 0.96), 1.5)      # softer rim, other side
    light((0.6, -4.6, 1.2), 85, (0.95, 0.96, 0.97), 3.0)      # faint fill so eyes don't go black under brows

    world = bpy.data.worlds.new("w"); scene.world = world; world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.016, 0.02, 0.024, 1); bg.inputs[1].default_value = 1.0

    a = R(s.get("cam", 0)); dist = 5.2
    bpy.ops.object.camera_add(location=(math.sin(a) * dist, -math.cos(a) * dist, 1.75))
    cam = bpy.context.object; cam.data.lens = 85
    cam.constraints.new("TRACK_TO").target = target
    scene.camera = cam

    scene.render.filepath = os.path.join(os.path.abspath(out_dir), f"crew-{name}.png")
    bpy.ops.render.render(write_still=True)
    shrink_png(scene.render.filepath)


# guarded so crew_bodies.py can import the builders without rendering busts
if __name__ == "__main__":
    os.makedirs(out_dir, exist_ok=True)
    for name in CREW:
        if only and name not in only.split(","):
            continue
        render(name)
