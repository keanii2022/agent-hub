"""Render Keani's talk bot: their own robot (grey, visor face, SF cap, one wheel).

blender -b -P tools/blender/talk_bot.py -- <out.png> [--face] [--transparent] [--fast]

--face bakes Keani's green eyes onto the visor (for previews). Without it the
visor is left blank and the page draws each agent's eyes over it, using the
visor corners written next to the image as <out>.json.
"""
import bpy, sys, math, json
from mathutils import Vector, Euler
from bpy_extras.object_utils import world_to_camera_view

argv = sys.argv[sys.argv.index("--") + 1:]
out = argv[0]
bake_face = "--face" in argv
transparent = "--transparent" in argv
fast = "--fast" in argv

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = 48 if fast else 220
scene.cycles.use_denoising = True
scene.render.resolution_x, scene.render.resolution_y = (500, 625) if fast else (1000, 1250)
scene.render.film_transparent = transparent
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = -0.45
link = scene.collection.objects.link
R = math.radians


# ---------- materials ----------
def principled(name, color, rough):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; p = nt.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Roughness"].default_value = rough
    return m, nt, p

def add_bump(nt, p, height, strength, distance=0.01):
    b = nt.nodes.new("ShaderNodeBump")
    b.inputs["Strength"].default_value = strength; b.inputs["Distance"].default_value = distance
    nt.links.new(height, b.inputs["Height"]); nt.links.new(b.outputs["Normal"], p.inputs["Normal"])

def plastic(name, color, rough=0.32, coat=0.35):
    m, nt, p = principled(name, color, rough)
    p.inputs["Coat Weight"].default_value = coat
    p.inputs["Coat Roughness"].default_value = 0.15
    p.inputs["Subsurface Weight"].default_value = 0.05
    return m

def glass(name, color):
    m, nt, p = principled(name, color, 0.04)
    p.inputs["Coat Weight"].default_value = 1.0
    p.inputs["Coat Roughness"].default_value = 0.02
    return m

def glow(name, color, strength):
    m, nt, p = principled(name, color, 0.3)
    p.inputs["Emission Color"].default_value = (*color, 1)
    p.inputs["Emission Strength"].default_value = strength
    return m

def fabric(name, color):
    m, nt, p = principled(name, color, 0.85)
    p.inputs["Sheen Weight"].default_value = 0.6
    p.inputs["Sheen Roughness"].default_value = 0.4
    w = nt.nodes.new("ShaderNodeTexWave"); w.inputs["Scale"].default_value = 260
    w.inputs["Distortion"].default_value = 2
    add_bump(nt, p, w.outputs["Fac"], 0.12, 0.004)
    return m

def rubber(name, color):
    m, nt, p = principled(name, color, 0.75)
    w = nt.nodes.new("ShaderNodeTexWave"); w.inputs["Scale"].default_value = 40
    w.bands_direction = "Z"
    add_bump(nt, p, w.outputs["Fac"], 0.5, 0.02)
    return m

SHELL = plastic("shell", (0.2, 0.085, 0.036))
DARK = plastic("dark", (0.13, 0.14, 0.15), 0.42, 0.2)
VISOR = glass("visor", (0.008, 0.01, 0.012))
EYE = glow("eye", (0.04, 1.0, 0.22), 2.2)
TEAL = glow("teal", (0.25, 1.0, 0.8), 3)
CAP = fabric("cap", (0.025, 0.025, 0.028))
ORANGE = fabric("orange", (1.0, 0.27, 0.015))
TIRE = rubber("tire", (0.09, 0.09, 0.1))
BACKDROP, _, bd = principled("backdrop", (0.74, 0.7, 0.96), 0.9)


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
    bpy.ops.mesh.primitive_cube_add(location=loc, rotation=rot)
    o = bpy.context.object; o.scale = half
    bpy.ops.object.transform_apply(scale=True)
    mod = o.modifiers.new("round", "BEVEL"); mod.width = bevel; mod.segments = 12; mod.limit_method = "NONE"
    apply_all(o)
    return finish(o, m)

def blob(loc, scale, m, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, location=loc, rotation=rot)
    o = bpy.context.object; o.scale = scale
    bpy.ops.object.transform_apply(scale=True, rotation=True)
    return finish(o, m)

