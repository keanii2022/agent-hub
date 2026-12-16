"""The crew as full clay-toy bodies that walk, wait in line and arrive, rendered as sprite frames.

blender -b -P tools/blender/crew_bodies.py -- <frames dir> [--only mars,jig] [--samples 64] [--anims walk,idle]

Same heads, hair, clothes and props as crew_portraits.py, on a short chibi body with legs and shoes.
Writes <frames dir>/<id>/<anim>.png: one horizontal strip per animation, FRAME_W x FRAME_H a frame,
transparent background with a soft contact shadow. tools/blender/crew_sprites.sh turns the strips into
phone/versions/home/<anim>-<id>.webp.

The figure is built from rigid parts hung on empties (root, chest, neck, shoulders, legs), and every frame
of every animation is keyframed from the pose functions below: walk on frames 1+, idle 101+, arrive 201+.
"""
import bpy, sys, os, math, random, zlib, struct
import numpy as np
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import crew_portraits as cp
from crew_portraits import (R, srgb, mix, link, blob, disc, rounded_box, noodle, ring, cut, join, active,
                            clay, fabric, metal, Face, HC, HEAD_R, DEPTH, ROUND, CREW)

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
out_dir = os.path.abspath(argv[0] if argv and not argv[0].startswith("--") else ".")
only = argv[argv.index("--only") + 1].split(",") if "--only" in argv else None
samples = int(argv[argv.index("--samples") + 1]) if "--samples" in argv else 64
only_anims = argv[argv.index("--anims") + 1].split(",") if "--anims" in argv else None

FRAME_W, FRAME_H = 256, 320
VIEW_H = 3.0                      # world units the frame shows top to bottom
CAM_EL = 8                        # camera looks down a touch, like standing over a toy shelf
AIM_Z = 1.08
FLOOR = -0.17                     # legs reach below the bust's old hem, so the floor sits under z=0
HEADING = 35                      # walk and idle face screen right at 3/4; the page mirrors for left
ARRIVE_YAW = 9                    # arrive turns almost square to Keani, never dead-on
ANIMS = {"walk": dict(frames=14, fps=20, start=1), "idle": dict(frames=12, fps=8, start=101),
         "arrive": dict(frames=12, fps=14, start=201)}

# trousers and shoes: kept dark and quiet so the top half (the part people know) still leads
LEGS = {
    "hexx": ("#2b2f36", "#3a3f47", "#d8d2c8"), "sora": ("#2a2d3a", "#e9e4dc", "#b9b3aa"),
    "maya": ("#262628", "#d9d4cc", "#4a8a3a"), "carmina": ("#30343c", "#c23a2e", "#efe6da"),
    "mello": ("#3a3446", "#2a2730", "#d8d2c8"), "jig": ("#25272b", "#1f2125", "#8a8f98"),
    "mars": ("#2d3340", "#e4dccf", "#c8322a"), "neo": ("#1e2740", "#2a2622", "#c9c2b6"),
    "big-bro": ("#22262a", "#efe9e0", "#12806a"), "benjamin": ("#3b3a36", "#5a3a22", "#2a1c12"),
}

# how each one greets Keani at the end of the walk-up
GREET = {"mars": "wave", "carmina": "wave", "benjamin": "small_wave", "big-bro": "small_wave",
         "hexx": "nod", "mello": "slow_nod", "jig": "chin_up", "sora": "tilt_nod", "maya": "side_tilt", "neo": "bow"}


# ---------- body ----------
def build_trunk(s, M):
    """A shorter toy trunk than the bust's, so there's room for legs."""
    sw = 0.6 if s["build"] == "broad" else 0.5
    hz = 0.42; cz = 1.1 - hz
    t = rounded_box((0, 0.04, cz), (sw, DEPTH, hz), M["cloth"], ROUND)
    for v in t.data.vertices:
        k = max(min(v.co.z / hz, 1), -1)
        v.co.x *= 0.88 + 0.12 * k          # narrower at the hem, like a vinyl toy
    disc((0, 0.02, 1.2), 0.14, 0.32, M["skin"], bevel=0)
    return sw

def build_seat(sw, M):
    rounded_box((0, 0.05, 0.3), (sw * 0.66, DEPTH * 0.8, 0.14), M["pants"], 0.11)

