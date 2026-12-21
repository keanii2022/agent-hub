"""Models one of the ring's approved objects from scratch, no Meshy needed (steps 164-165).

blender --background --factory-startup --python-exit-code 1 --python scripts/blender/model-object.py -- <name> <out.glb>

Same conventions as clean-object.py: about 1 unit across at its widest, centred, base on the floor.
Blender is Z-up and each object faces -Y, which the GLB export turns into glTF's +Z (towards the stage camera).

Surfaces are painted with procedural nodes, which glTF can't carry, so they are baked in Cycles into
three shared textures (colour with baked contact shadow, roughness+metal, normal) and an emission map
where something glows. Printed marks and chalk are drawn flat in a throwaway scene and rendered to a mask.
"""

import math
import os
import shutil
import sys
import tempfile

import bmesh
import bpy
import numpy
from mathutils import Matrix, Vector

TRIANGLE_LIMIT = 20_000
# Baked at twice the size and averaged down, so fine patterns (flutes, brushing, chalk) don't shimmer.
BAKE_SIZE = 2048
TEXTURE_SIZE = 1024
# Bevels in 4 steps; everything under this angle shades smooth and the bevels still catch light.
SMOOTH_ANGLE = math.radians(35)
SHARP_EDGE = math.radians(30)
# How much the baked contact shadow darkens the colour (1 would be the full ambient occlusion).
SHADOW = 0.7

SCRATCH = tempfile.mkdtemp(prefix="model-object-")


def fail(message):
    print(f"model-object: {message}", file=sys.stderr)
    sys.exit(1)


# ---- Surfaces: a name plus a painter that wires procedural nodes, built once the model's size is known ----

class Surface:
    def __init__(self, name, paint, glass=False):
        self.name = name
        self.paint = paint
        self.glass = glass


class Painter:
    """Node helpers. `self.at` is the position in the model's own units, before it was fitted to 1 unit."""

    def __init__(self, made, fit, shift):
        self.tree = made.node_tree
        self.nodes = self.tree.nodes
        self.nodes.clear()
        self.output = self.node("ShaderNodeOutputMaterial")
        place = self.node("ShaderNodeMapping", Vector=self.node("ShaderNodeTexCoord").outputs["Object"], Location=shift, Scale=(1 / fit,) * 3)
        self.at = place.outputs[0]
        self.facing = self.node("ShaderNodeNewGeometry").outputs["Normal"]

    def node(self, kind, **inputs):
        made = self.nodes.new(kind)
        for key, value in inputs.items():
            self.put(made.inputs[key.replace("_", " ")], value)
        return made

    def put(self, socket, value):
        if isinstance(value, bpy.types.NodeSocket):
            self.tree.links.new(value, socket)
        else:
            socket.default_value = value

    def by_id(self, sockets, identifier):
        return next(socket for socket in sockets if socket.identifier == identifier)

    def math(self, operation, a, b=0.0, c=0.0):
        made = self.node("ShaderNodeMath")
        made.operation = operation
        for socket, value in zip(made.inputs, (a, b, c)):
            self.put(socket, value)
        return made.outputs[0]

    def span(self, value, low, high, to_low=0.0, to_high=1.0):
        """value mapped from low..high onto to_low..to_high, clamped."""
        made = self.node("ShaderNodeMapRange", Value=value)
        made.inputs[1].default_value, made.inputs[2].default_value = low, high
        made.inputs[3].default_value, made.inputs[4].default_value = to_low, to_high
        return made.outputs[0]

    def mix(self, factor, a, b):
        """Colours: a where factor is 0, b where it's 1."""
        made = self.nodes.new("ShaderNodeMix")
        made.data_type = "RGBA"
        self.put(self.by_id(made.inputs, "Factor_Float"), factor)
        self.put(self.by_id(made.inputs, "A_Color"), (*a, 1.0) if isinstance(a, tuple) else a)
        self.put(self.by_id(made.inputs, "B_Color"), (*b, 1.0) if isinstance(b, tuple) else b)
        return self.by_id(made.outputs, "Result_Color")

    def blend(self, factor, a, b):
        """Numbers: a where factor is 0, b where it's 1."""
        made = self.nodes.new("ShaderNodeMix")
        made.data_type = "FLOAT"
        self.put(self.by_id(made.inputs, "Factor_Float"), factor)
        self.put(self.by_id(made.inputs, "A_Float"), a)
        self.put(self.by_id(made.inputs, "B_Float"), b)
        return self.by_id(made.outputs, "Result_Float")

    def stretched(self, scale):
        made = self.node("ShaderNodeVectorMath", Vector=self.at)
        made.operation = "MULTIPLY"
        made.inputs[1].default_value = scale
        return made.outputs[0]

    def noise(self, scale, detail=4.0, roughness=0.55, stretch=None):
        made = self.node("ShaderNodeTexNoise", Vector=self.at if stretch is None else self.stretched(stretch), Scale=scale, Detail=detail, Roughness=roughness)
        return made.outputs["Fac"]

    def axis(self, socket, letter):
        return self.node("ShaderNodeSeparateXYZ", Vector=socket).outputs[letter]

    def bands(self, along, period):
        """Soft 0..1 stripes across a number that runs along the surface."""
        wave = self.math("SINE", self.math("MULTIPLY", along, 2 * math.pi / period))
        return self.math("MULTIPLY_ADD", wave, 0.5, 0.5)

    def edges(self, radius):
        """1 on the rounded edges, 0 on the flats: the bevel node's normal leans away from the face's there."""
        bevel = self.node("ShaderNodeBevel", Radius=radius)
        bevel.samples = 8
        lean = self.node("ShaderNodeVectorMath", Vector=bevel.outputs["Normal"])
        lean.operation = "DOT_PRODUCT"
        self.put(lean.inputs[1], self.facing)
        return self.span(lean.outputs["Value"], 0.998, 0.93)

    def lit_by(self, lamp, reach, colour):
        """Light from a point, baked: fades out over `reach` and only lands on faces turned toward it."""
        toward = self.node("ShaderNodeVectorMath", Vector=lamp)
        toward.operation = "SUBTRACT"
        self.put(toward.inputs[1], self.at)
        distance = self.node("ShaderNodeVectorMath", Vector=toward.outputs[0])
        distance.operation = "LENGTH"
        unit = self.node("ShaderNodeVectorMath", Vector=toward.outputs[0])
        unit.operation = "NORMALIZE"
        facing = self.node("ShaderNodeVectorMath", Vector=unit.outputs[0])
        facing.operation = "DOT_PRODUCT"
        self.put(facing.inputs[1], self.facing)
        fade = self.math("POWER", self.span(distance.outputs["Value"], reach, 0.0), 2.0)
        strength = self.math("MULTIPLY", fade, self.span(facing.outputs["Value"], 0.0, 1.0))
        return self.mix(strength, (0.0, 0.0, 0.0), colour)

    def decal(self, image, centre, size, toward_y=-1):
        """1 where a flat-drawn mask lands on faces looking along toward_y (the front, by default)."""
        across = self.math("DIVIDE", self.math("SUBTRACT", self.axis(self.at, "X"), centre[0] - size[0] / 2), size[0])
        up = self.math("DIVIDE", self.math("SUBTRACT", self.axis(self.at, "Z"), centre[1] - size[1] / 2), size[1])
        sample = self.node("ShaderNodeTexImage", Vector=self.node("ShaderNodeCombineXYZ", X=across, Y=up).outputs[0])
        sample.image = image
        sample.extension = "CLIP"
        facing = self.span(self.math("MULTIPLY", self.axis(self.facing, "Y"), toward_y), 0.6, 0.8)
        return self.math("MULTIPLY", self.node("ShaderNodeSeparateColor", Color=sample.outputs["Color"]).outputs["Red"], facing)


# ---- Painters, one per kind of surface. Each returns colour, roughness, metal, and optional height and glow ----