def disc(loc, radius, depth, m, rot, bevel=0.4, verts=64):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    o = bpy.context.object
    mod = o.modifiers.new("round", "BEVEL"); mod.width = depth * bevel; mod.segments = 6
    apply_all(o)
    return finish(o, m)

def ring(loc, major, minor, m, rot):
    bpy.ops.mesh.primitive_torus_add(major_radius=major, minor_radius=minor, major_segments=64, minor_segments=16,
                                     location=loc, rotation=rot)
    return finish(bpy.context.object, m)

def noodle(points, radius, m, caps=True):
    cu = bpy.data.curves.new("noodle", "CURVE")
    cu.dimensions = "3D"; cu.bevel_depth = radius; cu.bevel_resolution = 8; cu.use_fill_caps = caps
    sp = cu.splines.new("BEZIER"); sp.bezier_points.add(len(points) - 1)
    for bp, co in zip(sp.bezier_points, points):
        bp.co = co; bp.handle_left_type = bp.handle_right_type = "AUTO"
    o = bpy.data.objects.new("noodle", cu); link(o)
    o.data.materials.append(m); active(o)
    bpy.ops.object.convert(target="MESH")
    bpy.ops.object.shade_smooth()
    return bpy.context.object

def pill(loc, half_w, half_h, depth, m, soft=0.008):
    """Flat stadium shape facing -y (the visor). Bevel can't round a thin box this much."""
    import bmesh
    r = half_h; pts = []
    for cx, a0 in ((half_w - r, -90), (-(half_w - r), 90)):
        for i in range(33):
            a = R(a0 + 180 * i / 32)
            pts.append((cx + r * math.cos(a), r * math.sin(a)))
    me = bpy.data.meshes.new("pill"); bm = bmesh.new()
    front = [bm.verts.new((x, -depth, z)) for x, z in pts]
    back = [bm.verts.new((x, depth, z)) for x, z in pts]
    bm.faces.new(front[::-1]); bm.faces.new(back)
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((front[i], front[j], back[j], back[i]))
    bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new("pill", me); link(o); o.location = loc
    mod = o.modifiers.new("soft", "BEVEL"); mod.width = soft; mod.segments = 4
    mod.limit_method = "ANGLE"
    apply_all(o)
    return finish(o, m)

def cut(o, loc, half, rot=(0, 0, 0), mode="DIFFERENCE"):
    bpy.ops.mesh.primitive_cube_add(location=loc, rotation=rot)
    c = bpy.context.object; c.scale = half
    mod = o.modifiers.new("cut", "BOOLEAN"); mod.operation = mode; mod.object = c; mod.solver = "EXACT"
    apply_all(o)
    bpy.data.objects.remove(c)
    return o

def join(objs, name):
    for x in bpy.data.objects: x.select_set(x in objs)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    o = bpy.context.object; o.name = name
    return o


# ---------- head (built around its own centre, then posed as one piece) ----------
HEAD = (0.46, 0.39, 0.36)               # half sizes
VISOR_HALF = (0.31, 0.02, 0.14)
VISOR_Z = -0.01
VISOR_FRONT = -HEAD[1] - 0.012          # y of the visor's front face

head_parts = [rounded_box((0, 0, 0), HEAD, SHELL, 0.2)]
# visor: thin grey rim, then the glass sitting proud of it
head_parts.append(pill((0, -HEAD[1] + 0.012, VISOR_Z), VISOR_HALF[0] + 0.03, VISOR_HALF[2] + 0.03, 0.02, DARK))
head_parts.append(pill((0, VISOR_FRONT + VISOR_HALF[1], VISOR_Z), VISOR_HALF[0], VISOR_HALF[2], VISOR_HALF[1], VISOR, 0.012))
# little "o" mouth
head_parts.append(ring((0.02, -HEAD[1] - 0.004, -0.22), 0.022, 0.008, DARK, (R(90), 0, 0)))
# ear dial on the right side
head_parts.append(disc((HEAD[0] + 0.01, 0.02, -0.01), 0.13, 0.07, SHELL, (0, R(90), 0)))
head_parts.append(disc((HEAD[0] + 0.05, 0.02, -0.01), 0.085, 0.04, DARK, (0, R(90), 0)))
head_parts.append(rounded_box((HEAD[0] + 0.03, 0.02, 0.15), (0.03, 0.03, 0.03), DARK, 0.012))
head_parts.append(rounded_box((HEAD[0] + 0.03, 0.02, -0.17), (0.03, 0.03, 0.03), DARK, 0.012))
# smaller dial on the left so the back view isn't bare
head_parts.append(disc((-HEAD[0] - 0.005, 0.02, -0.01), 0.1, 0.05, SHELL, (0, R(90), 0)))