def build_leg(sw, side, M):
    x = side * sw * 0.4; z = FLOOR
    disc((x, 0.04, 0.12), 0.112, 0.4, M["pants"], bevel=0.35)
    ring((x, 0.04, z + 0.1), 0.108, 0.024, M["pants"])                     # rolled hem
    # chunky sneaker: cream sole flat on the floor, upper, toe cap, a lace
    sole = blob((x, -0.05, z + 0.035), (0.14, 0.205, 0.045), M["sole"], seg=40)
    cut(sole, (x, -0.05, z - 0.5), (0.5, 0.5, 0.5))
    upper = blob((x, -0.035, z + 0.075), (0.128, 0.185, 0.085), M["shoe"], seg=40)
    cut(upper, (x, -0.05, z + 0.02 - 0.5), (0.5, 0.5, 0.5))
    blob((x, -0.17, z + 0.06), (0.1, 0.07, 0.055), M["shoe"], seg=32)
    noodle([(x - 0.06, -0.12, z + 0.135), (x, -0.135, z + 0.145), (x + 0.06, -0.12, z + 0.135)], 0.012, M["lace"], radii=[0.8, 1, 0.8])
    return Vector((x, 0.04, 0.29))

def build_free_arm(sw, side, M):
    """A hanging arm with a loose mitten hand, built around its shoulder so it can swing."""
    sh = Vector((side * (sw - 0.1), 0.08, 0.98))
    el = Vector((side * (sw + 0.04), 0.02, 0.64))
    wr = Vector((side * (sw + 0.015), -0.01, 0.5))
    noodle([sh, sh + Vector((side * 0.07, -0.02, -0.2)), el, wr], 0.1, M["cloth"], radii=[1.05, 1, 0.92, 0.8])
    ring(wr, 0.078, 0.022, M["cuff"], cp.facing(Vector((0, 0, -1))))
    hd = Vector((side * (sw + 0.0), -0.02, 0.42))
    blob(hd, (0.075, 0.08, 0.088), M["skin"], seg=32)
    noodle([hd + Vector((-side * 0.02, -0.03, 0.04)), hd + Vector((-side * 0.05, -0.08, 0.02)), hd + Vector((-side * 0.045, -0.09, -0.02))],
           0.026, M["skin"], radii=[1, 0.95, 0.8])
    return Vector((side * (sw - 0.07), 0.06, 0.96))


# ---------- rig ----------
def empty(name, loc, parent=None):
    e = bpy.data.objects.new(name, None); link(e); e.location = loc
    bpy.context.view_layer.update()
    if parent:
        e.parent = parent; e.matrix_parent_inverse = parent.matrix_world.inverted()
    return e

def hang(objs, e):
    bpy.context.view_layer.update()
    inv = e.matrix_world.inverted()
    for o in objs:
        o.parent = e; o.matrix_parent_inverse = inv


# ---------- poses ----------
def ease(t):
    t = max(0.0, min(1.0, t)); return t * t * (3 - 2 * t)

def rest():
    return dict(root=[0, 0, FLOOR], root_rot=[0, 0, HEADING], squash=1.0, chest=[0, 0, 0], chest_z=0.0,
                neck=[0, 0, 0], arm={-1: [0, 0, 0], 1: [0, 0, 0]}, leg={-1: [0, 0.0], 1: [0, 0.0]})

LEG = 0.29 - FLOOR

def walk_legs(P, p, stride=26):
    th = stride * math.sin(p)
    P["leg"][-1] = [-th, 0.075 * max(0, math.cos(p)) ** 1.4]
    P["leg"][1] = [th, 0.075 * max(0, -math.cos(p)) ** 1.4]
    # rigid legs get shorter when spread: drop the body so the planted foot stays on the floor
    P["root"][2] = FLOOR - LEG * (1 - math.cos(R(abs(th)))) + 0.03 * abs(math.cos(p)) ** 1.5

def pose_walk(f, n, s):
    P = rest(); p = 2 * math.pi * f / n
    walk_legs(P, p)
    P["root"][0] = 0.018 * math.cos(p)
    P["squash"] = 1 - 0.035 * (1 - abs(math.cos(p))) ** 3        # tiny squash as each foot lands
    P["chest"] = [5, 3.5 * math.cos(p), -6 * math.sin(p)]
    for side in (-1, 1):
        P["arm"][side] = [side * 32 * math.sin(p - 0.25), -side * (4 + 3 * abs(math.sin(p))), 0]
    # the head lags the body a beat, so it bobs instead of riding along stiff
    P["neck"] = [-3 + 3.5 * math.cos(2 * p - 0.9), -2.5 * math.cos(p - 0.5), 3 * math.sin(p - 0.4)]
    return P