def kraft(marks=()):
    """Kraft cardboard: blotchy brown, faint vertical flutes showing through the liner, crushed edges, inked marks."""

    def paint(p):
        blotch = p.noise(2.6, detail=6)
        fibre = p.noise(140, detail=2, stretch=(1, 1, 0.25))
        upright = p.span(p.math("ABSOLUTE", p.axis(p.facing, "Z")), 0.6, 0.3)
        flutes = p.math("MULTIPLY", p.bands(p.math("ADD", p.axis(p.at, "X"), p.axis(p.at, "Y")), 0.026), upright)
        colour = p.mix(blotch, (0.21, 0.115, 0.05), (0.33, 0.19, 0.085))
        colour = p.mix(p.math("MULTIPLY", flutes, 0.07), colour, (0.17, 0.09, 0.04))
        colour = p.mix(p.math("MULTIPLY", fibre, 0.25), colour, (0.4, 0.25, 0.12))
        scuff = p.math("MULTIPLY", p.edges(0.012), p.span(p.noise(22), 0.4, 0.62))
        colour = p.mix(p.math("MULTIPLY", scuff, 0.6), colour, (0.44, 0.3, 0.16))
        roughness = p.math("ADD", 0.78, p.math("MULTIPLY", fibre, 0.15))
        for image, centre, size in marks:
            # Ink takes unevenly on kraft, so the print is a touch patchy.
            ink = p.math("MULTIPLY", p.decal(image, centre, size), p.span(p.noise(70, detail=3), 0.25, 0.55, 0.75, 1.0))
            colour = p.mix(ink, colour, (0.025, 0.02, 0.018))
            roughness = p.blend(ink, roughness, 0.6)
        height = p.math("ADD", p.math("MULTIPLY", flutes, 0.3), p.math("MULTIPLY", fibre, 0.5))
        return {"colour": colour, "roughness": roughness, "metal": 0.0, "height": (height, 0.0015)}

    return paint


def kraft_inside(p):
    fibre = p.noise(120, detail=2)
    colour = p.mix(p.noise(3, detail=5), (0.12, 0.065, 0.03), (0.2, 0.11, 0.05))
    return {"colour": p.mix(p.math("MULTIPLY", fibre, 0.2), colour, (0.26, 0.15, 0.07)), "roughness": 0.9, "metal": 0.0}


def corrugated_cut(p):
    """The cut edge of the board: pale liners with the wavy flute showing as light and dark bars between."""
    flute = p.bands(p.math("ADD", p.axis(p.at, "X"), p.axis(p.at, "Y")), 0.011)
    colour = p.mix(p.span(flute, 0.35, 0.65), (0.06, 0.035, 0.016), (0.36, 0.22, 0.1))
    return {"colour": colour, "roughness": 0.92, "metal": 0.0, "height": (flute, 0.002)}


def tape(p):
    wrinkle = p.noise(30, detail=3, stretch=(1, 0.12, 1))
    colour = p.mix(wrinkle, (0.42, 0.27, 0.11), (0.55, 0.38, 0.18))
    return {"colour": colour, "roughness": p.math("ADD", 0.16, p.math("MULTIPLY", wrinkle, 0.12)), "metal": 0.0, "height": (wrinkle, 0.0012)}


def brushed(base, bright, wear=1.0, gloss=0.3, spill=None, metal=1.0):
    """Brushed metal: fine horizontal grain, and edges worn back to bright bare metal in patches.
    spill: (lamp, reach, colour) bakes a lamp's light onto the faces turned toward it."""

    def paint(p):
        grain = p.noise(1.0, detail=3, stretch=(6, 6, 420))
        colour = p.mix(grain, tuple(channel * 0.82 for channel in base), tuple(channel * 1.18 for channel in base))
        worn = p.math("MULTIPLY", p.edges(0.014), p.span(p.noise(16, detail=4), 0.32, 0.6, 0.0, wear))
        colour = p.mix(worn, colour, bright)
        roughness = p.math("SUBTRACT", p.math("ADD", gloss, p.math("MULTIPLY", grain, 0.16)), p.math("MULTIPLY", worn, 0.14))
        painted = {"colour": colour, "roughness": roughness, "metal": metal, "height": (grain, 0.0006)}
        if spill is not None:
            painted["glow"] = (p.lit_by(*spill), 1.0)
        return painted

    return paint


def brass(p):
    tarnish = p.noise(9, detail=5)
    colour = p.mix(tarnish, (0.62, 0.38, 0.1), (0.9, 0.62, 0.22))
    colour = p.mix(p.edges(0.006), colour, (1.0, 0.82, 0.48))
    return {"colour": colour, "roughness": p.math("ADD", 0.12, p.math("MULTIPLY", tarnish, 0.1)), "metal": 1.0}


def gold(p):
    rub = p.noise(40, detail=2)
    # Deep and a touch rough, so the stage's reflections don't wash it out to pale yellow up close.
    return {"colour": p.mix(rub, (0.48, 0.25, 0.04), (0.66, 0.37, 0.07)), "roughness": p.math("ADD", 0.36, p.math("MULTIPLY", rub, 0.12)), "metal": 1.0}


def lining(top, bottom):
    """Dark felt inside the safe, washed in warm light that's strongest up by the lamp strip and fades down."""

    def paint(p):
        fibre = p.noise(220, detail=2)
        colour = p.mix(fibre, (0.025, 0.017, 0.014), (0.05, 0.034, 0.028))
        # Light pools in the top third, then the felt drops back to near black.
        wash = p.math("POWER", p.span(p.axis(p.at, "Z"), bottom, top), 1.4)
        glow = p.mix(p.math("ADD", 0.07, p.math("MULTIPLY", wash, 0.45)), (0, 0, 0), (1.0, 0.44, 0.12))
        return {"colour": colour, "roughness": 0.95, "metal": 0.0, "height": (fibre, 0.0008), "glow": (glow, 1.0)}

    return paint


def lamp(colour, strength):
    def paint(p):
        return {"colour": (0.8, 0.8, 0.8), "roughness": 0.4, "metal": 0.0, "glow": (colour, strength)}

    return paint


def banknotes(p):
    """A stack's long edge: many paper sheets, so fine pale lines on a dusty green-grey."""
    sheets = p.bands(p.axis(p.at, "Z"), 0.004)
    colour = p.mix(p.math("MULTIPLY", sheets, 0.5), (0.13, 0.17, 0.12), (0.3, 0.33, 0.26))
    return {"colour": colour, "roughness": 0.8, "metal": 0.0}


def paper_band(p):
    return {"colour": p.mix(p.noise(60), (0.55, 0.5, 0.4), (0.68, 0.63, 0.5)), "roughness": 0.7, "metal": 0.0}


def slate(chalk=None):
    """Matte black slate: faint smudges where chalk was wiped off, and grainy chalk where it's still on."""

    def paint(p):
        smudge = p.math("MULTIPLY", p.span(p.noise(3.2, detail=6, stretch=(1, 1, 0.6)), 0.5, 0.75), 0.6)
        colour = p.mix(smudge, (0.016, 0.017, 0.019), (0.07, 0.072, 0.075))
        roughness = p.math("ADD", 0.58, p.math("MULTIPLY", smudge, 0.2))
        if chalk is not None:
            image, centre, size = chalk
            grit = p.span(p.noise(260, detail=2), 0.3, 0.6, 0.55, 1.0)
            dusted = p.math("MULTIPLY", p.decal(image, centre, size), grit)
            colour = p.mix(dusted, colour, (0.72, 0.72, 0.7))
            roughness = p.blend(dusted, roughness, 0.9)
        return {"colour": colour, "roughness": roughness, "metal": 0.0, "height": (smudge, 0.0006)}

    return paint


def enamel(base, chip):
    """Painted stick stripes: a satin coat with the odd chip on the edges."""

    def paint(p):
        chipped = p.math("MULTIPLY", p.edges(0.006), p.span(p.noise(30), 0.5, 0.65))
        colour = p.mix(chipped, base, chip)
        return {"colour": colour, "roughness": p.blend(chipped, 0.34, 0.6), "metal": 0.0}

    return paint


def smoked_glass(radius):
    """Smoked glass with its depth baked in: dark at the centre, clearing toward the rim, and a soft diagonal
    highlight streak in the glow, so the top reads as glass from above whatever the stage reflects."""

    def paint(p):
        x, y = p.axis(p.at, "X"), p.axis(p.at, "Y")
        out = p.math("DIVIDE", p.math("SQRT", p.math("ADD", p.math("MULTIPLY", x, x), p.math("MULTIPLY", y, y))), radius)
        clearing = p.math("POWER", p.span(out, 0.15, 1.0), 1.8)
        colour = p.mix(clearing, (0.006, 0.008, 0.011), (0.06, 0.085, 0.1))
        on_top = p.span(p.axis(p.facing, "Z"), 0.5, 0.9)
        across = p.math("DIVIDE", p.math("SUBTRACT", x, y), radius * math.sqrt(2))
        wide = p.math("POWER", p.span(p.math("ABSOLUTE", p.math("SUBTRACT", across, 0.12)), 0.22, 0.0), 2.0)
        thin = p.math("POWER", p.span(p.math("ABSOLUTE", p.math("SUBTRACT", across, -0.16)), 0.045, 0.0), 2.0)
        streak = p.math("MULTIPLY", p.math("ADD", p.math("MULTIPLY", wide, 0.5), thin), p.span(out, 0.98, 0.6))
        sheen = p.math("ADD", p.math("MULTIPLY", streak, 0.16), p.math("MULTIPLY", clearing, 0.035))
        glow = p.mix(p.math("MULTIPLY", sheen, on_top), (0.0, 0.0, 0.0), (0.75, 0.88, 1.0))
        return {"colour": colour, "roughness": 0.05, "metal": 0.0, "glow": (glow, 1.0)}

    return paint


