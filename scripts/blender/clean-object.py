"""Cleans a Meshy GLB for the 3D home's ring (step 151) or an agent's body (step 152).

blender --background --factory-startup --python-exit-code 1 --python scripts/blender/clean-object.py -- raw.glb clean.glb [--body]
"""

import os
import sys

import bmesh
import bpy

TARGET_TRIANGLES = 25_000
TEXTURE_EDGE = 1024
MIN_ROUGHNESS = 0.55
SIZE_LIMIT_BYTES = 3 * 1024 * 1024
BODY_TRIANGLES = 30_000
BODY_HEIGHT = 1.7
# Small parts (a hand, a prop) keep at least this many triangles, so decimating can't crush them into a blob.
MIN_PART_TRIANGLES = 300
CRUMB_SHARE = 0.002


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


def decimate(solid, ratio):
    if ratio >= 1:
        return
    bpy.context.view_layer.objects.active = solid
    shrink = solid.modifiers.new("decimate", "DECIMATE")
    shrink.ratio = ratio
    shrink.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=shrink.name)


def cut_into_parts(solid):
    """Each loose shell (head, arm, leg, prop) becomes its own stiff object, so nothing melts into its neighbour."""
    bpy.context.view_layer.objects.active = solid
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.separate(type="LOOSE")
    bpy.ops.object.mode_set(mode="OBJECT")
    parts = sorted((each for each in bpy.context.scene.objects if each.type == "MESH"), key=triangles_of, reverse=True)
    total = sum(triangles_of(part) for part in parts)
    crumbs = [part for part in parts[1:] if triangles_of(part) < total * CRUMB_SHARE]
    parts = [part for part in parts if part not in crumbs]
    for crumb in crumbs:
        bpy.data.objects.remove(crumb, do_unlink=True)
    for number, part in enumerate(parts, start=1):
        part.name = f"part-{number}"
    return parts


def decimate_parts(parts):
    total = sum(triangles_of(part) for part in parts)
    if total <= BODY_TRIANGLES:
        return
    share = BODY_TRIANGLES / total
    for part in parts:
        triangles = triangles_of(part)
        decimate(part, max(share, MIN_PART_TRIANGLES / max(triangles, 1)))


def recalc_normals(solid):
    bpy.context.view_layer.objects.active = solid
    mesh = solid.data
    if mesh.has_custom_normals:
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    shape = bmesh.new()
    shape.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(shape, faces=shape.faces)
    shape.to_mesh(mesh)
    shape.free()
    mesh.update()


def stand_parts_on_floor(parts):
    corners = [part.matrix_world @ vert.co for part in parts for vert in part.data.vertices]
    low = [min(corner[axis] for corner in corners) for axis in range(3)]
    high = [max(corner[axis] for corner in corners) for axis in range(3)]
    fit = BODY_HEIGHT / ((high[2] - low[2]) or 1.0)
    middle_x = (low[0] + high[0]) / 2
    middle_y = (low[1] + high[1]) / 2
    for part in parts:
        for vert in part.data.vertices:
            vert.co.x = (vert.co.x - middle_x) * fit
            vert.co.y = (vert.co.y - middle_y) * fit
            vert.co.z = (vert.co.z - low[2]) * fit
        part.data.update()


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


def matte_premium(solids):
    raised = set()
    for slot in (slot for solid in solids for slot in solid.material_slots):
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
    body = "--body" in arguments
    files = [each for each in arguments if each != "--body"]
    if len(files) != 2:
        fail("usage: -- <raw.glb> <clean.glb> [--body]")
    raw, out = files
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=raw)
    solid = one_mesh()
    weld_and_tidy(solid)
    if body:
        solids = cut_into_parts(solid)
        decimate_parts(solids)
        for part in solids:
            recalc_normals(part)
        stand_parts_on_floor(solids)
    else:
        solids = [solid]
        decimate(solid, TARGET_TRIANGLES / max(triangles_of(solid), 1))
        recalc_normals(solid)
        stand_on_floor(solid)
    matte_premium(solids)
    shrink_textures()
    export(out, "AUTO")
    if os.path.getsize(out) > SIZE_LIMIT_BYTES:
        export(out, "JPEG")
    size = os.path.getsize(out)
    print(f"clean-object: {sum(triangles_of(each) for each in solids)} triangles in {len(solids)} parts, {size / 1024 / 1024:.2f} MB")
    if size > SIZE_LIMIT_BYTES:
        print("clean-object: still over 3 MB after JPEG textures", file=sys.stderr)


main()