if bake_face:
    # Keani's original eyes: green, with a determined brow cut toward the middle
    for side in (-1, 1):
        e = disc((side * 0.13, VISOR_FRONT - 0.004, VISOR_Z - 0.005), 0.085, 0.012, EYE, (R(90), 0, 0), bevel=0.3)
        e.scale = (1, 1, 1);
        cut(e, (side * 0.06, VISOR_FRONT, VISOR_Z + 0.06), (0.12, 0.05, 0.05), rot=(0, R(-24 * side), 0))
        head_parts.append(e)

# SF fitted cap (59FIFTY style): tall structured crown with an upright front, six stitched
# panels, eyelets, top button, a dead-flat brim and a round gold sticker on it.
CAP_BASE = HEAD[2] - 0.1
CAP_C = (0, 0.03, CAP_BASE)
CAP_R = (0.43, 0.41, 0.5)
crown = blob(CAP_C, CAP_R, CAP, rot=(R(-4), 0, 0))
cut(crown, (0, 0, CAP_BASE - 0.5), (1, 1, 0.5))
head_parts.append(crown)

def on_crown(az, el, lift=1.006):
    """Point on the crown surface; az 0 = front (-y), el 0 = rim, 90 = top."""
    v = Vector((CAP_R[0] * math.cos(el) * math.sin(az), -CAP_R[1] * math.cos(el) * math.cos(az), CAP_R[2] * math.sin(el)))
    v.rotate(Euler((R(-4), 0, 0)))
    return tuple(Vector(CAP_C) + v * lift)

SEAM = principled("seam", (0.07, 0.07, 0.075), 0.7)[0]
for az in (60, 120, 180, 240, 300):
    pts = [on_crown(R(az), R(e)) for e in (12, 35, 58, 80)]
    if min(p[2] for p in pts) >= CAP_BASE: head_parts.append(noodle(pts, 0.0045, SEAM))
for az in (30, 90, 150, 210, 270, 330):
    head_parts.append(blob(on_crown(R(az), R(62), 0.995), (0.017, 0.017, 0.017), SEAM))
top = on_crown(0, R(90), 1.0)
head_parts.append(blob((top[0], top[1], top[2] + 0.006), (0.04, 0.04, 0.022), CAP))

def brim_mesh(reach=0.37, sweep=80, droop=0.12, tilt=0.03, thick=0.042):
    import bmesh
    bm = bmesh.new(); rows = []
    A, S = 72, 8
    for i in range(A + 1):
        t = R(-sweep + 2 * sweep * i / A)
        r_in = 1 / math.sqrt((math.sin(t) / CAP_R[0]) ** 2 + (math.cos(t) / CAP_R[1]) ** 2) - 0.03
        L = reach * max(0.0, math.cos(t * 90 / sweep))
        row = []
        for j in range(S + 1):
            k = j / S; r = r_in + k * L
            x, y = math.sin(t) * r, CAP_C[1] - math.cos(t) * r
            z = CAP_BASE + 0.015 - droop * x * x * k - tilt * k * math.cos(t)
            row.append(bm.verts.new((x, y, z)))
        rows.append(row)
    for i in range(A):
        for j in range(S):
            bm.faces.new((rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j]))
    me = bpy.data.meshes.new("brim"); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new("brim", me); link(o)
    sol = o.modifiers.new("thick", "SOLIDIFY"); sol.thickness = thick; sol.offset = 0
    bev = o.modifiers.new("soft", "BEVEL"); bev.width = 0.008; bev.segments = 3; bev.limit_method = "ANGLE"
    sub = o.modifiers.new("smooth", "SUBSURF"); sub.levels = 1
    apply_all(o)
    o.rotation_euler = (0, 0, R(-18)); active(o); bpy.ops.object.transform_apply(rotation=True)
    return finish(o, ORANGE)