# ---- Shapes: each is built in its own bmesh, bevelled, then poured into the model ----

class Model:
    def __init__(self, name):
        self.name = name
        self.shape = bmesh.new()
        self.surfaces = []
        self.scratch = bpy.data.meshes.new("scratch")

    def slot(self, surface):
        if surface not in self.surfaces:
            self.surfaces.append(surface)
        return self.surfaces.index(surface)

    def add(self, part, surface, bevel=0.0, place=None, inner=None, segments=4):
        """inner: (faces of the part, surface) for faces that take a second surface."""
        index = self.slot(surface)
        for face in part.faces:
            face.material_index = index
        if inner is not None:
            inner_index = self.slot(inner[1])
            for face in inner[0]:
                face.material_index = inner_index
        if bevel > 0:
            bmesh.ops.recalc_face_normals(part, faces=part.faces)
            part.normal_update()
            # Bevel faces take the part's main surface; left alone they fall back to the model's first one.
            sharp = [edge for edge in part.edges if edge.is_manifold and edge.calc_face_angle(0) > SHARP_EDGE]
            bevelled = bmesh.ops.bevel(part, geom=sharp, offset=bevel, segments=segments, profile=0.5, affect="EDGES", clamp_overlap=True)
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
        fit, shift = stand_on_floor(mesh)
        for surface in self.surfaces:
            made = bpy.data.materials.new(surface.name)
            surface.painter = Painter(made, fit, shift)
            surface.painted = surface.paint(surface.painter)
            surface.material = made
            mesh.materials.append(made)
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


def cut_faces(part):
    """A board's thin sides: every face not looking along its thinnest axis."""
    low = [min(vert.co[axis] for vert in part.verts) for axis in range(3)]
    high = [max(vert.co[axis] for vert in part.verts) for axis in range(3)]
    thin = min(range(3), key=lambda axis: high[axis] - low[axis])
    part.normal_update()
    return [face for face in part.faces if abs(face.normal[thin]) < 0.5]


def cylinder(radius, height, at=(0, 0, 0), segments=32, top_radius=None):
    """Upright, with its base at `at`."""
    part = bmesh.new()
    bmesh.ops.create_cone(part, cap_ends=True, cap_tris=False, segments=segments, radius1=radius, radius2=radius if top_radius is None else top_radius, depth=height)
    bmesh.ops.translate(part, vec=Vector(at) + Vector((0, 0, height / 2)), verts=part.verts)
    return part


def lathe(profile, segments=64, closed=False):
    """A (radius, height) outline spun into a solid: from the axis and back to it, or a closed loop for a ring."""
    part = bmesh.new()
    points = [part.verts.new((radius, 0, height)) for radius, height in profile]
    chain = [part.edges.new((points[number], points[(number + 1) % len(points)])) for number in range(len(points) if closed else len(points) - 1)]
    bmesh.ops.spin(part, geom=points + chain, cent=(0, 0, 0), axis=(0, 0, 1), angle=2 * math.pi, steps=segments, use_merge=True)
    bmesh.ops.remove_doubles(part, verts=part.verts, dist=1e-5)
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


def facing_camera(at):
    """Stands a cylinder's axis along -Y, so its top looks at the camera."""
    return Matrix.Translation(at) @ Matrix.Rotation(math.radians(90), 4, "X")


def stand_on_floor(mesh):
    """Fits the mesh to 1 unit and centres it on the floor; returns the scale and offset so painters keep model units."""
    corners = [vert.co for vert in mesh.vertices]
    low = [min(corner[axis] for corner in corners) for axis in range(3)]
    high = [max(corner[axis] for corner in corners) for axis in range(3)]
    fit = 1.0 / (max(high[axis] - low[axis] for axis in range(3)) or 1.0)
    shift = Vector(((low[0] + high[0]) / 2, (low[1] + high[1]) / 2, low[2]))
    for vert in mesh.vertices:
        vert.co = (vert.co - shift) * fit
    mesh.update()
    return fit, shift


# ---- Flat masks: shapes and words laid out on a plane and rendered white on black ----

def polygon(outline, at=(0, 0)):
    shape = bmesh.new()
    shape.faces.new([shape.verts.new((x + at[0], y + at[1], 0)) for x, y in outline])
    return shape


def outline_ring(width, height, line, at=(0, 0)):
    """A rectangular frame `line` thick."""
    w, h = width / 2, height / 2
    return [polygon(points, at) for points in (
        ((-w, h - line), (w, h - line), (w, h), (-w, h)),
        ((-w, -h), (w, -h), (w, -h + line), (-w, -h + line)),
        ((-w, -h), (-w + line, -h), (-w + line, h), (-w, h)),
        ((w - line, -h), (w, -h), (w, h), (w - line, h)),
    )]


def mask(name, width, height, shapes, words, pixels=1024):
    """Renders flat shapes (bmeshes in a width x height plane centred on 0) and words to a white-on-black image."""
    stage = bpy.data.scenes.new(f"{name} mask")
    stage.render.engine = "BLENDER_WORKBENCH"
    stage.display.shading.light = "FLAT"
    stage.display.shading.color_type = "SINGLE"
    stage.display.shading.single_color = (1, 1, 1)
    stage.display_settings.display_device = "sRGB"
    stage.view_settings.view_transform = "Standard"
    stage.world = bpy.data.worlds.new(f"{name} dark")
    stage.world.color = (0, 0, 0)
    stage.render.resolution_x = pixels
    stage.render.resolution_y = round(pixels * height / width)
    stage.render.resolution_percentage = 100
    for number, shape in enumerate(shapes):
        flat = bpy.data.meshes.new(f"{name} shape {number}")
        shape.to_mesh(flat)
        shape.free()
        stage.collection.objects.link(bpy.data.objects.new(flat.name, flat))
    for text, (x, y), size in words:
        letters = bpy.data.curves.new(f"{name} {text}", "FONT")
        letters.body = text
        letters.size = size
        letters.align_x = "CENTER"
        letters.align_y = "CENTER"
        letters.space_character = 1.15
        holder = bpy.data.objects.new(letters.name, letters)
        holder.location = (x, y, 0)
        stage.collection.objects.link(holder)
    eye = bpy.data.objects.new(f"{name} eye", bpy.data.cameras.new(f"{name} eye"))
    eye.data.type = "ORTHO"
    eye.data.ortho_scale = max(width, height)
    eye.location = (0, 0, 2)
    stage.collection.objects.link(eye)
    stage.camera = eye
    path = os.path.join(SCRATCH, f"{name}.png")
    stage.render.filepath = path
    bpy.ops.render.render(write_still=True, scene=stage.name)
    image = bpy.data.images.load(path)
    image.colorspace_settings.name = "Non-Color"
    image.pack()
    bpy.data.scenes.remove(stage)
    return image


def arrow(at):
    return polygon(((-0.045, 0), (0.045, 0), (0.045, 0.3), (0.12, 0.3), (0, 0.48), (-0.12, 0.3), (-0.045, 0.3)), at)


def wine_glass(at):
    bowl = [(0.13 * math.sin(math.radians(angle)), 0.32 - 0.16 * math.cos(math.radians(angle))) for angle in range(10, 91, 10)]
    right = [(0.13, 0.0), (0.13, 0.025), (0.022, 0.05), (0.022, 0.16), *bowl, (0.13, 0.48)]
    left = [(-x, y) for x, y in reversed(right)]
    return polygon(right + left, at)


def handling_marks():
    """The usual box print: this-way-up arrows and a fragile glass in a ruled frame, one line of words under."""
    shapes = [arrow((-0.38, -0.05)), arrow((-0.14, -0.05)), polygon(((-0.5, -0.17), (0.02, -0.17), (0.02, -0.12), (-0.5, -0.12))), wine_glass((0.3, -0.05))]
    shapes += outline_ring(1.36, 0.86, 0.035, (0, 0.06))
    return mask("handling", 1.5, 1.0, shapes, [("HANDLE WITH CARE", (0, -0.27), 0.12)], pixels=768)


def slate_chalk(width, height, rows):
    """The slate's ruled fields with their printed names, in the board's own units."""
    line = 0.011
    shapes = [polygon(((-width / 2 + 0.04, z - line / 2 - height / 2), (width / 2 - 0.04, z - line / 2 - height / 2), (width / 2 - 0.04, z + line / 2 - height / 2), (-width / 2 + 0.04, z + line / 2 - height / 2))) for z in rows["lines"]]
    for x, low, high in rows["dividers"]:
        shapes.append(polygon(((x - line / 2, low - height / 2), (x + line / 2, low - height / 2), (x + line / 2, high - height / 2), (x - line / 2, high - height / 2))))
    words = [(text, (x, z - height / 2), size) for text, (x, z), size in rows["words"]]
    return mask("slate", width, height, shapes, words, pixels=1024)


