"""Cleans a Meshy GLB for the 3D home's ring (step 151).

blender --background --factory-startup --python-exit-code 1 --python scripts/blender/clean-object.py -- raw.glb clean.glb
"""

import os
import sys

import bmesh
import bpy

TARGET_TRIANGLES = 25_000
TEXTURE_EDGE = 1024
MIN_ROUGHNESS = 0.55
SIZE_LIMIT_BYTES = 3 * 1024 * 1024


def fail(message):
    print(f"clean-object: {message}", file=sys.stderr)
    sys.exit(1)


def one_mesh():
    meshes = [each for each in bpy.context.scene.objects if each.type == "MESH"]
    if not meshes:
        fail("the GLB has no mesh in it")
    for each in bpy.context.scene.objects:
        each.select_set(each.type == "MESH")
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    if len(meshes) > 1:
        bpy.ops.object.join()
    solid = bpy.context.view_layer.objects.active
    for each in list(bpy.context.scene.objects):
        if each is not solid:
            bpy.data.objects.remove(each, do_unlink=True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return solid


def weld_and_tidy(solid):
    mesh = solid.data
    biggest = max(solid.dimensions) or 1.0
    shape = bmesh.new()
    shape.from_mesh(mesh)
    # Meshy splits its mesh along UV seams; welding by a hair of the model's size joins the pieces back into solid surfaces.
    bmesh.ops.remove_doubles(shape, verts=shape.verts, dist=biggest * 1e-5)
    bmesh.ops.delete(shape, geom=[edge for edge in shape.edges if not edge.link_faces], context="EDGES")
    bmesh.ops.delete(shape, geom=[vert for vert in shape.verts if not vert.link_faces], context="VERTS")
    shape.to_mesh(mesh)
    shape.free()


def triangles_of(solid):
    return sum(len(face.vertices) - 2 for face in solid.data.polygons)


def decimate(solid):
    triangles = triangles_of(solid)
    if triangles <= TARGET_TRIANGLES:
        return
    shrink = solid.modifiers.new("decimate", "DECIMATE")
    shrink.ratio = TARGET_TRIANGLES / triangles
    shrink.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=shrink.name)


def recalc_normals(solid):
    mesh = solid.data
    if mesh.has_custom_normals:
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    shape = bmesh.new()
    shape.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(shape, faces=shape.faces)
    shape.to_mesh(mesh)
    shape.free()
    mesh.update()


def stand_on_floor(solid):
    corners = [vert.co for vert in solid.data.vertices]
    low = [min(corner[axis] for corner in corners) for axis in range(3)]
    high = [max(corner[axis] for corner in corners) for axis in range(3)]
    biggest = max(high[axis] - low[axis] for axis in range(3)) or 1.0
    fit = 1.0 / biggest
    middle_x = (low[0] + high[0]) / 2
    middle_y = (low[1] + high[1]) / 2
    # Blender is Z-up; the GLB export turns Z into glTF's Y, so the floor here is the floor on the stage.
    for vert in solid.data.vertices:
        vert.co.x = (vert.co.x - middle_x) * fit
        vert.co.y = (vert.co.y - middle_y) * fit
        vert.co.z = (vert.co.z - low[2]) * fit
    solid.data.update()


def image_behind(socket):
    """The image feeding a socket straight or through a Separate Color node, with the channel it reads (None = all)."""
    if not socket.is_linked:
        return None, None
    link = socket.links[0]
    node = link.from_node
    if node.type == "TEX_IMAGE":
        return node.image, None
    if node.type in ("SEPARATE_COLOR", "SEPRGB") and node.inputs[0].is_linked:
        source = node.inputs[0].links[0].from_node
        if source.type == "TEX_IMAGE":
            return source.image, list(node.outputs).index(link.from_socket)
    return None, None


def raise_pixels(image, channel, floor_value):
    pixels = list(image.pixels)
    channels = [channel] if channel is not None else [0, 1, 2]
    for start in range(0, len(pixels), image.channels):
        for each in channels:
            if pixels[start + each] < floor_value:
                pixels[start + each] = floor_value
    image.pixels[:] = pixels
    image.update()


def matte_premium(solid):
    raised = set()
    for slot in solid.material_slots:
        material = slot.material
        if material is None or material.node_tree is None:
            continue
        for node in material.node_tree.nodes:
            if node.type != "BSDF_PRINCIPLED":
                continue
            roughness = node.inputs["Roughness"]
            image, channel = image_behind(roughness)
            if image is not None and (image.name, channel) not in raised:
                # One 8-bit step over, so saving the texture can't round it back under the floor.
                raise_pixels(image, channel, MIN_ROUGHNESS + 1 / 255)
                raised.add((image.name, channel))
            elif not roughness.is_linked:
                roughness.default_value = max(roughness.default_value, MIN_ROUGHNESS)
            emission = node.inputs["Emission Color"]
            for link in list(emission.links):
                material.node_tree.links.remove(link)
            emission.default_value = (0, 0, 0, 1)
            node.inputs["Emission Strength"].default_value = 0.0


def shrink_textures():
    for image in bpy.data.images:
        width, height = image.size
        if max(width, height) > TEXTURE_EDGE:
            fit = TEXTURE_EDGE / max(width, height)
            image.scale(max(1, round(width * fit)), max(1, round(height * fit)))


def export(out, image_format):
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format="GLB",
        export_image_format=image_format,
        export_draco_mesh_compression_enable=False,
        export_animations=False,
        export_cameras=False,
        export_lights=False,
        export_apply=True,
    )


def main():
    arguments = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if len(arguments) != 2:
        fail("usage: -- <raw.glb> <clean.glb>")
    raw, out = arguments
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=raw)
    solid = one_mesh()
    weld_and_tidy(solid)
    decimate(solid)
    recalc_normals(solid)
    stand_on_floor(solid)
    matte_premium(solid)
    shrink_textures()
    export(out, "AUTO")
    if os.path.getsize(out) > SIZE_LIMIT_BYTES:
        export(out, "JPEG")
    size = os.path.getsize(out)
    print(f"clean-object: {triangles_of(solid)} triangles, {size / 1024 / 1024:.2f} MB")
    if size > SIZE_LIMIT_BYTES:
        print("clean-object: still over 3 MB after JPEG textures", file=sys.stderr)


main()
