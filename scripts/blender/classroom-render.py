# The classroom's renderer (step 168): runs a crew run's model.py in an empty scene, then shoots it the
# same way for every run (camera, lights, floor and size), so A and B differ only in the model itself.
#
# Usage: blender --background --factory-startup --python classroom-render.py -- model.py render.png

import math
import os
import runpy
import sys

import bpy
from mathutils import Vector

PIXELS = 768
SAMPLES = 48


def empty_scene():
    # A factory startup comes with a cube, a camera and a light; the run builds from nothing.
    for thing in list(bpy.data.objects):
        bpy.data.objects.remove(thing, do_unlink=True)


def meshes():
    return [thing for thing in bpy.context.scene.objects if thing.type == "MESH" and not thing.hide_render]


def bounds(things):
    low = Vector((math.inf,) * 3)
    high = Vector((-math.inf,) * 3)
    for thing in things:
        for corner in thing.bound_box:
            world = thing.matrix_world @ Vector(corner)
            low = Vector(map(min, low, world))
            high = Vector(map(max, high, world))
    return low, high


def stage(low, high):
    scene = bpy.context.scene
    # The run may have left its own; every run is shot by the same rig.
    for thing in [each for each in scene.objects if each.type in {"CAMERA", "LIGHT"}]:
        bpy.data.objects.remove(thing, do_unlink=True)
    middle = (low + high) / 2
    size = max((high - low).length, 0.001)
    bpy.ops.mesh.primitive_plane_add(size=size * 8, location=(middle.x, middle.y, low.z))
    floor = bpy.context.object
    floor.data.materials.append(grey("classroom floor", (0.05, 0.055, 0.06, 1)))
    bpy.ops.object.camera_add()
    camera = bpy.context.object
    scene.camera = camera
    camera.data.lens = 50
    # Three-quarter view from the front (-y) and a little above.
    camera.location = middle + Vector((size * 0.95, -size * 1.45, size * 0.75))
    camera.rotation_euler = (middle - camera.location).to_track_quat("-Z", "Y").to_euler()
    for name, energy, place in (("key", 4.0, (1.0, -1.2, 1.6)), ("fill", 1.2, (-1.4, -0.6, 0.8)), ("rim", 2.5, (-0.4, 1.5, 1.4))):
        bpy.ops.object.light_add(type="AREA", location=middle + Vector(place) * size)
        light = bpy.context.object
        light.name = name
        light.data.energy = energy * 25 * size * size
        light.data.size = size
        light.rotation_euler = (middle - light.location).to_track_quat("-Z", "Y").to_euler()
    world = bpy.data.worlds.new("classroom")
    world.color = (0.02, 0.022, 0.025)
    scene.world = world


def grey(name, colour):
    material = bpy.data.materials.new(name)
    material.diffuse_color = colour
    material.use_nodes = True
    material.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = colour
    return material


def render(path):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = SAMPLES
    scene.render.resolution_x = PIXELS
    scene.render.resolution_y = PIXELS
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def main():
    args = sys.argv[sys.argv.index("--") + 1 :]
    model, picture = os.path.abspath(args[0]), os.path.abspath(args[1])
    empty_scene()
    runpy.run_path(model, run_name="__main__")
    things = meshes()
    if not things:
        raise SystemExit("model.py made nothing to see")
    low, high = bounds(things)
    stage(low, high)
    render(picture)


main()