head_parts.append(brim_mesh())
GOLD = principled("gold", (1.0, 0.7, 0.22), 0.28)[0]
GOLD.node_tree.nodes["Principled BSDF"].inputs["Metallic"].default_value = 1.0
st_t = R(28); st_rin = 1 / math.sqrt((math.sin(st_t) / CAP_R[0]) ** 2 + (math.cos(st_t) / CAP_R[1]) ** 2) - 0.03
st_r = st_rin + 0.5 * 0.36 * math.cos(st_t * 90 / 80)
st = Vector((math.sin(st_t) * st_r, CAP_C[1] - math.cos(st_t) * st_r, CAP_BASE + 0.015 - 0.025 * 0.5 * math.cos(st_t) + 0.026))
st.rotate(Euler((0, 0, R(-18))))
head_parts.append(disc(tuple(st), 0.06, 0.005, GOLD, (0, 0, 0), bevel=0.3))

bpy.ops.object.text_add(location=(-0.03, -0.6, CAP_BASE + 0.23), rotation=(R(82), 0, R(-8)))
sf = bpy.context.object
sf.data.body = "SF"
try:
    sf.data.font = bpy.data.fonts.load("/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf")
except RuntimeError:
    pass
sf.data.body = "SF"; sf.data.align_x = "CENTER"; sf.data.align_y = "CENTER"
sf.data.size = 0.22; sf.data.extrude = 0.012; sf.data.space_character = 0.95
sf.data.materials.append(ORANGE)
active(sf); bpy.ops.object.convert(target="MESH")
sw = sf.modifiers.new("hug", "SHRINKWRAP"); sw.target = crown; sw.offset = 0.006; sw.wrap_mode = "ABOVE_SURFACE"
apply_all(sf)
head_parts.append(sf)

head = join(head_parts, "head")
head.location = (0, -0.02, 1.86)
head.rotation_euler = Euler((R(-3), R(-10), R(-8)))


# ---------- body ----------
blob((0, 0, 0.94), (0.39, 0.33, 0.55), SHELL)
# soft seam down the front
noodle([(0, -0.29, 1.3), (0, -0.315, 0.92), (0, -0.28, 0.55)], 0.004, DARK)
# chest panel with its green light
panel = rounded_box((0.0, -0.27, 1.17), (0.2, 0.07, 0.07), SHELL, 0.065)
noodle([(-0.16, -0.347, 1.15), (0.16, -0.347, 1.15)], 0.006, TEAL)
rounded_box((-0.09, -0.343, 1.19), (0.05, 0.006, 0.013), EYE, 0.005)
# neck
disc((0, 0, 1.5), 0.075, 0.14, DARK, (0, 0, 0), bevel=0.2)
disc((0, 0, 1.455), 0.11, 0.025, DARK, (0, 0, 0), bevel=0.3)


# ---------- arms ----------
def arm(side, hand_open):
    sx = side * 0.39
    shoulder = blob((sx, 0.0, 1.29), (0.085, 0.1, 0.05), DARK)                 # dark shoulder cap
    noodle([(sx, 0, 1.25), (sx + side * 0.03, -0.01, 1.08), (sx + side * 0.04, -0.02, 0.92)], 0.08, SHELL)
    blob((sx + side * 0.04, -0.02, 0.9), (0.05, 0.05, 0.05), DARK)
    ring((sx + side * 0.04, -0.02, 0.86), 0.075, 0.014, TEAL, (0, 0, 0))
    noodle([(sx + side * 0.04, -0.03, 0.84), (sx + side * 0.04, -0.07, 0.7), (sx + side * 0.03, -0.1, 0.58)], 0.074, SHELL)
    ring((sx + side * 0.03, -0.1, 0.565), 0.072, 0.014, TEAL, (R(15), 0, 0))
    hx, hy, hz = sx + side * 0.03, -0.12, 0.49
    rounded_box((hx, hy, hz), (0.085, 0.065, 0.075), DARK, 0.035)
    # Two chunky fingers and a thumb curling in toward the body: mitten-like, reads cute at small sizes.
    curl = 0.05 if hand_open else 0.09
    for dy in (-0.03, 0.03):
        noodle([(hx, hy + dy, hz - 0.05), (hx, hy + dy - 0.01, hz - 0.12), (hx - side * curl, hy + dy - 0.02, hz - 0.16)], 0.032, DARK)
    noodle([(hx - side * 0.06, hy - 0.04, hz - 0.01), (hx - side * 0.09, hy - 0.06, hz - 0.06), (hx - side * 0.07, hy - 0.06, hz - 0.1)], 0.028, DARK)