# ---- The four objects ----

def plaster(p):
    """Matte lime plaster, a warm putty colour: soft blotches, fine grit, and a little grime rising off the plinth."""
    blotch = p.noise(4.5, detail=6)
    grit = p.noise(180, detail=2)
    colour = p.mix(blotch, (0.43, 0.37, 0.3), (0.53, 0.47, 0.39))
    grime = p.math("POWER", p.span(p.axis(p.at, "Z"), 0.2, 0.05), 1.5)
    colour = p.mix(p.math("MULTIPLY", grime, 0.55), colour, (0.2, 0.17, 0.13))
    colour = p.mix(p.math("MULTIPLY", grit, 0.12), colour, (0.62, 0.56, 0.47))
    return {"colour": colour, "roughness": p.math("ADD", 0.86, p.math("MULTIPLY", grit, 0.1)), "metal": 0.0, "height": (grit, 0.0009)}


def standing_seam(p):
    """A dark standing-seam metal roof: raised seams running down the slope, faintly mottled panels between."""
    seams = p.span(p.bands(p.axis(p.at, "X"), 0.05), 0.9, 1.0)
    mottle = p.noise(7, detail=5)
    colour = p.mix(mottle, (0.045, 0.048, 0.052), (0.075, 0.078, 0.082))
    colour = p.mix(p.math("MULTIPLY", seams, 0.7), colour, (0.15, 0.155, 0.16))
    return {"colour": colour, "roughness": p.math("ADD", 0.48, p.math("MULTIPLY", mottle, 0.12)), "metal": 0.35, "height": (seams, 0.0018)}


def timber(p):
    """Dark oiled wood for the frames, doors and posts."""
    grain = p.noise(40, detail=4, stretch=(0.3, 0.3, 6))
    colour = p.mix(grain, (0.06, 0.036, 0.022), (0.12, 0.074, 0.042))
    return {"colour": colour, "roughness": p.math("ADD", 0.5, p.math("MULTIPLY", grain, 0.15)), "metal": 0.0, "height": (grain, 0.0005)}


def stone(spill=None):
    """Warm cast stone for the plinth, porch and steps, about 0.7 of the wall's tone so the hall sits on something
    heavier than itself. spill: (lamp, reach, colour) from the open door."""

    def paint(p):
        speck = p.noise(90, detail=2)
        colour = p.mix(p.noise(9, detail=5), (0.28, 0.245, 0.2), (0.36, 0.32, 0.26))
        colour = p.mix(p.math("MULTIPLY", speck, 0.25), colour, (0.42, 0.38, 0.32))
        painted = {"colour": colour, "roughness": 0.85, "metal": 0.0, "height": (speck, 0.0006)}
        if spill is not None:
            painted["glow"] = (p.lit_by(*spill), 1.0)
        return painted

    return paint


def room_light(p):
    """Warm light seen through glass: a room lit by lamps, uneven, deeper at the edges."""
    warmth = p.noise(6, detail=3)
    # Deep amber and not too strong: the stage's tone mapping turns a bright warm light pale cream.
    return {"colour": (0.3, 0.16, 0.06), "roughness": 0.15, "metal": 0.0, "glow": (p.mix(warmth, (0.62, 0.22, 0.04), (0.85, 0.4, 0.1)), 1.1)}


def signboard(lettering):
    """A painted board, deep green with cream letters, the kind a village hall hangs over its door."""

    def paint(p):
        image, centre, size = lettering
        grain = p.noise(50, detail=3, stretch=(0.2, 1, 1))
        colour = p.mix(grain, (0.03, 0.07, 0.055), (0.05, 0.1, 0.08))
        letters = p.decal(image, centre, size)
        colour = p.mix(letters, colour, (0.78, 0.7, 0.55))
        return {"colour": colour, "roughness": p.blend(letters, 0.55, 0.7), "metal": 0.0}

    return paint


def window(model, frame, light, place, width=0.075, height=0.17, sill=0.0):
    """A tall lit window set into a wall that faces -Y at y = 0, base at z = sill: frame, cross bars, a sill."""
    middle = sill + height / 2
    model.add(box((width, 0.004, height), (0, 0.0015, middle)), light, place=place)
    edge = 0.012
    # The frame stands well proud of the wall, so it throws a little shadow onto the glow and the window has depth.
    for z in (sill - edge / 2, sill + height + edge / 2):
        model.add(box((width + 2 * edge, 0.03, edge), (0, -0.012, z)), frame, bevel=0.003, segments=1, place=place)
    for x in (-1, 1):
        model.add(box((edge, 0.03, height), (x * (width / 2 + edge / 2), -0.012, middle)), frame, bevel=0.003, segments=1, place=place)
    model.add(box((0.007, 0.012, height), (0, -0.004, middle)), frame, place=place)
    model.add(box((width, 0.012, 0.007), (0, -0.004, sill + height * 0.68)), frame, place=place)
    model.add(box((width + 0.045, 0.045, 0.014), (0, -0.018, sill - edge - 0.007)), frame, bevel=0.003, segments=1, place=place)


def gable(half, rise, front_y, back_y):
    """A triangle across x, peak at x = 0, pushed from front_y to back_y."""
    return prism(((-half, 0.0), (half, 0.0), (0.0, rise)), front_y, back_y)