def pose_idle(f, n, s):
    P = rest(); q = 2 * math.pi * f / n
    P["root"][0] = 0.016 * math.sin(q)
    P["root_rot"][1] = 1.2 * math.sin(q)
    P["chest_z"] = 0.012 * (0.5 + 0.5 * math.sin(2 * q))          # breath, twice per sway
    P["chest"] = [1.5 + 1.2 * math.sin(2 * q), -1.6 * math.sin(q), 1.5 * math.sin(q - 0.6)]
    P["neck"] = [1.5 * math.sin(2 * q + 0.8), 2.6 * math.sin(q - 0.9), -2 * math.sin(q - 1.2)]
    for side in (-1, 1):
        P["arm"][side] = [2.5 * math.sin(q + side), -side * (7 + 1.5 * math.sin(2 * q)), 0]
    return P

def pose_arrive(f, n, s, name, free):
    """Last step in, feet together, a settle, a turn toward Keani, then their own hello."""
    P = rest()
    if f <= 2:                                   # finish the stride from the walk's first frame
        walk_legs(P, math.pi / 2 * f / 2)
        p = math.pi / 2 * f / 2
        P["chest"] = [5, 3.5 * math.cos(p), -6 * math.sin(p)]
        for side in (-1, 1):
            P["arm"][side] = [side * 24 * math.sin(p), -side * 9, 0]
    elif f <= 4:                                 # back foot comes up to meet the front one
        t = (f - 2) / 2
        P["leg"][-1] = [-26 * (1 - t), 0]
        P["leg"][1] = [26 * (1 - t), 0.07 * math.sin(math.pi * t)]
        P["root"][2] = FLOOR - LEG * (1 - math.cos(R(26 * (1 - t)))) - 0.02 * t
        P["squash"] = 1 - 0.05 * t
        P["chest"] = [5 + 3 * t, 0, -6 * (1 - t)]
        for side in (-1, 1):
            P["arm"][side] = [side * 24 * (1 - t), -side * 9, 0]
    else:                                        # settle with a little overshoot
        t = f - 4
        P["squash"] = 1 + 0.025 * math.exp(-t * 0.9) * math.cos(t * 1.6)
        P["chest"] = [4 * math.exp(-t * 0.7) * math.cos(t * 1.4), 0, 0]
        for side in (-1, 1):
            P["arm"][side] = [-side * 4 * math.exp(-t * 0.6) * math.cos(t * 1.4), -side * 7, 0]
    P["root_rot"][2] = HEADING + (ARRIVE_YAW - HEADING) * ease((f - 2) / 4)

    k = f - 5                                    # the hello runs on frames 5..11
    look = [-7 * ease((f - 4) / 2), 0, 0]        # chin up to meet Keani's eye
    greet = GREET.get(name, "nod")
    wave_side = 1 if 1 in free else (-1 if -1 in free else None)
    if greet in ("wave", "small_wave") and wave_side and k >= 0:
        big = greet == "wave"
        lift = (150 if big else 128) * ease(k / 1.5) * (1 - ease((k - 3.4) / 2.2))
        wig = (16 if big else 10) * math.sin(k * 2.2) * (1 - ease((k - 3) / 2))
        P["arm"][wave_side] = [-12 * ease(k / 1.5), -wave_side * (lift + wig + 7), 0]
        look[2] = -wave_side * 4 * ease(k / 2)
        look[1] = wave_side * 5 * ease(k / 2) * (1 if big else 0.6)
    elif greet in ("nod", "slow_nod") and k >= 0:
        d = 9 if greet == "nod" else 7
        look[0] += d * math.sin(math.pi * min(k / (2.5 if greet == "nod" else 3.5), 1))
    elif greet == "chin_up" and k >= 0:        # "sup": head flicks up, comes back, keeps the skeptical tilt
        look[0] += -8 * math.sin(math.pi * min(k / 2, 1))
        look[1] = 6 * ease(k / 2)
    elif greet == "tilt_nod" and k >= 0:
        look[1] = -9 * ease(k / 2)
        look[0] += 6 * math.sin(math.pi * min(max(k - 1.5, 0) / 2.5, 1))
    elif greet == "side_tilt" and k >= 0:
        look[1] = 10 * ease(k / 2); look[2] = -6 * ease(k / 2)
    elif greet == "bow" and k >= 0:
        b = math.sin(math.pi * min(k / 4.5, 1))
        P["chest"][0] += 13 * b; look[0] += 10 * b
    P["neck"] = look
    return P