arm(1, True)
arm(-1, False)


# ---------- wheel ----------
disc((0, 0, 0.24), 0.24, 0.16, TIRE, (0, R(90), 0), bevel=0.45, verts=96)
disc((0, 0, 0.24), 0.14, 0.18, SHELL, (0, R(90), 0), bevel=0.3)
disc((0, 0, 0.24), 0.05, 0.2, DARK, (0, R(90), 0), bevel=0.3)
noodle([(0.06, 0, 0.42), (0.1, 0, 0.3), (0.1, 0, 0.2)], 0.025, DARK)          # fork
noodle([(-0.06, 0, 0.42), (-0.1, 0, 0.3), (-0.1, 0, 0.2)], 0.025, DARK)


# ---------- studio cove: floor curving up into the wall ----------
def cove(radius=4.0, wall_y=6.0, width=30, steps=24):
    prof = [(-14.0, 0.0), (wall_y - radius, 0.0)]
    for i in range(1, steps):
        a = (math.pi / 2) * i / steps
        prof.append((wall_y - radius + radius * math.sin(a), radius - radius * math.cos(a)))
    prof += [(wall_y, radius), (wall_y, 16.0)]
    verts = [(x, y, z) for (y, z) in prof for x in (-width / 2, width / 2)]
    faces = [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(len(prof) - 1)]
    me = bpy.data.meshes.new("cove"); me.from_pydata(verts, [], faces); me.update()
    for poly in me.polygons: poly.use_smooth = True
    o = bpy.data.objects.new("cove", me); link(o)
    o.data.materials.append(BACKDROP)
    o.is_shadow_catcher = transparent
cove()


# ---------- light + camera ----------
target = bpy.data.objects.new("target", None); target.location = (0, 0, 1.13); link(target)

def light(loc, energy, color, size):
    bpy.ops.object.light_add(type="AREA", location=loc)
    o = bpy.context.object; o.data.energy = energy; o.data.color = color; o.data.size = size
    o.constraints.new("TRACK_TO").target = target
light((-3.0, -3.4, 4.6), 380, (1.0, 0.97, 0.92), 5)    # big soft warm key
light((3.6, -2.2, 2.2), 150, (0.9, 0.94, 1.0), 4)       # cool fill
light((0, -0.5, 6.0), 120, (1, 1, 1), 6)                # top
light((-1.8, 2.6, 2.8), 300, (0.55, 1.0, 0.85), 2.5)    # teal-green rim, picks up the glow colour

world = bpy.data.worlds.new("w"); scene.world = world; world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs[0].default_value = (0.93, 0.94, 0.96, 1); bg.inputs[1].default_value = 0.35

# Camera sits off the robot's right so it reads three-quarter, like Keani's drawing.
bpy.ops.object.camera_add(location=(2.7, -5.6, 2.95))
cam = bpy.context.object; cam.data.lens = 80
cam.constraints.new("TRACK_TO").target = target
scene.camera = cam

scene.render.filepath = out
bpy.ops.render.render(write_still=True)

# Visor corners in image pixels (top-left, top-right, bottom-right, bottom-left).
bpy.context.view_layer.update()
corners = []
for lx, lz in ((-1, 1), (1, 1), (1, -1), (-1, -1)):
    w = head.matrix_world @ Vector((lx * VISOR_HALF[0], VISOR_FRONT, VISOR_Z + lz * VISOR_HALF[2]))
    v = world_to_camera_view(scene, cam, w)
    corners.append([round(v.x * scene.render.resolution_x, 1), round((1 - v.y) * scene.render.resolution_y, 1)])
json.dump({"width": scene.render.resolution_x, "height": scene.render.resolution_y, "screen": corners},
          open(out.rsplit(".", 1)[0] + ".json", "w"))