def hall():
    """The community hall: a low plaster hall under a dark metal roof, a gabled porch with its door open on warm
    light, lit windows either side and a small lantern on the ridge, so it reads as a place that's on."""
    model = Model("hall")
    walls = Surface("plaster", plaster)
    roof = Surface("roof", standing_seam)
    wood = Surface("timber", timber)
    plinth = Surface("stone", stone())
    # Low warm light out of the open door, about 2700K, so the porch and steps catch it.
    door_spot = (0.0, -0.25, 0.1)
    porch_stone = Surface("porch stone", stone(spill=(door_spot, 0.45, (1.0, 0.6, 0.3))))
    light = Surface("room light", room_light)

    width, depth, wall = 1.0, 0.52, 0.36
    floor = 0.045
    eave = floor + wall
    pitch = math.radians(30)
    ridge = eave + depth / 2 * math.tan(pitch)
    front = -depth / 2

    model.add(box((width + 0.08, depth + 0.08, floor), (0, 0, floor / 2)), plinth, bevel=0.006, segments=2)
    model.add(box((width, depth, wall), (0, 0, floor + wall / 2)), walls, bevel=0.006, segments=2)
    # The attic: one triangular block over the walls, its ends the side gables.
    attic = gable(depth / 2, ridge - eave, -width / 2, width / 2)
    model.add(attic, walls, place=Matrix.Translation((0, 0, eave)) @ Matrix.Rotation(math.radians(90), 4, "Z") @ Matrix.Rotation(math.radians(180), 4, "Z"))

    # Two roof slopes overhanging the walls, and a cap along the ridge.
    run = depth / 2 + 0.055
    slope = run / math.cos(pitch)
    thick = 0.026
    for side in (-1, 1):
        middle_y = side * run / 2
        middle_z = ridge - (run / 2) * math.tan(pitch)
        place = Matrix.Translation((0, middle_y + side * math.sin(pitch) * thick / 2, middle_z + math.cos(pitch) * thick / 2)) @ Matrix.Rotation(-side * pitch, 4, "X")
        model.add(box((width + 0.1, slope, thick), (0, 0, 0)), roof, bevel=0.004, segments=2, place=place)
    model.add(box((width + 0.1, 0.05, 0.024), (0, 0, ridge + thick + 0.002)), roof, bevel=0.006, segments=2)

    # The lantern on the ridge: a plaster base, four posts round warm glass, a pyramid cap.
    base_top = ridge + 0.085
    model.add(box((0.13, 0.13, base_top - ridge + 0.03), (0, 0, (base_top + ridge - 0.03) / 2)), walls, bevel=0.004, segments=2)
    glass_top = base_top + 0.075
    model.add(box((0.085, 0.085, glass_top - base_top), (0, 0, (glass_top + base_top) / 2)), light)
    for x in (-1, 1):
        for y in (-1, 1):
            model.add(box((0.018, 0.018, glass_top - base_top), (x * 0.047, y * 0.047, (glass_top + base_top) / 2)), wood)
    model.add(box((0.12, 0.12, 0.014), (0, 0, glass_top + 0.007)), wood, bevel=0.003, segments=1)
    cap = cylinder(0.1, 0.075, (0, 0, glass_top + 0.014), segments=4, top_radius=0.0)
    model.add(cap, roof, place=Matrix.Rotation(math.radians(45), 4, "Z"))

    # The porch: a stone deck and steps, two posts, a beam and its own small gable facing out.
    porch_front = front - 0.15
    model.add(box((0.42, 0.17, floor), (0, front - 0.075, floor / 2)), porch_stone, bevel=0.005, segments=2)
    model.add(box((0.32, 0.05, floor / 2), (0, porch_front - 0.03, floor / 4)), porch_stone, bevel=0.004, segments=2)
    beam = eave - 0.02
    for x in (-1, 1):
        model.add(cylinder(0.016, beam - floor, (x * 0.165, porch_front + 0.03, floor), segments=16), wood)
    model.add(box((0.4, 0.03, 0.03), (0, porch_front + 0.03, beam + 0.015)), wood, bevel=0.003, segments=1)
    porch_pitch = math.radians(36)
    porch_half = 0.2
    porch_rise = porch_half * math.tan(porch_pitch)
    model.add(gable(porch_half, porch_rise, porch_front + 0.015, front + 0.05), walls, place=Matrix.Translation((0, 0, beam + 0.03)))
    porch_ridge = beam + 0.03 + porch_rise
    porch_run = porch_half + 0.035
    porch_slope = porch_run / math.cos(porch_pitch)
    porch_long = front + 0.12 - (porch_front - 0.01)
    for side in (-1, 1):
        middle_x = side * porch_run / 2
        middle_z = porch_ridge - (porch_run / 2) * math.tan(porch_pitch)
        place = Matrix.Translation((middle_x + side * math.sin(porch_pitch) * thick / 2, (porch_front - 0.01 + front + 0.12) / 2, middle_z + math.cos(porch_pitch) * thick / 2)) @ Matrix.Rotation(side * porch_pitch, 4, "Y")
        model.add(box((porch_slope, porch_long, thick), (0, 0, 0)), roof, bevel=0.004, segments=2, place=place)
    # The sign in the porch gable: what makes it the community hall and not a schoolhouse.
    sign_wide, sign_tall = 0.21, 0.056
    sign_z = beam + 0.03 + 0.012 + sign_tall / 2
    lettering = mask("hall sign", 1.0, 0.27, [], [("COMMUNITY HALL", (0, 0), 0.088)], pixels=768)
    board = Surface("sign", signboard((lettering, (0.0, sign_z), (sign_wide * 0.92, sign_wide * 0.92 * 0.27))))
    model.add(box((sign_wide, 0.012, sign_tall), (0, porch_front + 0.009, sign_z)), board, bevel=0.003, segments=1)
    model.add(box((sign_wide + 0.016, 0.008, sign_tall + 0.016), (0, porch_front + 0.017, sign_z)), wood, bevel=0.002, segments=1)

    # The door: warm light behind a frame, one leaf shut, the other swung out toward whoever's coming.
    door_wide, door_tall = 0.17, 0.22
    model.add(box((door_wide, 0.004, door_tall), (0, front + 0.0015, floor + door_tall / 2)), light)
    for x in (-1, 1):
        model.add(box((0.018, 0.02, door_tall + 0.018), (x * (door_wide / 2 + 0.009), front - 0.006, floor + (door_tall + 0.018) / 2)), wood, bevel=0.002, segments=1)
    model.add(box((door_wide + 0.036, 0.02, 0.018), (0, front - 0.006, floor + door_tall + 0.009)), wood, bevel=0.002, segments=1)
    leaf = door_wide / 2 - 0.002
    model.add(box((leaf, 0.014, door_tall - 0.004), (-leaf / 2 - 0.001, front - 0.008, floor + door_tall / 2)), wood, bevel=0.002, segments=1)
    hinge = (door_wide / 2, front - 0.008, 0)
    model.add(box((leaf, 0.014, door_tall - 0.004), (door_wide / 2 - leaf / 2, front - 0.008, floor + door_tall / 2)), wood, bevel=0.002, segments=1, place=turn_about(hinge, math.radians(62), "Z"))

    # A small lamp on the wall by the door.
    lamp_x, lamp_z = -0.135, floor + 0.2
    model.add(box((0.012, 0.03, 0.012), (lamp_x, front - 0.015, lamp_z + 0.035)), wood)
    model.add(box((0.034, 0.034, 0.012), (lamp_x, front - 0.035, lamp_z + 0.032)), wood, bevel=0.002, segments=1)
    model.add(box((0.026, 0.026, 0.045), (lamp_x, front - 0.035, lamp_z)), light)
    model.add(box((0.034, 0.034, 0.008), (lamp_x, front - 0.035, lamp_z - 0.026)), wood)

    # Lit windows: two either side of the porch, one on each end wall.
    for x in (-0.4, -0.28, 0.28, 0.4):
        window(model, wood, light, Matrix.Translation((x, front, 0)), sill=floor + 0.1)
    for side in (-1, 1):
        window(model, wood, light, Matrix.Translation((side * width / 2, 0, 0)) @ Matrix.Rotation(math.radians(-90 * side), 4, "Z"), sill=floor + 0.1)
    return model


