import bpy, sys, math
argv = sys.argv[sys.argv.index("--") + 1:]
out, accent = argv[0], tuple(float(x) for x in argv[1].split(","))

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = 96
scene.cycles.use_denoising = True
scene.render.resolution_x, scene.render.resolution_y = 600, 900
scene.render.film_transparent = False
scene.view_settings.view_transform = "AgX"

def mat(name, color, rough=0.35, metal=0.0, emit=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = 4
    return m

body = mat("body", (0.05, 0.035, 0.08), 0.3, 0.7)
face = mat("face", (0.006, 0.006, 0.01), 0.06)
glow = mat("glow", accent, 0.4, emit=accent)
floor_m = mat("floor", (0.015, 0.012, 0.02), 0.5)

def bevel_cube(loc, size, m, bevel=0.08):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    o = bpy.context.object; o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    mod = o.modifiers.new("b", "BEVEL"); mod.width = bevel; mod.segments = 6
    bpy.ops.object.shade_smooth(); o.data.materials.append(m); return o

bevel_cube((0, 0, 0.55), (0.55, 0.55, 0.55), body)                       # pedestal
bpy.ops.mesh.primitive_cylinder_add(radius=0.09, depth=0.5, location=(0, 0, 1.3))
bpy.context.object.data.materials.append(body)                            # neck
bpy.ops.mesh.primitive_uv_sphere_add(radius=0.17, location=(0, 0, 1.55))
bpy.ops.object.shade_smooth(); bpy.context.object.data.materials.append(body)

# Head is built at the origin and joined into one mesh before posing; parenting
# loose parts left them behind at render time.
head = bevel_cube((0, 0, 0), (0.42, 0.42, 0.38), body, 0.1)
screen = bevel_cube((0, -0.41, 0), (0.34, 0.03, 0.27), face, 0.06)
bpy.ops.mesh.primitive_torus_add(major_radius=0.1, minor_radius=0.018, location=(0.43, 0, 0), rotation=(0, math.radians(90), 0))
ring = bpy.context.object; ring.data.materials.append(glow)
for o in bpy.data.objects: o.select_set(o in (head, screen, ring))
bpy.context.view_layer.objects.active = head
bpy.ops.object.join()
head.location = (0, 0, 2.05)
head.rotation_euler = (math.radians(8), math.radians(-9), math.radians(26))
bpy.ops.mesh.primitive_plane_add(size=30, location=(0, 0, 0))
bpy.context.object.data.materials.append(floor_m)

def light(kind, loc, energy, color, size=1, rot=(0, 0, 0)):
    bpy.ops.object.light_add(type=kind, location=loc, rotation=rot)
    l = bpy.context.object.data; l.energy = energy; l.color = color
    if kind == "AREA": l.size = size
light("AREA", (-2.5, 1.5, 3.2), 900, accent, 2.5)                          # rim, accent colour
light("AREA", (2.5, -3, 3), 520, (1, 0.95, 0.9), 3)                       # soft key
light("AREA", (0, 3, 1), 500, accent, 4)                                  # back glow on floor

world = bpy.data.worlds.new("w"); scene.world = world; world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.004, 0.003, 0.006, 1)

bpy.ops.object.camera_add(location=(0.9, -5.2, 1.7), rotation=(math.radians(86), 0, math.radians(10)))
cam = bpy.context.object; cam.data.lens = 50; scene.camera = cam
scene.render.filepath = out
bpy.ops.render.render(write_still=True)

# Screen corners in image pixels, so the page can lay the agent's eyes over the face.
import json
from bpy_extras.object_utils import world_to_camera_view
bpy.context.view_layer.update()
corners = []
for lx, lz in ((-0.34, 0.27), (0.34, 0.27), (0.34, -0.27), (-0.34, -0.27)):
    w = head.matrix_world @ __import__("mathutils").Vector((lx, -0.445, lz))
    v = world_to_camera_view(scene, cam, w)
    corners.append([round(v.x * scene.render.resolution_x, 1), round((1 - v.y) * scene.render.resolution_y, 1)])
json.dump({"width": scene.render.resolution_x, "height": scene.render.resolution_y, "screen": corners}, open(out.rsplit(".", 1)[0] + ".json", "w"))