def apply_pose(rig, P, frame, base_tilt):
    root, chest, neck, arms, legs, chest_z0 = rig
    root.location = Vector(P["root"]); root.rotation_euler = tuple(R(a) for a in P["root_rot"])
    sq = P["squash"]; root.scale = (1 / math.sqrt(sq), 1 / math.sqrt(sq), sq)
    chest.rotation_euler = tuple(R(a) for a in P["chest"])
    chest.location.z = chest_z0 + P["chest_z"]
    neck.rotation_euler = tuple(R(b + d) for b, d in zip(base_tilt, P["neck"]))
    keyed = [(root, "location"), (root, "rotation_euler"), (root, "scale"), (chest, "rotation_euler"),
             (chest, "location"), (neck, "rotation_euler")]
    for side, e in arms.items():
        e.rotation_euler = tuple(R(a) for a in P["arm"][side]); keyed.append((e, "rotation_euler"))
    for side, (e, home) in legs.items():
        e.rotation_euler = (R(P["leg"][side][0]), 0, 0)
        e.location = home + Vector((0, 0, P["leg"][side][1]))
        keyed += [(e, "rotation_euler"), (e, "location")]
    for o, path in keyed:
        o.keyframe_insert(path, frame=frame)


# ---------- scene ----------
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
    s.cycles.samples = samples
    s.cycles.use_denoising = True
    s.render.resolution_x, s.render.resolution_y = FRAME_W, FRAME_H
    s.render.film_transparent = True
    s.view_settings.view_transform = "AgX"
    s.view_settings.look = "AgX - Medium High Contrast"
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGBA"
    return s

def lights_and_camera(scene):
    target = bpy.data.objects.new("target", None); target.location = (0, 0, AIM_Z); link(target)

    def light(loc, energy, color, size):
        bpy.ops.object.light_add(type="AREA", location=loc)
        o = bpy.context.object; o.data.energy = energy; o.data.color = color; o.data.size = size
        o.constraints.new("TRACK_TO").target = target
    # same rig as the busts: one neutral key from above, cold slate rims, a faint fill. No warm light.
    light((-1.3, -2.2, 4.6), 680, (0.97, 0.98, 1.0), 2.6)
    light((2.1, 2.5, 3.0), 520, (0.78, 0.86, 0.95), 1.8)
    light((-2.3, 2.1, 2.0), 170, (0.85, 0.9, 0.96), 1.6)
    light((0.6, -4.6, 0.9), 95, (0.95, 0.96, 0.97), 3.2)

    world = bpy.data.worlds.new("w"); scene.world = world; world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.016, 0.02, 0.024, 1); bg.inputs[1].default_value = 1.0

    a = R(CAM_EL); dist = 14
    bpy.ops.object.camera_add(location=(0, -math.cos(a) * dist, AIM_Z + math.sin(a) * dist))
    cam = bpy.context.object; cam.data.type = "ORTHO"; cam.data.ortho_scale = VIEW_H
    cam.constraints.new("TRACK_TO").target = target
    scene.camera = cam

    bpy.ops.mesh.primitive_plane_add(size=8, location=(0, 0, FLOOR))
    bpy.context.object.is_shadow_catcher = True


def write_png(path, rgba):
    h, w, _ = rgba.shape
    raw = b"".join(b"\x00" + rgba[y].tobytes() for y in range(h))
    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body) & 0xffffffff)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    open(path, "wb").write(png)

def read_png(path):
    im = bpy.data.images.load(path)
    w, h = im.size
    px = np.array(im.pixels[:], dtype=np.float32).reshape(h, w, 4)[::-1]
    bpy.data.images.remove(im)
    return np.clip(np.round(px * 255), 0, 255).astype(np.uint8)