def classroom():
    """The classroom: the hall's little sibling, a one-room schoolhouse with its gable to the street, a bell in an
    open cupola over the door, and a chalk board out front. Same plaster, roof and window light as the hall, so
    they read as one town; ridge turned the other way and steeper, so it never reads as a second hall. Its walls
    cover a bit over half the hall's ground and its cupola stops level with the hall's lantern, so the hall stays the hero."""
    model = Model("classroom")
    walls = Surface("plaster", plaster)
    roof = Surface("roof", standing_seam)
    wood = Surface("timber", timber)
    plinth = Surface("stone", stone())
    door_spot = (0.0, -0.4, 0.08)
    stoop_stone = Surface("stoop stone", stone(spill=(door_spot, 0.32, (1.0, 0.6, 0.3))))
    light = Surface("room light", room_light)
    bell_metal = Surface("bell", brass)

    # In the hall's units (its walls are 1.0 x 0.52), so a window or door is the same size on both buildings.
    width, depth, wall = 0.46, 0.62, 0.3
    floor = 0.045
    eave = floor + wall
    pitch = math.radians(40)
    ridge = eave + width / 2 * math.tan(pitch)
    front = -depth / 2

    model.add(box((width + 0.07, depth + 0.07, floor), (0, 0, floor / 2)), plinth, bevel=0.006, segments=2)
    model.add(box((width, depth, wall), (0, 0, floor + wall / 2)), walls, bevel=0.006, segments=2)
    # The attic, its front end the gable that faces the street.
    model.add(gable(width / 2, ridge - eave, front, -front), walls, place=Matrix.Translation((0, 0, eave)))

    # Two steep slopes running front to back, a cap on the ridge, and a dark board along each front edge.
    run = width / 2 + 0.05
    slope = run / math.cos(pitch)
    thick = 0.026
    long = depth + 0.1
    for side in (-1, 1):
        middle_x = side * run / 2
        middle_z = ridge - (run / 2) * math.tan(pitch)
        place = Matrix.Translation((middle_x + side * math.sin(pitch) * thick / 2, 0, middle_z + math.cos(pitch) * thick / 2)) @ Matrix.Rotation(side * pitch, 4, "Y")
        model.add(box((slope, long, thick), (0, 0, 0)), roof, bevel=0.004, segments=2, place=place)
        model.add(box((slope, 0.014, 0.05), (0, -long / 2 + 0.002, -0.012)), wood, bevel=0.003, segments=1, place=place)
    model.add(box((0.05, long - 0.03, 0.024), (0, 0.015, ridge + thick + 0.002)), roof, bevel=0.006, segments=2)

    # The bell cupola, straddling the ridge just behind the gable: a plaster base, an open frame with the bell
    # hanging in it, and a steep cap. Open, not glazed, so it never reads as the hall's lit lantern.
    cupola_y = front + 0.13
    base_top = ridge + 0.045
    model.add(box((0.12, 0.12, base_top - ridge + 0.07), (0, cupola_y, (base_top + ridge - 0.07) / 2)), walls, bevel=0.004, segments=2)
    model.add(box((0.135, 0.135, 0.012), (0, cupola_y, base_top + 0.006)), wood, bevel=0.003, segments=1)
    frame_top = base_top + 0.085
    for x in (-1, 1):
        for y in (-1, 1):
            model.add(box((0.016, 0.016, frame_top - base_top), (x * 0.052, cupola_y + y * 0.052, (frame_top + base_top) / 2)), wood)
    model.add(box((0.135, 0.135, 0.016), (0, cupola_y, frame_top + 0.008)), wood, bevel=0.003, segments=1)
    bell = lathe([(0.0, 0.05), (0.013, 0.049), (0.019, 0.036), (0.021, 0.016), (0.03, 0.002), (0.028, 0.0), (0.0, 0.004)], segments=32)
    model.add(bell, bell_metal, place=Matrix.Translation((0, cupola_y, frame_top - 0.068)))
    model.add(box((0.008, 0.008, 0.016), (0, cupola_y, frame_top - 0.01)), wood)
    model.add(cylinder(0.1, 0.11, (0, 0, 0), segments=4, top_radius=0.0), roof, place=Matrix.Translation((0, cupola_y, frame_top + 0.016)) @ Matrix.Rotation(math.radians(45), 4, "Z"))
    model.add(cylinder(0.006, 0.022, (0, cupola_y, frame_top + 0.12), segments=8), bell_metal)

    # A stone stoop and step up to the door, lit from inside.
    model.add(box((0.26, 0.12, floor), (0, front - 0.055, floor / 2)), stoop_stone, bevel=0.005, segments=2)
    model.add(box((0.2, 0.05, floor / 2), (0, front - 0.14, floor / 4)), stoop_stone, bevel=0.004, segments=2)

    # One door, centred, swung in on warm light, with a small hood on brackets over it.
    door_wide, door_tall = 0.11, 0.23
    model.add(box((door_wide, 0.004, door_tall), (0, front + 0.0015, floor + door_tall / 2)), light)
    for x in (-1, 1):
        model.add(box((0.018, 0.02, door_tall + 0.018), (x * (door_wide / 2 + 0.009), front - 0.006, floor + (door_tall + 0.018) / 2)), wood, bevel=0.002, segments=1)
    model.add(box((door_wide + 0.036, 0.02, 0.018), (0, front - 0.006, floor + door_tall + 0.009)), wood, bevel=0.002, segments=1)
    hinge = (-door_wide / 2, front + 0.004, 0)
    model.add(box((door_wide - 0.004, 0.014, door_tall - 0.004), (-door_wide / 2 + (door_wide - 0.004) / 2, front + 0.004, floor + door_tall / 2)), wood, bevel=0.002, segments=1, place=turn_about(hinge, math.radians(-70), "Z"))
    hood_z = floor + door_tall + 0.04
    model.add(box((door_wide + 0.09, 0.075, 0.014), (0, front - 0.035, hood_z)), roof, bevel=0.003, segments=1, place=turn_about((0, front, hood_z), math.radians(-12), "X"))
    for x in (-1, 1):
        model.add(box((0.012, 0.05, 0.012), (x * (door_wide / 2 + 0.03), front - 0.025, hood_z - 0.02)), wood)

    # A round window high in the gable, the schoolhouse's one bit of fuss.
    eye_z = eave + 0.085
    model.add(cylinder(0.04, 0.004, (0, 0, 0), segments=32), light, place=facing_camera(Vector((0, front + 0.0015, eye_z))))
    model.add(lathe([(0.04, -0.015), (0.054, -0.015), (0.054, 0.015), (0.04, 0.015)], segments=32, closed=True), wood, place=facing_camera(Vector((0, front - 0.006, eye_z))))
    model.add(box((0.006, 0.012, 0.08), (0, front - 0.004, eye_z)), wood)
    model.add(box((0.08, 0.012, 0.006), (0, front - 0.004, eye_z)), wood)

    # Lit windows: one each side of the door, three down each long wall.
    for x in (-0.16, 0.16):
        window(model, wood, light, Matrix.Translation((x, front, 0)), sill=floor + 0.1)
    for side in (-1, 1):
        for y in (-0.19, 0.0, 0.19):
            window(model, wood, light, Matrix.Translation((side * width / 2, y, 0)) @ Matrix.Rotation(math.radians(-90 * side), 4, "Z"), sill=floor + 0.1)

    # The chalk board out front: two slates leaned into an A, the front one chalked.
    board_wide, board_tall = 0.1, 0.13
    lean = math.radians(14)
    foot_y = front - 0.2
    board_x = 0.2
    centre_z = board_tall / 2 * math.cos(lean) + 0.004
    chalk = mask("class board", 1.0, 1.0, [polygon(((-0.3, -0.12), (0.3, -0.12), (0.3, -0.09), (-0.3, -0.09)))], [("CLASS", (0, 0.08), 0.26), ("is on", (0, -0.27), 0.17)], pixels=512)
    board = Surface("chalk board", slate((chalk, (board_x, centre_z), (board_wide * 0.85, board_wide * 0.85))))
    top = (board_x, foot_y + board_tall * math.sin(lean), board_tall * math.cos(lean) + 0.004)
    for side, surface in ((-1, board), (1, wood)):
        place = turn_about(top, side * lean, "X")
        model.add(box((board_wide, 0.008, board_tall), (board_x, top[1] + side * 0.004, top[2] - board_tall / 2)), surface, bevel=0.002, segments=1, place=place)
        for x in (-1, 1):
            model.add(box((0.01, 0.012, board_tall + 0.008), (board_x + x * (board_wide / 2 + 0.005), top[1] + side * 0.004, top[2] - board_tall / 2)), wood, bevel=0.002, segments=1, place=place)
    return model


def boxcutter():
    """A kraft shipping box, taped shut on the front flap, the back flap slit and lifted to show the dark inside."""
    model = Model("boxcutter")
    marks = handling_marks()
    width, depth, height, wall = 1.0, 0.7, 0.64, 0.028
    printed = (marks, (0.24, 0.42), (0.36, 0.24))
    cardboard = Surface("kraft", kraft((printed,)))
    inside = Surface("kraft inside", kraft_inside)
    cut = Surface("corrugated edge", corrugated_cut)
    sticky = Surface("packing tape", tape)

    edge = 0.007
    for y in (-1, 1):
        part = box((width, wall, height), (0, y * (depth / 2 - wall / 2), height / 2))
        model.add(part, cardboard, bevel=edge, inner=(cut_faces(part), cut))
    for side in (-1, 1):
        part = box((wall, depth - 2 * wall, height), (side * (width / 2 - wall / 2), 0, height / 2))
        model.add(part, cardboard, bevel=edge, inner=(cut_faces(part), cut))
    model.add(box((width - 2 * wall, depth - 2 * wall, wall), (0, 0, wall / 2)), inside)
    # Inner walls a hair inside the outer ones, so the gap under the lifted flap reads as a dark hollow.
    for y in (-1, 1):
        model.add(box((width - 2 * wall - 0.004, 0.002, height - wall), (0, y * (depth / 2 - wall - 0.001), height / 2 + wall / 2)), inside)
    for side in (-1, 1):
        model.add(box((0.002, depth - 2 * wall - 0.004, height - wall), (side * (width / 2 - wall - 0.001), 0, height / 2 + wall / 2)), inside)

    # Side flaps lie flat underneath; the two long flaps meet in the middle on top of them.
    flap_reach = depth / 2
    for side in (-1, 1):
        lift = turn_about((side * (width / 2 - wall / 2), 0, height), math.radians(side * -7), "Y")
        part = box((flap_reach, depth - 0.012, wall), (side * (width / 2 - flap_reach / 2), 0, height + wall / 2))
        model.add(part, cardboard, bevel=edge, place=lift, inner=(cut_faces(part), cut))
    front_flap = box((width, flap_reach - 0.004, wall), (0, -depth / 4, height + wall * 1.5))
    model.add(front_flap, cardboard, bevel=edge, inner=(cut_faces(front_flap), cut))
    back_flap = box((width, flap_reach - 0.004, wall), (0, depth / 4, height + wall * 1.5))
    open_flap = turn_about((0, depth / 2, height + wall), math.radians(-38), "X")
    model.add(back_flap, cardboard, bevel=edge, place=open_flap, inner=(cut_faces(back_flap), cut))

    # Tape across the closed flap and down the front wall; a cut stub of it left on the lifted flap and down the back.
    tape_width, tape_top = 0.12, height + wall * 2 + 0.0015
    model.add(box((tape_width, flap_reach * 0.97, 0.003), (0, -depth / 4 - 0.002, tape_top)), sticky, bevel=0.001, segments=1)
    model.add(box((tape_width, 0.05, 0.003), (0, 0.03, tape_top)), sticky, bevel=0.001, segments=1, place=open_flap)
    model.add(box((tape_width, 0.003, 0.2), (0, -(depth / 2 + 0.0015), tape_top - 0.1)), sticky, bevel=0.001, segments=1)
    model.add(box((tape_width, 0.003, 0.2), (0, depth / 2 + 0.0015, tape_top - 0.1)), sticky, bevel=0.001, segments=1)
    return model


