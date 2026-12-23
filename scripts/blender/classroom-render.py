# The classroom's renderer (step 168): runs a crew run's model.py in an empty scene, then shoots it the
# same way for every run (camera, lights, floor and size), so A and B differ only in the model itself.
# It also saves the object as object.glb next to the picture, for Keani to turn on the phone.
#
# Usage: blender --background --factory-startup --python classroom-render.py -- model.py render.png object.glb

import math
import os
import runpy
import sys

import bpy
from mathutils import Vector

PIXELS = 768
SAMPLES = 48
OBJECT_BYTES_AT_MOST = 25 * 1024 * 1024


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
    return floor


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


def plain_colours():
    # glTF only carries flat values and pictures. A colour made by nodes would come out white on the phone,
    # so it falls back to the average of the colours that feed it.
    for material in bpy.data.materials:
        if not material.use_nodes:
            continue
        links = material.node_tree.links
        for shader in [node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED"]:
            for name in ("Base Color", "Emission Color"):
                socket = shader.inputs.get(name)
                if socket is None or not socket.is_linked or feeds_from_picture(socket.links[0].from_node):
                    continue
                colours = colours_behind(socket.links[0].from_node)
                links.remove(socket.links[0])
                if colours:
                    socket.default_value = [sum(each[at] for each in colours) / len(colours) for at in range(3)] + [1]


def nodes_behind(node):
    seen, waiting = [], [node]
    while waiting:
        each = waiting.pop()
        if each in seen:
            continue
        seen.append(each)
        waiting += [link.from_node for socket in each.inputs for link in socket.links]
    return seen


def feeds_from_picture(node):
    return any(each.type == "TEX_IMAGE" for each in nodes_behind(node))


def colours_behind(node):
    colours = []
    for each in nodes_behind(node):
        if each.type == "VALTORGB":
            colours += [tuple(element.color)[:3] for element in each.color_ramp.elements]
        elif each.type == "RGB":
            colours.append(tuple(each.outputs[0].default_value)[:3])
        elif each.type in {"MIX", "MIX_RGB", "TEX_BRICK", "TEX_CHECKER"}:
            colours += [tuple(socket.default_value)[:3] for socket in each.inputs if socket.type == "RGBA" and not socket.is_linked and socket.enabled]
    return colours


def save_object(path, floor):
    bpy.data.objects.remove(floor, do_unlink=True)
    plain_colours()
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_renderable=True,
        export_draco_mesh_compression_enable=False,
        export_animations=False,
        export_cameras=False,
        export_lights=False,
        export_apply=True,
    )
    if os.path.getsize(path) > OBJECT_BYTES_AT_MOST:
        os.remove(path)
        print("classroom: the object is too heavy for a phone, so only its picture is kept")


def main():
    args = sys.argv[sys.argv.index("--") + 1 :]
    model, picture = os.path.abspath(args[0]), os.path.abspath(args[1])
    empty_scene()
    runpy.run_path(model, run_name="__main__")
    things = meshes()
    if not things:
        raise SystemExit("model.py made nothing to see")
    low, high = bounds(things)
    floor = stage(low, high)
    render(picture)
    # Last, so an object that won't save still leaves its picture.
    if len(args) > 2:
        save_object(os.path.abspath(args[2]), floor)


main()
