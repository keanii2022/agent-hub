"""Models one of the ring's approved objects from scratch, no Meshy needed (step 164).

blender --background --factory-startup --python-exit-code 1 --python scripts/blender/model-object.py -- <name> <out.glb>

Same conventions as clean-object.py: about 1 unit across at its widest, centred, base on the floor.
Blender is Z-up and each object faces -Y, which the GLB export turns into glTF's +Z (towards the stage camera).
"""

import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

TRIANGLE_LIMIT = 15_000
# Bevels in 3 steps of 30 degrees, so everything under this angle shades smooth and the bevels still catch light.
SMOOTH_ANGLE = math.radians(35)
SHARP_EDGE = math.radians(30)


def fail(message):
    print(f"model-object: {message}", file=sys.stderr)
    sys.exit(1)


# ---- Materials ----

def material(name, color, metallic=0.0, roughness=0.5, glow=None, glow_strength=0.0):
    made = bpy.data.materials.new(name)
    shader = next(node for node in made.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = (*color, 1.0)
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Roughness"].default_value = roughness
    if glow is not None:
        shader.inputs["Emission Color"].default_value = (*glow, 1.0)
        shader.inputs["Emission Strength"].default_value = glow_strength
    return made


# ---- Shapes: each is built in its own bmesh, bevelled, then poured into the model ----

class Model:
    def __init__(self, name):
        self.name = name
        self.shape = bmesh.new()
        self.materials = []
        self.scratch = bpy.data.meshes.new("scratch")

    def slot(self, made):
        if made not in self.materials:
            self.materials.append(made)
        return self.materials.index(made)

    def add(self, part, made, bevel=0.0, place=None, inner=None):
        """inner: (faces of the part, material) for faces that take a second material."""
        index = self.slot(made)
        for face in part.faces:
            face.material_index = index
        if inner is not None:
            inner_index = self.slot(inner[1])
            for face in inner[0]:
                face.material_index = inner_index
        if bevel > 0:
            bmesh.ops.recalc_face_normals(part, faces=part.faces)
            part.normal_update()
            # Bevel faces take the part's main material; left alone they fall back to the model's first one.
            sharp = [edge for edge in part.edges if edge.is_manifold and edge.calc_face_angle(0) > SHARP_EDGE]
            bevelled = bmesh.ops.bevel(part, geom=sharp, offset=bevel, segments=3, profile=0.5, affect="EDGES", clamp_overlap=True)
            for face in bevelled["faces"]:
                face.material_index = index
        if place is not None:
            bmesh.ops.transform(part, matrix=place, verts=part.verts)
        bmesh.ops.recalc_face_normals(part, faces=part.faces)
        part.to_mesh(self.scratch)
        part.free()
        self.shape.from_mesh(self.scratch)

    def finish(self):
        mesh = bpy.data.meshes.new(self.name)
        self.shape.to_mesh(mesh)
        self.shape.free()
        bpy.data.meshes.remove(self.scratch)
        for made in self.materials:
            mesh.materials.append(made)
        stand_on_floor(mesh)
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
        mesh.set_sharp_from_angle(angle=SMOOTH_ANGLE)
        solid = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(solid)
        return solid


def box(size, at=(0, 0, 0)):
    part = bmesh.new()
    bmesh.ops.create_cube(part, size=1.0)
    bmesh.ops.scale(part, vec=Vector(size), verts=part.verts)
    bmesh.ops.translate(part, vec=Vector(at), verts=part.verts)
    return part


def cylinder(radius, height, at=(0, 0, 0), segments=32, top_radius=None):
    """Upright, with its base at `at`."""
    part = bmesh.new()
    bmesh.ops.create_cone(part, cap_ends=True, cap_tris=False, segments=segments, radius1=radius, radius2=radius if top_radius is None else top_radius, depth=height)
    bmesh.ops.translate(part, vec=Vector(at) + Vector((0, 0, height / 2)), verts=part.verts)
    return part


def prism(outline, front_y, back_y):
    """An outline in the XZ plane pushed back from front_y to back_y."""
    part = bmesh.new()
    front = [part.verts.new((x, front_y, z)) for x, z in outline]
    back = [part.verts.new((x, back_y, z)) for x, z in outline]
    part.faces.new(front)
    part.faces.new(list(reversed(back)))
    for number in range(len(outline)):
        following = (number + 1) % len(outline)
        part.faces.new((front[number], back[number], back[following], front[following]))
    return part


def turn_about(pivot, angle, axis):
    pivot = Vector(pivot)
    return Matrix.Translation(pivot) @ Matrix.Rotation(angle, 4, axis) @ Matrix.Translation(-pivot)


def stand_on_floor(mesh):
    corners = [vert.co for vert in mesh.vertices]
    low = [min(corner[axis] for corner in corners) for axis in range(3)]
    high = [max(corner[axis] for corner in corners) for axis in range(3)]
    fit = 1.0 / (max(high[axis] - low[axis] for axis in range(3)) or 1.0)
    middle_x = (low[0] + high[0]) / 2
    middle_y = (low[1] + high[1]) / 2
    for vert in mesh.vertices:
        vert.co.x = (vert.co.x - middle_x) * fit
        vert.co.y = (vert.co.y - middle_y) * fit
        vert.co.z = (vert.co.z - low[2]) * fit
    mesh.update()


# ---- The four objects ----

def hall():
    """A round meeting table with six chairs pulled up to it."""
    model = Model("hall")
    walnut = material("walnut", (0.09, 0.045, 0.022), roughness=0.42)
    steel = material("brushed steel", (0.55, 0.56, 0.58), metallic=1.0, roughness=0.32)
    fabric = material("charcoal fabric", (0.035, 0.04, 0.05), roughness=0.85)

    model.add(cylinder(1.0, 0.07, (0, 0, 0.72), segments=64), walnut, bevel=0.02)
    model.add(cylinder(0.11, 0.66, (0, 0, 0.06)), steel, bevel=0.01)
    model.add(cylinder(0.48, 0.06, (0, 0, 0), segments=48, top_radius=0.4), steel, bevel=0.012)

    for seat in range(6):
        turn = Matrix.Rotation(math.radians(30 + seat * 60), 4, "Z")
        reach = 1.28
        model.add(box((0.46, 0.44, 0.07), (0, -reach, 0.46)), fabric, bevel=0.025, place=turn)
        back = box((0.46, 0.06, 0.42), (0, -reach - 0.21, 0.73))
        model.add(back, fabric, bevel=0.025, place=turn @ turn_about((0, -reach - 0.21, 0.52), math.radians(-10), "X"))
        model.add(cylinder(0.028, 0.4, (0, -reach, 0.04), segments=16), steel, place=turn)
        model.add(cylinder(0.21, 0.035, (0, -reach, 0), segments=32, top_radius=0.18), steel, bevel=0.008, place=turn)
    return model


def boxcutter():
    """A cardboard box, taped shut on one side, its front flap slit and lifted slightly."""
    model = Model("boxcutter")
    cardboard = material("cardboard", (0.45, 0.24, 0.085), roughness=0.9)
    inside = material("cardboard inside", (0.2, 0.12, 0.06), roughness=0.95)
    tape = material("packing tape", (0.62, 0.45, 0.24), roughness=0.3)

    width, depth, height, wall = 1.0, 0.72, 0.66, 0.022
    edge = 0.005
    model.add(box((width, wall, height), (0, -depth / 2 + wall / 2, height / 2)), cardboard, bevel=edge)
    model.add(box((width, wall, height), (0, depth / 2 - wall / 2, height / 2)), cardboard, bevel=edge)
    for side in (-1, 1):
        model.add(box((wall, depth - 2 * wall, height), (side * (width / 2 - wall / 2), 0, height / 2)), cardboard, bevel=edge)
    model.add(box((width - 2 * wall, depth - 2 * wall, wall), (0, 0, wall / 2)), inside)
    # A dark floor and walls just inside, so the gap under the open flap reads as a hollow box.
    model.add(box((width - 2 * wall - 0.004, depth - 2 * wall - 0.004, 0.002), (0, 0, wall + 0.001)), inside)

    # Side flaps lie flat underneath; the two long flaps meet in the middle on top of them.
    flap_reach = depth / 2
    for side in (-1, 1):
        lift = turn_about((side * (width / 2 - wall / 2), 0, height), math.radians(side * -6), "Y")
        model.add(box((flap_reach, depth - 0.01, wall), (side * (width / 2 - flap_reach / 2), 0, height + wall / 2)), cardboard, bevel=edge, place=lift)
    model.add(box((width, flap_reach, wall), (0, -depth / 4, height + wall * 1.5)), cardboard, bevel=edge)
    back_flap = box((width, flap_reach, wall), (0, depth / 4, height + wall * 1.5))
    open_flap = turn_about((0, depth / 2, height + wall), math.radians(-30), "X")
    model.add(back_flap, cardboard, bevel=edge, place=open_flap)

    # Tape still across the closed flap and down both walls; a cut stub of it left on the lifted flap.
    tape_width, tape_top = 0.11, height + wall * 2 + 0.0015
    model.add(box((tape_width, flap_reach * 0.98, 0.003), (0, -depth / 4, tape_top)), tape)
    model.add(box((tape_width, 0.06, 0.003), (0, 0.032, tape_top)), tape, place=open_flap)
    for side in (-1, 1):
        model.add(box((tape_width, 0.003, 0.2), (0, side * (depth / 2 + 0.0015), tape_top - 0.1)), tape)
    return model


def money_crew():
    """A small heavy steel safe, door cracked open on its hinge, warm light and gold inside."""
    model = Model("money-crew")
    steel = material("safe steel", (0.3, 0.32, 0.34), metallic=1.0, roughness=0.38)
    dark_steel = material("dark steel", (0.07, 0.075, 0.08), metallic=1.0, roughness=0.45)
    brass = material("brass", (0.85, 0.62, 0.3), metallic=1.0, roughness=0.3)
    glow = material("warm light", (0.9, 0.45, 0.12), roughness=0.6, glow=(1.0, 0.42, 0.08), glow_strength=1.2)
    gold = material("gold", (1.0, 0.7, 0.28), metallic=1.0, roughness=0.35)

    width, depth, height, wall, lift = 0.78, 0.72, 0.86, 0.09, 0.05
    front_y = -depth / 2

    body = box((width, depth, height), (0, 0, lift + height / 2))
    opening = next(face for face in body.faces if face.normal.y < -0.9)
    bmesh.ops.inset_individual(body, faces=[opening], thickness=wall, depth=0, use_even_offset=True)
    pushed = bmesh.ops.extrude_face_region(body, geom=[opening])
    pushed_verts = [each for each in pushed["geom"] if isinstance(each, bmesh.types.BMVert)]
    bmesh.ops.translate(body, vec=(0, depth - wall, 0), verts=pushed_verts)
    # Extruding leaves the old face behind, which would seal the front shut.
    bmesh.ops.delete(body, geom=[opening], context="FACES_ONLY")
    cavity = [face for face in body.faces if face.calc_center_median().y > front_y + 0.01 and all(abs(vert.co.x) < width / 2 - 0.01 for vert in face.verts)]
    model.add(body, steel, bevel=0.018, inner=(cavity, glow))

    for side in (-1, 1):
        for back in (-1, 1):
            model.add(box((0.09, 0.09, lift), (side * (width / 2 - 0.07), back * (depth / 2 - 0.07), lift / 2)), dark_steel, bevel=0.01)

    floor_z = lift + wall
    for row, (x, z) in enumerate(((-0.11, 0), (0.11, 0), (0, 1))):
        bar = prism(((-0.1, 0), (0.1, 0), (0.075, 0.07), (-0.075, 0.07)), -0.2, 0.12)
        model.add(bar, gold, bevel=0.006, place=Matrix.Translation((x, 0.02 + row * 0.01, floor_z + z * 0.07)))

    door_thickness = 0.07
    door = box((width - 0.03, door_thickness, height - 0.03), (0, front_y - door_thickness / 2, lift + height / 2))
    hinge = (width / 2 - 0.02, front_y - door_thickness / 2, 0)
    swing = turn_about(hinge, math.radians(40), "Z")
    model.add(door, steel, bevel=0.02, place=swing)
    face_y = front_y - door_thickness
    middle = lift + height / 2
    dial = cylinder(0.1, 0.03, (0, 0, 0), segments=48)
    model.add(dial, brass, bevel=0.008, place=swing @ Matrix.Translation((-0.08, face_y, middle + 0.12)) @ Matrix.Rotation(math.radians(90), 4, "X"))
    model.add(cylinder(0.035, 0.045, (0, 0, 0), segments=24), dark_steel, bevel=0.006, place=swing @ Matrix.Translation((-0.08, face_y - 0.03, middle + 0.12)) @ Matrix.Rotation(math.radians(90), 4, "X"))
    handle_at = Matrix.Translation((-0.08, face_y, middle - 0.15)) @ Matrix.Rotation(math.radians(90), 4, "X")
    model.add(cylinder(0.04, 0.05, (0, 0, 0), segments=24), brass, bevel=0.006, place=swing @ handle_at)
    for spoke in range(3):
        aim = Matrix.Rotation(math.radians(90 + spoke * 120), 4, "Z") @ Matrix.Rotation(math.radians(90), 4, "Y")
        model.add(cylinder(0.012, 0.13, (0, 0, 0), segments=12), brass, place=swing @ handle_at @ Matrix.Translation((0, 0, 0.035)) @ aim)
        tip = Matrix.Rotation(math.radians(90 + spoke * 120), 4, "Z") @ Matrix.Translation((0.13, 0, 0.035))
        model.add(cylinder(0.024, 0.03, (0, 0, -0.015), segments=16), brass, bevel=0.008, place=swing @ handle_at @ tip)
    for z in (lift + 0.18, lift + height - 0.18):
        model.add(cylinder(0.022, 0.12, (width / 2 - 0.005, front_y - 0.03, z - 0.06), segments=16), dark_steel, bevel=0.005)
    return model


def clip(outline, low, high):
    """Cuts an XZ outline to low <= x <= high (Sutherland-Hodgman, one edge at a time)."""
    for keep, bound in ((lambda x: x >= low, low), (lambda x: x <= high, high)):
        kept = []
        for number, point in enumerate(outline):
            before = outline[number - 1]
            if keep(point[0]):
                if not keep(before[0]):
                    kept.append(crossing(before, point, bound))
                kept.append(point)
            elif keep(before[0]):
                kept.append(crossing(before, point, bound))
        outline = kept
    return outline


def crossing(start, end, x):
    share = (x - start[0]) / (end[0] - start[0])
    return (x, start[1] + (end[1] - start[1]) * share)


def striped_stick(model, length, tall, thick, at_z, place, white, black):
    """One clapper stick: slanted black and white stripes, cut square at both ends."""
    stripe, slant = 0.12, 0.09
    left, right = -length / 2, length / 2
    start = left - slant - stripe
    number = 0
    while start < right:
        outline = clip([(start, 0), (start + stripe, 0), (start + stripe + slant, tall), (start + slant, tall)], left, right)
        if len(outline) >= 3:
            shifted = [(x, z + at_z) for x, z in outline]
            model.add(prism(shifted, -thick / 2, thick / 2), white if number % 2 == 0 else black, place=place)
        start += stripe
        number += 1


def content_pipeline():
    """A film clapperboard standing up, its top stick snapped open."""
    model = Model("content-pipeline")
    slate = material("slate", (0.025, 0.027, 0.03), roughness=0.55)
    chalk = material("chalk white", (0.82, 0.82, 0.8), roughness=0.6)
    steel = material("hinge steel", (0.6, 0.6, 0.62), metallic=1.0, roughness=0.3)

    width, board_height, thick, stick = 1.0, 0.72, 0.045, 0.12
    model.add(box((width, thick, board_height), (0, 0, board_height / 2)), slate, bevel=0.01)

    # Chalk lines splitting the slate into its fields (production, scene, take, roll).
    line, raised = 0.012, -thick / 2 - 0.002
    for z in (0.5, 0.3):
        model.add(box((width - 0.08, 0.004, line), (0, raised, z)), chalk)
    for x, low, high in ((-0.17, 0.3, 0.5), (0.17, 0.3, 0.5), (0.0, 0.04, 0.3)):
        model.add(box((line, 0.004, high - low), (x, raised, (low + high) / 2)), chalk)

    gap = 0.012
    striped_stick(model, width, stick, thick, board_height + gap, None, chalk, slate)
    hinge_x, hinge_z = -width / 2 + 0.035, board_height + gap + stick
    snap = turn_about((hinge_x, 0, hinge_z), math.radians(-20), "Y")
    striped_stick(model, width, stick, thick, board_height + gap + stick + gap, snap, chalk, slate)
    model.add(cylinder(0.03, thick + 0.03, (0, 0, -(thick + 0.03) / 2), segments=24), steel, bevel=0.005, place=Matrix.Translation((hinge_x, 0, hinge_z + gap / 2)) @ Matrix.Rotation(math.radians(90), 4, "X"))
    return model


MODELS = {"hall": hall, "boxcutter": boxcutter, "money-crew": money_crew, "content-pipeline": content_pipeline}


def triangles_of(solid):
    return sum(len(face.vertices) - 2 for face in solid.data.polygons)


def main():
    arguments = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if len(arguments) != 2:
        fail("usage: -- <name> <out.glb>")
    name, out = arguments
    if name not in MODELS:
        fail(f"no model for {name}; it knows {', '.join(MODELS)}")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    solid = MODELS[name]().finish()
    triangles = triangles_of(solid)
    if triangles > TRIANGLE_LIMIT:
        fail(f"{name} came out at {triangles} triangles, over the {TRIANGLE_LIMIT} limit")
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format="GLB",
        export_draco_mesh_compression_enable=False,
        export_animations=False,
        export_cameras=False,
        export_lights=False,
        export_apply=True,
    )
    print(f"model-object: {name} has {triangles} triangles, {os.path.getsize(out) / 1024:.0f} KB")


main()