def money_crew():
    """A small heavy safe in brushed gunmetal, door swung open on its hinge, warm light on gold and cash inside."""
    model = Model("money-crew")
    bare = Surface("bright steel", brushed((0.3, 0.31, 0.33), (0.6, 0.6, 0.62), wear=0.3))
    fittings = Surface("brass", brass)
    bullion = Surface("gold", gold)
    notes = Surface("banknotes", banknotes)
    band = Surface("paper band", paper_band)

    width, depth, height, wall, lift = 0.78, 0.7, 0.84, 0.085, 0.045
    front_y = -depth / 2
    # Lighter than true gunmetal and only half metal: the stage's environment is dim, so full metal goes black
    # at ring size, while a painted-steel finish takes the key light; the lamp inside
    # spills warm onto whatever faces the opening: the door's inner face, the sill, the frame's inner lip.
    lamp_spot = (0.0, front_y + 0.12, lift + height * 0.62)
    gunmetal = Surface("gunmetal", brushed((0.3, 0.31, 0.34), (0.58, 0.59, 0.62), wear=0.7, gloss=0.3, spill=(lamp_spot, 0.8, (1.0, 0.45, 0.13)), metal=0.4))
    felt = Surface("felt lining", lining(lift + height - wall, lift + wall))
    strip = Surface("lamp strip", lamp((1.0, 0.7, 0.4), 9.0))

    body = box((width, depth, height), (0, 0, lift + height / 2))
    opening = next(face for face in body.faces if face.normal.y < -0.9)
    bmesh.ops.inset_individual(body, faces=[opening], thickness=wall, depth=0, use_even_offset=True)
    pushed = bmesh.ops.extrude_face_region(body, geom=[opening])
    pushed_verts = [each for each in pushed["geom"] if isinstance(each, bmesh.types.BMVert)]
    bmesh.ops.translate(body, vec=(0, depth - wall, 0), verts=pushed_verts)
    # Extruding leaves the old face behind, which would seal the front shut.
    bmesh.ops.delete(body, geom=[opening], context="FACES_ONLY")
    cavity = [face for face in body.faces if face.calc_center_median().y > front_y + 0.01 and all(abs(vert.co.x) < width / 2 - 0.01 for vert in face.verts)]
    model.add(body, gunmetal, bevel=0.03, inner=(cavity, felt))

    inner_top = lift + height - wall
    model.add(box((width - 2 * wall - 0.06, 0.025, 0.012), (0, front_y + 0.06, inner_top - 0.006)), strip, bevel=0.004, segments=2)
    for side in (-1, 1):
        for back in (-1, 1):
            model.add(cylinder(0.045, lift, (side * (width / 2 - 0.08), back * (depth / 2 - 0.08), 0), segments=24), gunmetal, bevel=0.012, segments=3)

    # A shelf halfway up: cash on it, gold on the floor below.
    shelf_z = lift + wall + (height - 2 * wall) * 0.5
    model.add(box((width - 2 * wall, depth - wall - 0.02, 0.018), (0, front_y + wall / 2 + depth / 2 - 0.01, shelf_z)), gunmetal, bevel=0.005, segments=2)
    for x, turn in ((-0.1, -6), (0.1, 4)):
        spin = Matrix.Translation((x, 0.02, shelf_z + 0.009)) @ Matrix.Rotation(math.radians(turn), 4, "Z")
        model.add(box((0.17, 0.08, 0.07), (0, 0, 0.035)), notes, bevel=0.004, segments=2, place=spin)
        model.add(box((0.04, 0.084, 0.074), (0, 0, 0.035)), band, place=spin)
    floor_z = lift + wall
    for row, (x, z) in enumerate(((-0.11, 0), (0.11, 0), (0, 1))):
        bar = prism(((-0.1, 0), (0.1, 0), (0.078, 0.065), (-0.078, 0.065)), -0.18, 0.12)
        model.add(bar, bullion, bevel=0.008, segments=3, place=Matrix.Translation((x, 0.02 + row * 0.01, floor_z + z * 0.065)))

    door_thickness = 0.075
    door_y = front_y - door_thickness / 2
    door = box((width - 0.03, door_thickness, height - 0.03), (0, door_y, lift + height / 2))
    hinge = (width / 2 - 0.02, door_y, 0)
    swing = turn_about(hinge, math.radians(56), "Z")
    model.add(door, gunmetal, bevel=0.024, place=swing)
    face_y = front_y - door_thickness
    middle = lift + height / 2
    # A raised panel on the door face, so it reads as a heavy door and not a flat plate.
    model.add(box((width - 0.17, 0.014, height - 0.17), (0, face_y - 0.007, middle)), gunmetal, bevel=0.007, segments=3, place=swing)
    face_y -= 0.014
    # Locking bolts out of the free edge: the one thing every safe door has.
    for z in (middle - 0.25, middle, middle + 0.25):
        model.add(cylinder(0.024, 0.06, (0, 0, 0), segments=20), bare, bevel=0.006, segments=2, place=swing @ Matrix.Translation((-(width - 0.03) / 2 + 0.002, door_y, z)) @ Matrix.Rotation(math.radians(-90), 4, "Y"))
    dial_at = Vector((-0.08, face_y, middle + 0.13))
    model.add(cylinder(0.105, 0.026, (0, 0, 0), segments=48), fittings, bevel=0.008, segments=3, place=swing @ facing_camera(dial_at))
    model.add(cylinder(0.08, 0.012, (0, 0, 0.026), segments=48), gunmetal, bevel=0.003, segments=2, place=swing @ facing_camera(dial_at))
    model.add(cylinder(0.034, 0.05, (0, 0, 0.03), segments=24), fittings, bevel=0.008, segments=3, place=swing @ facing_camera(dial_at))
    handle_at = facing_camera(Vector((-0.08, face_y, middle - 0.16)))
    model.add(cylinder(0.042, 0.05, (0, 0, 0), segments=24), fittings, bevel=0.008, segments=3, place=swing @ handle_at)
    for spoke in range(3):
        aim = Matrix.Rotation(math.radians(90 + spoke * 120), 4, "Z") @ Matrix.Rotation(math.radians(90), 4, "Y")
        model.add(cylinder(0.012, 0.13, (0, 0, 0), segments=12), fittings, place=swing @ handle_at @ Matrix.Translation((0, 0, 0.035)) @ aim)
        tip = Matrix.Rotation(math.radians(90 + spoke * 120), 4, "Z") @ Matrix.Translation((0.13, 0, 0.035))
        model.add(cylinder(0.024, 0.03, (0, 0, -0.015), segments=16), fittings, bevel=0.008, segments=3, place=swing @ handle_at @ tip)
    for z in (lift + 0.17, lift + height - 0.17):
        model.add(cylinder(0.024, 0.13, (width / 2 - 0.004, front_y - 0.03, z - 0.065), segments=20), bare, bevel=0.006, segments=2)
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
    stripe, slant = 0.125, 0.09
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
    """A film clapperboard standing up, its top stick snapped open on a steel hinge."""
    model = Model("content-pipeline")
    width, board_height, thick, stick = 1.0, 0.7, 0.05, 0.12
    fields = {
        "lines": (0.5, 0.29),
        "dividers": ((-0.17, 0.29, 0.5), (0.17, 0.29, 0.5), (0.0, 0.05, 0.29)),
        "words": (
            ("PROD.", (-0.4, 0.66), 0.04), ("ROLL", (-0.39, 0.47), 0.035), ("SCENE", (-0.09, 0.47), 0.035),
            ("TAKE", (0.24, 0.47), 0.035), ("DIRECTOR", (-0.33, 0.255), 0.035), ("CAMERA", (0.1, 0.255), 0.035),
        ),
    }
    chalk = (slate_chalk(width, board_height, fields), (0, board_height / 2), (width, board_height))
    board = Surface("slate", slate(chalk))
    black = Surface("stick black", enamel((0.012, 0.013, 0.015), (0.08, 0.08, 0.08)))
    white = Surface("stick white", enamel((0.7, 0.69, 0.65), (0.25, 0.25, 0.24)))
    steel = Surface("hinge steel", brushed((0.42, 0.43, 0.45), (0.7, 0.7, 0.72), wear=0.3))

    model.add(box((width, thick, board_height), (0, 0, board_height / 2)), board, bevel=0.012)

    gap = 0.012
    lower_z = board_height + gap
    striped_stick(model, width, stick, thick, lower_z, None, white, black)
    hinge_x, hinge_z = -width / 2 + 0.04, lower_z + stick
    snap = turn_about((hinge_x, 0, hinge_z), math.radians(-22), "Y")
    upper_z = lower_z + stick + gap
    striped_stick(model, width, stick, thick, upper_z, snap, white, black)

    # Hinge hardware: a plate on each stick's front with two rivets, and the barrel they turn on.
    face = -thick / 2
    for z, place in ((lower_z + stick * 0.55, Matrix.Identity(4)), (upper_z + stick * 0.45, snap)):
        model.add(box((0.11, 0.008, 0.075), (-width / 2 + 0.075, face - 0.004, z)), steel, bevel=0.003, segments=2, place=place)
        for x in (-width / 2 + 0.05, -width / 2 + 0.105):
            model.add(cylinder(0.011, 0.006, (0, 0, 0), segments=12), steel, bevel=0.003, segments=2, place=place @ facing_camera(Vector((x, face - 0.008, z))))
    model.add(cylinder(0.022, thick + 0.024, (0, 0, -(thick + 0.024) / 2), segments=24), steel, bevel=0.006, segments=2, place=facing_camera(Vector((hinge_x, 0, hinge_z + gap / 2))))
    model.add(cylinder(0.012, thick + 0.036, (0, 0, -(thick + 0.036) / 2), segments=16), steel, bevel=0.003, segments=2, place=facing_camera(Vector((hinge_x, 0, hinge_z + gap / 2))))
    return model