def build(name):
    s = CREW[name]
    scene = setup()
    rng = random.Random(name)
    M = cp.materials(s)
    M["frame"] = metal("frame", srgb("#3a2a20"), 0.4)
    M["cap"] = fabric("cap", srgb("#151515"))
    M["foam"] = clay("foam", srgb("#222222"), 0.9, lump=0.8)
    pants, shoe, lace = LEGS[name]
    M["pants"] = fabric("pants", srgb(pants))
    M["shoe"] = clay("shoe", srgb(shoe), 0.6, lump=0.2)
    M["sole"] = clay("sole", srgb("#e6e1d8"), 0.75, lump=0.15)
    M["lace"] = clay("lace", srgb(lace), 0.7, lump=0.05)
    M["cuff"] = M["cloth"]

    # head: exactly the bust's
    before = set(bpy.data.objects)
    head = blob(HC, HEAD_R, M["skin"], seg=64)
    jaw = blob(HC + Vector((0, -0.04, -0.2)), (0.4 if s["build"] == "broad" else 0.37, 0.38, 0.3), M["skin"], seg=48)
    cheeks = [blob(HC + Vector((x, -0.2, -0.12)), (0.17, 0.2, 0.15), M["skin"], seg=32) for x in (-0.22, 0.22)]
    head = join([head, jaw] + cheeks, "head")
    rem = head.modifiers.new("fuse", "REMESH"); rem.mode = "VOXEL"; rem.voxel_size = 0.011
    cp.apply_all(head); bpy.ops.object.shade_smooth()
    s["_face"] = Face(head)
    cp.build_face(s["_face"], s, M)
    getattr(cp, "build_" + name.replace("-", "_"))(s, M, rng)
    head_objs = [o for o in bpy.data.objects if o not in before]

    # body: the bust's clothes, props and holding arms, on the shorter trunk
    before = set(bpy.data.objects)
    sw = build_trunk(s, M)
    held = set()
    real_arm = cp.arm
    def arm(M_, sw_, side, *a, **k):
        held.add(side); return real_arm(M_, sw_, side, *a, **k)
    cp.arm = arm
    try:
        getattr(cp, "after_" + name.replace("-", "_"))(s, M, rng, sw)
    finally:
        cp.arm = real_arm
    build_seat(sw, M)
    body_objs = [o for o in bpy.data.objects if o not in before]
    free = [side for side in (-1, 1) if side not in held]
    arm_parts, legs_parts = {}, {}
    for side in free:
        before = set(bpy.data.objects)
        pivot = build_free_arm(sw, side, M)
        arm_parts[side] = (pivot, [o for o in bpy.data.objects if o not in before])
    for side in (-1, 1):
        before = set(bpy.data.objects)
        pivot = build_leg(sw, side, M)
        legs_parts[side] = (pivot, [o for o in bpy.data.objects if o not in before])

    root = empty("root", (0, 0, FLOOR))
    chest = empty("chest", (0, 0, 0.32), root)
    neck = empty("neck", (0, 0, 1.25), chest)
    hang(body_objs, chest); hang(head_objs, neck)
    arms = {}
    for side, (pivot, objs) in arm_parts.items():
        arms[side] = empty(f"shoulder{side}", pivot, chest); hang(objs, arms[side])
    legs = {}
    for side, (pivot, objs) in legs_parts.items():
        e = empty(f"leg{side}", pivot, root); hang(objs, e); legs[side] = (e, e.location.copy())

    lights_and_camera(scene)
    rig = (root, chest, neck, arms, legs, chest.location.z)
    base_tilt = s.get("tilt", (0, 0, 0))
    return scene, rig, base_tilt, free


def render(name):
    scene, rig, base_tilt, free = build(name)
    d = os.path.join(out_dir, name); os.makedirs(d, exist_ok=True)
    for anim, a in ANIMS.items():
        n = a["frames"]
        for f in range(n):
            if anim == "walk": P = pose_walk(f, n, None)
            elif anim == "idle": P = pose_idle(f, n, None)
            else: P = pose_arrive(f, n, None, name, free)
            apply_pose(rig, P, a["start"] + f, base_tilt)
    for anim, a in ANIMS.items():
        if only_anims and anim not in only_anims:
            continue
        strip = []
        for f in range(a["frames"]):
            scene.frame_set(a["start"] + f)
            scene.render.filepath = os.path.join(d, f"_{anim}-{f:02d}.png")
            bpy.ops.render.render(write_still=True)
            strip.append(read_png(scene.render.filepath))
            os.remove(scene.render.filepath)
        write_png(os.path.join(d, f"{anim}.png"), np.concatenate(strip, axis=1))
        print(f"[bodies] {name} {anim} done", flush=True)


for name in CREW:
    if only and name not in only:
        continue
    render(name)