MODELS = {"hall": hall, "classroom": classroom, "boxcutter": boxcutter, "money-crew": money_crew, "content-pipeline": content_pipeline}


# ---- Baking: procedural surfaces into image textures glTF can carry ----

def unwrap(solid, surfaces):
    """Lays the baked surfaces out on one atlas; glass bakes nothing, so it gets no room."""
    bpy.context.view_layer.objects.active = solid
    solid.select_set(True)
    glass = {index for index, surface in enumerate(surfaces) if surface.glass}
    for face in solid.data.polygons:
        face.select = face.material_index not in glass
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.004, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")


def bake_pass(solid, surfaces, kind, source):
    """Bakes one pass to a float image. source(surface) gives the socket or value to show, or None for a BSDF pass."""
    image = bpy.data.images.new(f"bake {kind}", BAKE_SIZE, BAKE_SIZE, float_buffer=True, is_data=True)
    for surface in surfaces:
        if surface.glass:
            continue
        p = surface.painter
        target = p.nodes.get("bake target") or p.nodes.new("ShaderNodeTexImage")
        target.name = "bake target"
        target.image = image
        p.nodes.active = target
        if source is None:
            p.tree.links.new(surface.bsdf.outputs[0], p.output.inputs["Surface"])
        else:
            value = source(surface)
            show = p.nodes.get("bake show") or p.node("ShaderNodeEmission")
            show.name = "bake show"
            p.put(show.inputs["Color"], (value, value, value, 1.0) if isinstance(value, float) else (*value, 1.0) if isinstance(value, tuple) else value)
            p.tree.links.new(show.outputs[0], p.output.inputs["Surface"])
    scene = bpy.context.scene
    bake_type = {"normal": "NORMAL", "shadow": "AO"}.get(kind, "EMIT")
    scene.cycles.samples = 48 if kind == "shadow" else 6
    bpy.ops.object.bake(type=bake_type, normal_space="TANGENT", margin=24, use_clear=True)
    pixels = numpy.empty(BAKE_SIZE * BAKE_SIZE * 4, dtype=numpy.float32)
    image.pixels.foreach_get(pixels)
    bpy.data.images.remove(image)
    return pixels.reshape(BAKE_SIZE, BAKE_SIZE, 4)


def shrink(pixels):
    half = pixels.reshape(TEXTURE_SIZE, 2, TEXTURE_SIZE, 2, pixels.shape[2])
    return half.mean(axis=(1, 3))


def to_srgb(linear):
    linear = numpy.clip(linear, 0.0, 1.0)
    return numpy.where(linear <= 0.0031308, linear * 12.92, 1.055 * numpy.power(linear, 1 / 2.4) - 0.055)


def texture(name, rgb, colour):
    image = bpy.data.images.new(name, TEXTURE_SIZE, TEXTURE_SIZE, alpha=False)
    image.colorspace_settings.name = "sRGB" if colour else "Non-Color"
    rgba = numpy.ones((TEXTURE_SIZE, TEXTURE_SIZE, 4), dtype=numpy.float32)
    rgba[:, :, :3] = numpy.clip(rgb, 0.0, 1.0)
    image.pixels.foreach_set(rgba.ravel())
    image.pack()
    return image


def value_of(painted, key, fallback):
    value = painted.get(key, fallback)
    return value if isinstance(value, bpy.types.NodeSocket) else float(value) if isinstance(value, (int, float)) else value


def bake(solid, surfaces):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.world = bpy.data.worlds.new("bake")
    scene.world.light_settings.distance = 0.25
    scene.render.bake.target = "IMAGE_TEXTURES"
    for surface in surfaces:
        if surface.glass:
            continue
        p = surface.painter
        painted = surface.painted
        surface.bsdf = p.node("ShaderNodeBsdfPrincipled")
        if "height" in painted:
            height, distance = painted["height"]
            bump = p.node("ShaderNodeBump", Strength=1.0, Distance=distance, Height=height)
            p.put(surface.bsdf.inputs["Normal"], bump.outputs["Normal"])

    unwrap(solid, surfaces)
    colour = bake_pass(solid, surfaces, "colour", lambda surface: value_of(surface.painted, "colour", (0.5, 0.5, 0.5)))
    rough = bake_pass(solid, surfaces, "roughness", lambda surface: value_of(surface.painted, "roughness", 0.5))
    metal = bake_pass(solid, surfaces, "metal", lambda surface: value_of(surface.painted, "metal", 0.0))
    normal = bake_pass(solid, surfaces, "normal", None)
    shadow = bake_pass(solid, surfaces, "shadow", None)
    glowing = [surface for surface in surfaces if not surface.glass and isinstance(surface.painted.get("glow", (None,))[0], bpy.types.NodeSocket)]
    glow = bake_pass(solid, surfaces, "glow", lambda surface: surface.painted["glow"][0] if surface in glowing else (0.0, 0.0, 0.0)) if glowing else None

    # Contact shadow goes into the colour, softened, since the stage's lights can't make it on their own.
    shaded = colour[:, :, :3] * (1 - SHADOW + SHADOW * shadow[:, :, :1])
    images = {
        "colour": texture(f"{solid.name} colour", to_srgb(shrink(shaded)), True),
        "rough metal": texture(f"{solid.name} roughness metal", shrink(numpy.dstack((numpy.ones_like(rough[:, :, 0]), rough[:, :, 0], metal[:, :, 0]))), False),
        "normal": texture(f"{solid.name} normal", shrink(normal[:, :, :3]), False),
    }
    if glow is not None:
        images["glow"] = texture(f"{solid.name} glow", to_srgb(shrink(glow[:, :, :3])), True)
    for surface in surfaces:
        dress(surface, images, surface in glowing)


def dress(surface, images, glows_from_map):
    """Rebuilds the material as plain image-driven Principled, the shape the glTF exporter understands."""
    tree = surface.material.node_tree
    tree.nodes.clear()
    output = tree.nodes.new("ShaderNodeOutputMaterial")
    shader = tree.nodes.new("ShaderNodeBsdfPrincipled")
    tree.links.new(shader.outputs[0], output.inputs["Surface"])
    if surface.glass:
        # Real transmission renders as flat grey on the stage, so smoked glass is a near-black mirror-gloss top.
        shader.inputs["Base Color"].default_value = (0.008, 0.012, 0.016, 1.0)
        shader.inputs["Roughness"].default_value = 0.05
        shader.inputs["Metallic"].default_value = 0.0
        return

    def image_node(image):
        made = tree.nodes.new("ShaderNodeTexImage")
        made.image = image
        return made

    tree.links.new(image_node(images["colour"]).outputs["Color"], shader.inputs["Base Color"])
    channels = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(image_node(images["rough metal"]).outputs["Color"], channels.inputs["Color"])
    tree.links.new(channels.outputs["Green"], shader.inputs["Roughness"])
    tree.links.new(channels.outputs["Blue"], shader.inputs["Metallic"])
    bumps = tree.nodes.new("ShaderNodeNormalMap")
    tree.links.new(image_node(images["normal"]).outputs["Color"], bumps.inputs["Color"])
    tree.links.new(bumps.outputs["Normal"], shader.inputs["Normal"])
    glow = surface.painted.get("glow")
    if glows_from_map:
        tree.links.new(image_node(images["glow"]).outputs["Color"], shader.inputs["Emission Color"])
        shader.inputs["Emission Strength"].default_value = glow[1]
    elif glow is not None:
        shader.inputs["Emission Color"].default_value = (*glow[0], 1.0)
        shader.inputs["Emission Strength"].default_value = glow[1]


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
    model = MODELS[name]()
    solid = model.finish()
    triangles = triangles_of(solid)
    if triangles > TRIANGLE_LIMIT:
        fail(f"{name} came out at {triangles} triangles, over the {TRIANGLE_LIMIT} limit")
    bake(solid, model.surfaces)
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format="GLB",
        export_draco_mesh_compression_enable=False,
        export_animations=False,
        export_cameras=False,
        export_lights=False,
        export_apply=True,
        export_image_format="JPEG",
        export_jpeg_quality=86,
    )
    shutil.rmtree(SCRATCH, ignore_errors=True)
    print(f"model-object: {name} has {triangles} triangles, {os.path.getsize(out) / 1024:.0f} KB")


main()
