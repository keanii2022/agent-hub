"""Models one of the ring's approved objects from scratch, no Meshy needed (steps 164-165).

blender --background --factory-startup --python-exit-code 1 --python scripts/blender/model-object.py -- <name> <out.glb>

Same conventions as clean-object.py: about 1 unit across at its widest, centred, base on the floor.
Blender is Z-up and each object faces -Y, which the GLB export turns into glTF's +Z (towards the stage camera).

Surfaces are painted with procedural nodes, which glTF can't carry, so they are baked in Cycles into
three shared textures (colour with baked contact shadow, roughness+metal, normal) and an emission map
where something glows. Printed marks and chalk are drawn flat in a throwaway scene and rendered to a mask.

Things that move (a safe's door, a box's flaps) are parts: modelled shut, baked in their resting pose, then
exported as their own nodes. A part's origin is its pivot and its node carries the resting pose, so turning
the node back to zero shuts it.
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
# How finely the faces of a box that gets squashed are cut, so it bends in a curve.
GRID = 0.05

# Where each point and normal sits with every part shut, kept on the mesh while it bakes.
SHUT_PLACE = "shut place"
SHUT_FACING = "shut facing"
PART_NUMBER = "part number"

SCRATCH = tempfile.mkdtemp(prefix="model-object-")


def fail(message):
    print(f"model-object: {message}", file=sys.stderr)
    sys.exit(1)


# ---- Surfaces: a name plus a painter that wires procedural nodes, built once the model's size is known ----

class Surface:
    """detail: how much sharper than its neighbours this surface is baked (only in models with parts).
    flat: one plain colour or glow, so it needs no room in the textures and its mesh gets the whole 0..1 square."""

    def __init__(self, name, paint, glass=False, detail=1.0, flat=False):
        self.name = name
        self.paint = paint
        self.glass = glass
        self.detail = detail
        self.flat = flat

    @property
    def baked(self):
        return not (self.glass or self.flat)


class Painter:
    """Node helpers. `self.at` is the position in the model's own units, before it was fitted to 1 unit.
    `at` and `facing` are the shut pose, so a pattern stays put on a part that rests open; `posed_at` and
    `posed_facing` are where it really rests, for light and for anything compared with a real normal."""

    def __init__(self, made, fit, shift, has_parts=False):
        self.tree = made.node_tree
        self.nodes = self.tree.nodes
        self.nodes.clear()
        self.has_parts = has_parts
        self.output = self.node("ShaderNodeOutputMaterial")
        place = self.node("ShaderNodeMapping", Vector=self.node("ShaderNodeTexCoord").outputs["Object"], Location=shift, Scale=(1 / fit,) * 3)
        self.at = self.posed_at = place.outputs[0]
        self.facing = self.posed_facing = self.node("ShaderNodeNewGeometry").outputs["Normal"]
        if has_parts:
            self.at = self.stored(SHUT_PLACE)
            self.facing = self.stored(SHUT_FACING)

    def stored(self, name):
        made = self.node("ShaderNodeAttribute")
        made.attribute_name = name
        return made.outputs["Vector"]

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
        self.put(lean.inputs[1], self.posed_facing)
        return self.span(lean.outputs["Value"], 0.998, 0.93)

    def lit_by(self, lamp, reach, colour):
        """Light from a point, baked: fades out over `reach` and only lands on faces turned toward it."""
        toward = self.node("ShaderNodeVectorMath", Vector=lamp)
        toward.operation = "SUBTRACT"
        self.put(toward.inputs[1], self.posed_at)
        distance = self.node("ShaderNodeVectorMath", Vector=toward.outputs[0])
        distance.operation = "LENGTH"
        unit = self.node("ShaderNodeVectorMath", Vector=toward.outputs[0])
        unit.operation = "NORMALIZE"
        facing = self.node("ShaderNodeVectorMath", Vector=unit.outputs[0])
        facing.operation = "DOT_PRODUCT"
        self.put(facing.inputs[1], self.posed_facing)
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
    """Tan packing tape: a pale, glossy film with long wrinkles, clearly lighter than the box."""
    wrinkle = p.noise(30, detail=3, stretch=(1, 0.12, 1))
    colour = p.mix(wrinkle, (0.58, 0.42, 0.22), (0.72, 0.56, 0.33))
    return {"colour": colour, "roughness": p.math("ADD", 0.16, p.math("MULTIPLY", wrinkle, 0.12)), "metal": 0.0, "height": (wrinkle, 0.0008)}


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


def pale_slate(chalk):
    """The clapperboard's blue-grey slate, light enough to stand off the dark stage, with crisp chalk."""

    def paint(p):
        image, centre, size = chalk
        smudge = p.math("MULTIPLY", p.span(p.noise(3.2, detail=6, stretch=(1, 1, 0.6)), 0.5, 0.75), 0.6)
        grit = p.span(p.noise(260, detail=2), 0.25, 0.5, 0.82, 1.0)
        dusted = p.math("MULTIPLY", p.decal(image, centre, size), grit)
        colour = p.mix(dusted, p.mix(smudge, (0.05, 0.062, 0.075), (0.115, 0.13, 0.145)), (0.9, 0.9, 0.87))
        roughness = p.blend(dusted, p.math("ADD", 0.58, p.math("MULTIPLY", smudge, 0.2)), 0.9)
        return {"colour": colour, "roughness": roughness, "metal": 0.0, "height": (smudge, 0.0006)}

    return paint


def stripes(low, tall, slant):
    """Clapper paint: slanted black and white stripes with hard edges, and the odd chip on the corners."""

    def paint(p):
        climb = p.math("DIVIDE", p.math("SUBTRACT", p.axis(p.at, "Z"), low), tall)
        along = p.math("SUBTRACT", p.axis(p.at, "X"), p.math("MULTIPLY", climb, slant))
        turn = p.math("FRACT", p.math("ADD", p.math("DIVIDE", along, 0.25), 10.0))
        black = p.math("LESS_THAN", turn, 0.5)
        chipped = p.math("MULTIPLY", p.edges(0.006), p.span(p.noise(30), 0.56, 0.68))
        colour = p.mix(black, (0.86, 0.85, 0.81), (0.022, 0.025, 0.03))
        colour = p.mix(p.math("MULTIPLY", chipped, 0.7), colour, (0.4, 0.34, 0.26))
        return {"colour": colour, "roughness": 0.32, "metal": 0.0}

    return paint


def moulded(base, roughness, metal=0.0, lift=1.35):
    """One plain colour with a real thing's small unevenness, and edges rubbed a touch lighter so they catch light."""

    def paint(p):
        uneven = p.noise(7, detail=4)
        colour = p.mix(uneven, tuple(channel * 0.92 for channel in base), tuple(min(channel * 1.08, 1.0) for channel in base))
        colour = p.mix(p.math("MULTIPLY", p.edges(0.008), 0.6), colour, tuple(min(channel * lift + 0.01, 1.0) for channel in base))
        return {"colour": colour, "roughness": p.math("ADD", roughness, p.math("MULTIPLY", uneven, 0.06)), "metal": metal}

    return paint


def glowing(colour, strength):
    """A plain lit face or bulb with no texture, so the stage can turn it up and down or draw on it."""

    def paint(p):
        return {"colour": tuple(channel * 0.5 for channel in colour), "roughness": 0.4, "metal": 0.0, "glow": (colour, strength)}

    return paint


def polished_wood(dark, light, roughness, along="Z"):
    """Clear-grained wood; `along` is the way the grain runs."""

    def paint(p):
        stretch = tuple(0.12 if letter == along else 1.0 for letter in "XYZ")
        grain = p.noise(16, detail=5, roughness=0.6, stretch=stretch)
        fine = p.noise(120, detail=2, stretch=tuple(0.06 if letter == along else 1.0 for letter in "XYZ"))
        colour = p.mix(p.span(grain, 0.3, 0.7), dark, light)
        colour = p.mix(p.math("MULTIPLY", p.span(fine, 0.5, 0.75), 0.35), colour, tuple(channel * 0.5 for channel in dark))
        colour = p.mix(p.math("MULTIPLY", p.edges(0.008), 0.5), colour, tuple(min(channel * 1.4, 1.0) for channel in light))
        return {"colour": colour, "roughness": p.math("ADD", roughness, p.math("MULTIPLY", fine, 0.1)), "metal": 0.0, "height": (fine, 0.0004)}

    return paint


def leather(base):
    def paint(p):
        pebble = p.noise(95, detail=3)
        wear = p.noise(3, detail=5)
        colour = p.mix(wear, tuple(channel * 0.82 for channel in base), tuple(channel * 1.2 for channel in base))
        colour = p.mix(p.math("MULTIPLY", p.span(pebble, 0.45, 0.3), 0.35), colour, tuple(channel * 0.5 for channel in base))
        return {"colour": colour, "roughness": p.math("ADD", 0.42, p.math("MULTIPLY", pebble, 0.2)), "metal": 0.0, "height": (pebble, 0.0012)}

    return paint


def paper_edges(low, sheet):
    """Blank cream paper; the sides of the stack show the sheets as fine lines."""

    def paint(p):
        side = p.span(p.math("ABSOLUTE", p.axis(p.facing, "Z")), 0.6, 0.3)
        lines = p.math("MULTIPLY", p.bands(p.math("SUBTRACT", p.axis(p.at, "Z"), low), sheet), side)
        fibre = p.noise(60, detail=3)
        colour = p.mix(fibre, (0.78, 0.72, 0.6), (0.86, 0.81, 0.69))
        colour = p.mix(p.math("MULTIPLY", lines, 0.5), colour, (0.42, 0.36, 0.27))
        return {"colour": colour, "roughness": 0.85, "metal": 0.0}

    return paint


def inked_felt(p):
    weave = p.noise(170, detail=2)
    wet = p.noise(6, detail=4)
    colour = p.mix(wet, (0.075, 0.06, 0.3), (0.14, 0.11, 0.46))
    return {"colour": colour, "roughness": p.span(wet, 0.35, 0.65, 0.35, 0.75), "metal": 0.0, "height": (weave, 0.0012)}


def yard(spill):
    """Stained grey concrete with dark oil patches."""

    def paint(p):
        colour = p.mix(p.noise(8, detail=6), (0.175, 0.16, 0.14), (0.235, 0.215, 0.185))
        colour = p.mix(p.math("MULTIPLY", p.span(p.noise(5, detail=5), 0.55, 0.7), 0.35), colour, (0.08, 0.075, 0.07))
        speck = p.noise(110, detail=2)
        return {"colour": colour, "roughness": 0.85, "metal": 0.0, "height": (speck, 0.0008), "glow": (p.lit_by(*spill), 1.0)}

    return paint


def old_brick(spill, sign=None):
    """Weathered brick: every brick its own red, pale mortar, soot low down, rain streaks, and a sign nearly washed off."""

    def paint(p):
        run = p.math("ADD", p.axis(p.at, "X"), p.axis(p.at, "Y"))
        laid = p.node("ShaderNodeTexBrick", Vector=p.node("ShaderNodeCombineXYZ", X=run, Y=p.axis(p.at, "Z")).outputs[0], Color1=(0, 0, 0, 1), Color2=(1, 1, 1, 1), Mortar=(0, 0, 0, 1), Scale=1.0, Mortar_Size=0.0035, Mortar_Smooth=0.2, Brick_Width=0.088, Row_Height=0.034)
        joint = next(socket for socket in laid.outputs if socket.type == "VALUE")
        each = p.node("ShaderNodeSeparateColor", Color=laid.outputs["Color"]).outputs["Red"]
        colour = p.mix(each, (0.2, 0.06, 0.036), (0.375, 0.14, 0.082))
        colour = p.mix(p.math("MULTIPLY", p.span(p.noise(5, detail=6), 0.5, 0.75), 0.45), colour, (0.37, 0.27, 0.21))
        streak = p.math("MULTIPLY", p.span(p.noise(14, detail=3, stretch=(1, 1, 0.08)), 0.52, 0.75), 0.4)
        colour = p.mix(streak, colour, (0.12, 0.075, 0.06))
        if sign is not None:
            image, centre, size = sign
            left_on = p.math("MULTIPLY", p.decal(image, centre, size), p.span(p.noise(26, detail=5), 0.3, 0.55, 0.35, 0.95))
            colour = p.mix(left_on, colour, (0.74, 0.72, 0.65))
        colour = p.mix(joint, colour, (0.3, 0.26, 0.225))
        colour = p.mix(p.math("MULTIPLY", p.span(p.axis(p.at, "Z"), 0.17, 0.03), 0.55), colour, (0.1, 0.075, 0.065))
        return {"colour": colour, "roughness": 0.88, "metal": 0.0, "height": (p.math("SUBTRACT", 1.0, joint), 0.004), "glow": (p.lit_by(*spill), 1.0)}

    return paint


def rusting(base, streaks=0.8, metal=0.3, spill=None):
    """Painted sheet metal gone rusty in patches and runs."""

    def paint(p):
        patch = p.span(p.noise(8, detail=7, roughness=0.65, stretch=(1, 1, 0.35)), 0.56, 0.68, 0.0, streaks)
        edge = p.math("MULTIPLY", p.edges(0.008), p.span(p.noise(20, detail=4), 0.4, 0.6))
        rust = p.math("MAXIMUM", patch, p.math("MULTIPLY", edge, 0.8))
        fade = p.noise(4, detail=4)
        colour = p.mix(fade, tuple(channel * 0.85 for channel in base), tuple(channel * 1.18 for channel in base))
        colour = p.mix(rust, colour, (0.24, 0.1, 0.05))
        painted = {"colour": colour, "roughness": p.blend(rust, 0.42, 0.85), "metal": p.blend(rust, metal, 0.0), "height": (rust, 0.0008)}
        if spill is not None:
            painted["glow"] = (p.lit_by(*spill), 1.0)
        return painted

    return paint


def gloom(eyes):
    """The inside of a building nobody lights: near black, with a breath of cold light by the eyes."""

    def paint(p):
        return {"colour": (0.008, 0.01, 0.013), "roughness": 0.95, "metal": 0.0, "glow": (p.lit_by(eyes, 0.2, (0.02, 0.045, 0.06)), 1.0)}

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

class Part:
    """pivot: in the model's units with everything shut. rest: the matrix that takes it from shut to its resting pose."""

    def __init__(self, name, pivot, parent, turn, offset):
        self.name = name
        self.pivot = Vector(pivot)
        self.parent = parent
        self.rest = Matrix.Translation(Vector(offset)) @ (turn_about(pivot, math.radians(turn[0]), turn[1]) if turn else Matrix.Identity(4))

    def pose(self):
        return self.parent.pose() @ self.rest if self.parent else self.rest


class Model:
    def __init__(self, name):
        self.name = name
        self.shape = bmesh.new()
        self.surfaces = []
        self.scratch = bpy.data.meshes.new("scratch")
        self.parts = {}
        # (part name, vertices, faces) for every shape poured in, in mesh order.
        self.poured = []

    def part(self, name, pivot, parent=None, turn=None, offset=(0, 0, 0)):
        """Declares a part that moves. turn: (degrees, axis) from shut to resting. A part with no shape exports as an empty node."""
        if self.name not in self.parts and name != self.name:
            self.parts[self.name] = Part(self.name, (0, 0, 0), None, None, (0, 0, 0))
        above = None if name == self.name else self.parts[parent or self.name]
        self.parts[name] = Part(name, pivot, above, turn, offset)
        return name

    def slot(self, surface):
        if surface not in self.surfaces:
            self.surfaces.append(surface)
        return self.surfaces.index(surface)

    def add(self, shape, surface, bevel=0.0, place=None, inner=None, segments=4, part=None, also=None):
        """inner, also: (faces of the shape, surface) for faces that take another surface. part: the moving part it belongs to."""
        index = self.slot(surface)
        for face in shape.faces:
            face.material_index = index
        for faces, other in filter(None, (inner, also)):
            other_index = self.slot(other)
            for face in faces:
                face.material_index = other_index
        if bevel > 0:
            bmesh.ops.recalc_face_normals(shape, faces=shape.faces)
            shape.normal_update()
            # Bevel faces take the shape's main surface; left alone they fall back to the model's first one.
            sharp = [edge for edge in shape.edges if edge.is_manifold and edge.calc_face_angle(0) > SHARP_EDGE]
            bevelled = bmesh.ops.bevel(shape, geom=sharp, offset=bevel, segments=segments, profile=0.5, affect="EDGES", clamp_overlap=True)
            for face in bevelled["faces"]:
                face.material_index = index
        if place is not None:
            bmesh.ops.transform(shape, matrix=place, verts=shape.verts)
        bmesh.ops.recalc_face_normals(shape, faces=shape.faces)
        shape.to_mesh(self.scratch)
        shape.free()
        self.shape.from_mesh(self.scratch)
        self.poured.append((part or self.name, len(self.scratch.vertices), len(self.scratch.polygons)))

    def rest_parts(self, mesh):
        """Notes the shut pose on the mesh, then moves every part to where it rests."""
        order = list(self.parts)
        shut = numpy.empty(len(mesh.vertices) * 3, dtype=numpy.float32)
        mesh.vertices.foreach_get("co", shut)
        mesh.attributes.new(SHUT_PLACE, "FLOAT_VECTOR", "POINT").data.foreach_set("vector", shut)
        facing = numpy.empty(len(mesh.loops) * 3, dtype=numpy.float32)
        mesh.corner_normals.foreach_get("vector", facing)
        mesh.attributes.new(SHUT_FACING, "FLOAT_VECTOR", "CORNER").data.foreach_set("vector", facing)
        numbers = [order.index(name) for name, _, faces in self.poured for _ in range(faces)]
        mesh.attributes.new(PART_NUMBER, "INT", "FACE").data.foreach_set("value", numbers)
        first = 0
        for name, count, _ in self.poured:
            pose = self.parts[name].pose()
            for number in range(first, first + count):
                mesh.vertices[number].co = pose @ mesh.vertices[number].co
            first += count
        mesh.update()

    def finish(self):
        mesh = bpy.data.meshes.new(self.name)
        self.shape.to_mesh(mesh)
        self.shape.free()
        bpy.data.meshes.remove(self.scratch)
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
        if self.parts:
            mesh.set_sharp_from_angle(angle=SMOOTH_ANGLE)
            self.rest_parts(mesh)
        self.fit, self.shift = stand_on_floor(mesh)
        for surface in self.surfaces:
            made = bpy.data.materials.new(surface.name)
            surface.painter = Painter(made, self.fit, self.shift, bool(self.parts))
            surface.painted = surface.paint(surface.painter)
            surface.material = made
            mesh.materials.append(made)
        if not self.parts:
            mesh.set_sharp_from_angle(angle=SMOOTH_ANGLE)
        solid = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(solid)
        return solid

    def split(self, solid):
        """Cuts the baked mesh into one object per part, each back in its shut shape around its own pivot."""
        baked = solid.data
        body = self.parts[self.name]
        if body.rest == Matrix.Identity(4):
            # The body's node stays at zero, which is the middle of the floor after fitting.
            body.pivot = self.shift
        made = {}
        for number, part in enumerate(self.parts.values()):
            piece = self.cut_out(baked, number, part)
            node = bpy.data.objects.new(part.name, piece)
            bpy.context.scene.collection.objects.link(node)
            node.parent = made.get(part.parent.name) if part.parent else None
            start = part.parent.pivot if part.parent else self.shift
            node.matrix_local = scaled_move(Matrix.Translation(-start) @ part.rest @ Matrix.Translation(part.pivot), self.fit)
            made[part.name] = node
        bpy.data.objects.remove(solid)
        # The body couldn't take its own name while the joined mesh still had it.
        for name, node in made.items():
            node.name = name
            if node.data:
                node.data.name = name

    def cut_out(self, baked, number, part):
        shape = bmesh.new()
        shape.from_mesh(baked)
        tag = shape.faces.layers.int[PART_NUMBER]
        bmesh.ops.delete(shape, geom=[face for face in shape.faces if face[tag] != number], context="FACES")
        if not shape.faces:
            shape.free()
            return None
        shut = shape.verts.layers.float_vector[SHUT_PLACE]
        for vert in shape.verts:
            vert.co = (vert[shut] - part.pivot) * self.fit
        shape.faces.layers.int.remove(tag)
        shape.verts.layers.float_vector.remove(shut)
        shape.loops.layers.float_vector.remove(shape.loops.layers.float_vector[SHUT_FACING])
        piece = bpy.data.meshes.new(part.name)
        shape.to_mesh(piece)
        shape.free()
        for material in baked.materials:
            piece.materials.append(material)
        return piece


def scaled_move(matrix, fit):
    scaled = matrix.copy()
    scaled.translation = matrix.translation * fit
    return scaled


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


def steps(low, high, *extra):
    """Cut positions every GRID from low to high, plus the extra ones; a grid line too close to an extra gives way."""
    fixed = [low, *extra, high]
    lines = [number * GRID for number in range(math.ceil(low / GRID), math.floor(high / GRID) + 1)]
    return sorted(fixed + [line for line in lines if all(abs(line - each) > GRID * 0.3 for each in fixed)])


def cells(xs, ys, zs, filled=lambda x, y, z: True):
    """The skin of a solid made of grid cells, so its big faces come out cut small enough to bend.
    filled(x, y, z) says whether the cell around that middle is solid."""
    shape = bmesh.new()
    corners = {}

    def corner(*at):
        if at not in corners:
            corners[at] = shape.verts.new((xs[at[0]], ys[at[1]], zs[at[2]]))
        return corners[at]

    sizes = (len(xs) - 1, len(ys) - 1, len(zs) - 1)
    solid = {
        (i, j, k)
        for i in range(sizes[0]) for j in range(sizes[1]) for k in range(sizes[2])
        if filled((xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2, (zs[k] + zs[k + 1]) / 2)
    }
    for cell in sorted(solid):
        for axis in range(3):
            for side in (0, 1):
                beside = list(cell)
                beside[axis] += 1 if side else -1
                if tuple(beside) in solid:
                    continue
                across, up = [other for other in range(3) if other != axis]
                ring = []
                for a, b in ((0, 0), (1, 0), (1, 1), (0, 1)):
                    at = list(cell)
                    at[axis] += side
                    at[across] += a
                    at[up] += b
                    ring.append(corner(*at))
                shape.faces.new(ring)
    bmesh.ops.recalc_face_normals(shape, faces=shape.faces)
    return shape


def rounded(width, height, radius, at=(0, 0), corner=6):
    """A rectangle's outline with round corners, for prism or plate."""
    outline = []
    for x, y, start in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        for number in range(corner + 1):
            angle = math.radians(start + 90 * number / corner)
            outline.append((at[0] + x * (width / 2 - radius) + radius * math.cos(angle), at[1] + y * (height / 2 - radius) + radius * math.sin(angle)))
    return outline


def link(low, high, length, corner=12):
    """The outline of an arm: a circle of radius `low` at 0 and one of radius `high` at `length` up, joined."""
    around = [math.pi * number / corner for number in range(corner + 1)]
    return [(high * math.cos(angle), length + high * math.sin(angle)) for angle in around] + [(-low * math.cos(angle), -low * math.sin(angle)) for angle in around]


def plate(outline, low, high):
    """An outline lying flat, from low to high."""
    shape = prism(outline, -high, -low)
    bmesh.ops.rotate(shape, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(-90), 3, "X"), verts=shape.verts)
    return shape


def hollowed(shape, wall, deep):
    """Pushes the top face down inside a rim, for a tin or a tray. Returns the shape and the faces of its floor and inner walls."""
    top = max(shape.faces, key=lambda face: (face.calc_center_median().z, face.calc_area()))
    bmesh.ops.inset_individual(shape, faces=[top], thickness=wall, depth=0, use_even_offset=True)
    before = set(shape.faces)
    pushed = bmesh.ops.extrude_face_region(shape, geom=[top])
    bmesh.ops.translate(shape, vec=(0, 0, -deep), verts=[each for each in pushed["geom"] if isinstance(each, bmesh.types.BMVert)])
    bmesh.ops.delete(shape, geom=[top], context="FACES_ONLY")
    return shape, [face for face in shape.faces if face not in before]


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
    return mask("handling", 1.5, 1.0, shapes, [("HANDLE WITH CARE", (0, -0.27), 0.105)], pixels=768)


def slate_chalk(width, height, rows, line=0.011):
    """The slate's ruled fields with their printed names, in the board's own units."""
    shapes = [polygon(((-width / 2 + 0.04, z - line / 2 - height / 2), (width / 2 - 0.04, z - line / 2 - height / 2), (width / 2 - 0.04, z + line / 2 - height / 2), (-width / 2 + 0.04, z + line / 2 - height / 2))) for z in rows["lines"]]
    for x, low, high in rows["dividers"]:
        shapes.append(polygon(((x - line / 2, low - height / 2), (x + line / 2, low - height / 2), (x + line / 2, high - height / 2), (x - line / 2, high - height / 2))))
    words = [(text, (x, z - height / 2), size) for text, (x, z), size in rows["words"]]
    return mask("slate", width, height, shapes, words, pixels=1024)


# ---- The objects ----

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


def torn_tape(xs, ys, zs, tooth=0.012):
    """A strip of tape lying on a grid, its low-y end torn to little teeth."""
    strip = cells(xs, ys, zs)
    for vert in strip.verts:
        if abs(vert.co.y - ys[0]) < 1e-6 and round((vert.co.x - xs[0]) / (xs[1] - xs[0])) % 2:
            vert.co.y += tooth
    return strip


def boxcutter():
    """A kraft shipping box, taped shut on the front flap, the back flap slit and lifted to show the dark inside.
    All of it is cut to one grid, so it squashes like one box."""
    model = Model("boxcutter")
    marks = handling_marks()
    width, depth, height, wall = 1.0, 0.7, 0.64, 0.028
    top = height + wall
    printed = (marks, (0.24, 0.42), (0.36, 0.24))
    cardboard = Surface("kraft", kraft((printed,)), detail=1.5)
    inside = Surface("kraft inside", kraft_inside, detail=0.6)
    cut = Surface("corrugated edge", corrugated_cut)
    sticky = Surface("packing tape", tape, detail=1.5)
    x, y = width / 2, depth / 2
    front = model.part("flap-front", (0, -y, top))
    back = model.part("flap-back", (0, y, top), turn=(-38, "X"))
    left = model.part("flap-left", (-x, 0, height), turn=(7, "Y"))
    right = model.part("flap-right", (x, 0, height), turn=(-7, "Y"))

    # The front and back walls stand one board higher, so the short flaps lie between them and the long ones close on top.
    def boards(at_x, at_y, at_z):
        if at_z < wall or abs(at_y) > y - wall:
            return True
        return abs(at_x) > x - wall and at_z < height

    shell = cells(steps(-x, x, -x + wall, x - wall), steps(-y, y, -y + wall, y - wall), steps(0, top, wall, height), boards)
    middle = Vector((0, 0, height / 2))
    rim, hollow = [], []
    for face in shell.faces:
        centre = face.calc_center_median()
        if face.normal.z > 0.9 and centre.z > wall + 0.01:
            rim.append(face)
        elif centre.z > wall - 0.001 and abs(centre.x) < x - 0.001 and abs(centre.y) < y - 0.001 and face.normal.dot(middle - centre) > 0:
            hollow.append(face)
    model.add(shell, cardboard, bevel=0.007, segments=2, inner=(hollow, inside), also=(rim, cut))

    def flap(xs, ys, low, name):
        board = cells(xs, ys, [low, low + wall])
        model.add(board, cardboard, bevel=0.007, segments=2, inner=(cut_faces(board), cut), part=name)

    reach = y - 0.002
    flap(steps(-x, x), steps(-y, -y + reach), top, front)
    flap(steps(-x, x), steps(y - reach, y), top, back)
    between = steps(-y + wall + 0.002, y - wall - 0.002)
    flap(steps(-x, -x + reach), between, height, left)
    flap(steps(x - reach, x), between, height, right)

    # Tape across the closed flap and down the front wall; a cut stub of it left on the lifted flap and down the back.
    half, thin = 0.066, 0.003
    teeth = [-half + number * half / 6 for number in range(13)]
    plain = steps(-half, half)
    over = top + wall
    folded = cells(plain, steps(-y - thin, -0.004, -y), [top + 0.001, over, over + thin], lambda at_x, at_y, at_z: at_z > over or at_y < -y)
    model.add(folded, sticky, part=front)
    model.add(cells(plain, steps(0.004, 0.055), [over, over + thin]), sticky, part=back)
    # Laid flat, then stood against the wall, torn end down.
    down = Matrix.Translation((0, -y, top - 0.001)) @ Matrix.Rotation(math.radians(90), 4, "X")
    model.add(torn_tape(teeth, [-0.2, -0.15, -0.1, -0.05, 0], [0, thin]), sticky, place=down)
    behind = Matrix.Translation((0, y, top - 0.001)) @ Matrix.Rotation(math.radians(180), 4, "Z") @ Matrix.Rotation(math.radians(90), 4, "X")
    model.add(torn_tape(teeth, [-0.2, -0.15, -0.1, -0.05, 0], [0, thin]), sticky, place=behind)
    return model


def money_crew():
    """A small heavy safe: a satin body, a brushed steel door swung open on its hinge, warm light on gold and cash inside."""
    model = Model("money-crew")
    fittings = Surface("brass", brass, detail=1.4)
    bullion = Surface("gold", gold)
    notes = Surface("banknotes", banknotes)
    band = Surface("paper band", paper_band)
    ink = Surface("dial marks", moulded((0.86, 0.84, 0.76), 0.5))
    dark = Surface("dial face", moulded((0.022, 0.025, 0.03), 0.28))

    width, depth, height, wall, lift = 0.78, 0.7, 0.84, 0.085, 0.045
    front_y = -depth / 2
    # Only part metal: the stage's surroundings are dim, so full metal goes black at ring size. The lamp inside
    # spills warm onto whatever faces the opening: the door's inner face, the sill, the frame's inner lip.
    lamp_spot = (0.0, front_y + 0.12, lift + height * 0.62)
    spill = (lamp_spot, 0.8, (1.0, 0.45, 0.13))
    shell = Surface("satin body", brushed((0.15, 0.175, 0.205), (0.42, 0.45, 0.48), wear=0.25, gloss=0.34, spill=spill, metal=0.25))
    steel = Surface("brushed steel", brushed((0.4, 0.41, 0.43), (0.72, 0.73, 0.75), wear=0.45, gloss=0.26, spill=spill, metal=0.55))
    felt = Surface("felt lining", lining(lift + height - wall, lift + wall), detail=0.8)
    strip = Surface("lamp strip", lamp((1.0, 0.7, 0.4), 9.0), flat=True)

    body = box((width, depth, height), (0, 0, lift + height / 2))
    opening = next(face for face in body.faces if face.normal.y < -0.9)
    bmesh.ops.inset_individual(body, faces=[opening], thickness=wall, depth=0, use_even_offset=True)
    pushed = bmesh.ops.extrude_face_region(body, geom=[opening])
    pushed_verts = [each for each in pushed["geom"] if isinstance(each, bmesh.types.BMVert)]
    bmesh.ops.translate(body, vec=(0, depth - wall, 0), verts=pushed_verts)
    # Extruding leaves the old face behind, which would seal the front shut.
    bmesh.ops.delete(body, geom=[opening], context="FACES_ONLY")
    cavity = [face for face in body.faces if face.calc_center_median().y > front_y + 0.01 and all(abs(vert.co.x) < width / 2 - 0.01 for vert in face.verts)]
    model.add(body, shell, bevel=0.03, inner=(cavity, felt))

    inner_top = lift + height - wall
    model.add(box((width - 2 * wall - 0.06, 0.025, 0.012), (0, front_y + 0.075, inner_top - 0.006)), strip, bevel=0.004, segments=2)
    for side in (-1, 1):
        for back in (-1, 1):
            model.add(cylinder(0.05, lift, (side * (width / 2 - 0.08), back * (depth / 2 - 0.08), 0), segments=24), fittings, bevel=0.01, segments=2)

    # A shelf halfway up: cash on it, gold on the floor below.
    shelf_z = lift + wall + (height - 2 * wall) * 0.5
    model.add(box((width - 2 * wall, depth - wall - 0.08, 0.018), (0, front_y + wall / 2 + depth / 2 + 0.02, shelf_z)), steel, bevel=0.005, segments=2)
    for x, high, turn in ((-0.17, 2, -6), (0.02, 3, 4), (0.2, 1, -3)):
        for layer in range(high):
            spin = Matrix.Translation((x + 0.006 * layer, 0.02, shelf_z + 0.009 + layer * 0.05)) @ Matrix.Rotation(math.radians(turn + layer * 5), 4, "Z")
            model.add(box((0.15, 0.08, 0.048), (0, 0, 0.024)), notes, bevel=0.004, segments=2, place=spin)
            model.add(box((0.036, 0.084, 0.051), (0, 0, 0.0245)), band, place=spin)
    floor_z = lift + wall
    for x, z in ((-0.19, 0), (0.0, 0), (0.19, 0), (-0.095, 1), (0.095, 1), (0.0, 2)):
        bar = prism(((-0.088, 0), (0.088, 0), (0.07, 0.06), (-0.07, 0.06)), -0.2, 0.1)
        model.add(bar, bullion, bevel=0.007, segments=2, place=Matrix.Translation((x, 0.02 + z * 0.02, floor_z + z * 0.06)))

    thick = 0.075
    face_y = front_y - 0.004 - thick
    door_y = face_y + thick / 2
    middle = lift + height / 2
    hinge = (width / 2 - 0.02, door_y, middle)
    door = model.part("door", hinge, turn=(56, "Z"))
    model.add(box((width - 0.03, thick, height - 0.03), (0, door_y, middle)), shell, bevel=0.022, part=door)
    # A raised steel panel in a brass line on the front, and a stepped plug behind that fills the opening when it's shut.
    model.add(box((width - 0.15, 0.012, height - 0.15), (0, face_y - 0.005, middle)), fittings, bevel=0.004, segments=2, part=door)
    model.add(box((width - 0.172, 0.022, height - 0.172), (0, face_y - 0.01, middle)), steel, bevel=0.009, segments=3, part=door)
    face_y -= 0.021
    plug = (width - 2 * wall - 0.03, height - 2 * wall - 0.03)
    model.add(box((plug[0], 0.05, plug[1]), (0, front_y + 0.02, middle)), steel, bevel=0.012, segments=3, part=door)
    model.add(box((plug[0] - 0.14, 0.012, plug[1] - 0.14), (0, front_y + 0.049, middle)), shell, bevel=0.005, segments=2, part=door)
    # Locking bolts out of the plug's free edge, short enough to clear the frame as the door shuts.
    for z in (middle - 0.22, middle, middle + 0.22):
        model.add(cylinder(0.022, 0.034, segments=20), fittings, bevel=0.006, segments=2, place=Matrix.Translation((-plug[0] / 2 + 0.004, front_y + 0.02, z)) @ Matrix.Rotation(math.radians(-90), 4, "Y"), part=door)
    for x in (-1, 1):
        for z in (-1, 1):
            model.add(cylinder(0.016, 0.01, segments=16), fittings, bevel=0.004, segments=2, place=facing_camera((x * (width / 2 - 0.125), face_y + 0.001, middle + z * (height / 2 - 0.125))), part=door)

    # The dial: ticks are little raised marks, not paint, so they stay crisp up close.
    dial_at = Vector((-0.03, face_y, middle + 0.13))
    dial = model.part("dial", dial_at, parent=door)
    model.add(cylinder(0.135, 0.016, segments=64), fittings, bevel=0.006, segments=2, place=facing_camera(dial_at), part=door)
    model.add(cylinder(0.118, 0.03, segments=64), dark, bevel=0.006, segments=2, place=facing_camera(dial_at), part=dial)
    for tick in range(50):
        big = tick % 5 == 0
        long = 0.026 if big else 0.014
        mark = box((0.0058 if big else 0.003, long, 0.002), (0, 0.108 - long / 2, 0.0305))
        model.add(mark, ink, place=facing_camera(dial_at) @ Matrix.Rotation(math.radians(tick * 7.2), 4, "Z"), part=dial)
    grip = lathe(((0, 0.03), (0.064, 0.03), (0.06, 0.04), (0.046, 0.046), (0.046, 0.08), (0.041, 0.086), (0, 0.086)), segments=40)
    model.add(grip, fittings, place=facing_camera(dial_at), part=dial)
    for notch in range(20):
        model.add(box((0.006, 0.006, 0.03), (0, 0.046, 0.063)), fittings, place=facing_camera(dial_at) @ Matrix.Rotation(math.radians(notch * 18), 4, "Z"), part=dial)
    model.add(prism(((-0.012, 0.0), (0.012, 0.0), (0.0, -0.022)), -0.008, 0), ink, place=Matrix.Translation(dial_at + Vector((0, 0, 0.16))), part=door)

    handle_at = Vector((-0.03, face_y, middle - 0.18))
    handle = model.part("handle", handle_at, parent=door)
    turned = facing_camera(handle_at)
    model.add(cylinder(0.062, 0.012, segments=40), fittings, bevel=0.004, segments=2, place=turned, part=door)
    hub = lathe(((0, 0), (0.036, 0), (0.036, 0.034), (0.046, 0.04), (0.046, 0.058), (0.036, 0.07), (0, 0.074)), segments=32)
    model.add(hub, fittings, place=turned, part=handle)
    for spoke in range(3):
        around = Matrix.Rotation(math.radians(90 + spoke * 120), 4, "Z")
        model.add(cylinder(0.0125, 0.125, segments=14), fittings, place=turned @ Matrix.Translation((0, 0, 0.048)) @ around @ Matrix.Rotation(math.radians(90), 4, "Y"), part=handle)
        ball = bmesh.new()
        bmesh.ops.create_uvsphere(ball, u_segments=18, v_segments=10, radius=0.026)
        model.add(ball, fittings, place=turned @ around @ Matrix.Translation((0.13, 0, 0.048)), part=handle)
    for z in (lift + 0.17, lift + height - 0.17):
        model.add(cylinder(0.026, 0.15, (width / 2 - 0.004, front_y - 0.04, z - 0.075), segments=24), fittings, bevel=0.007, segments=2)
    return model


def content_pipeline():
    """A film clapperboard standing up, its top stick snapped open on a steel hinge."""
    model = Model("content-pipeline")
    width, board_height, thick, stick = 1.0, 0.7, 0.055, 0.13
    fields = {
        "lines": (0.5, 0.29),
        "dividers": ((-0.17, 0.29, 0.5), (0.17, 0.29, 0.5), (0.0, 0.05, 0.29)),
        "words": (
            ("PROD.", (-0.375, 0.645), 0.058), ("ROLL", (-0.39, 0.46), 0.05), ("SCENE", (-0.075, 0.46), 0.05),
            ("TAKE", (0.255, 0.46), 0.05), ("DIRECTOR", (-0.33, 0.247), 0.05), ("CAMERA", (0.125, 0.247), 0.05),
        ),
    }
    chalk = (slate_chalk(width, board_height, fields, line=0.014), (0, board_height / 2), (width, board_height))
    board = Surface("slate", pale_slate(chalk), detail=1.6)
    steel = Surface("hinge steel", brushed((0.5, 0.51, 0.53), (0.8, 0.8, 0.82), wear=0.3, metal=0.6), detail=0.8)
    trim = Surface("frame", moulded((0.62, 0.61, 0.57), 0.4))

    model.add(box((width - 0.02, thick - 0.012, board_height - 0.02), (0, 0, board_height / 2)), board, bevel=0.008, segments=2)
    # A slim pale frame round the slate: its edges catch the light and draw the board's shape on a dark stage.
    rail = 0.02
    for z in (rail / 2, board_height - rail / 2):
        model.add(box((width, thick, rail), (0, 0, z)), trim, bevel=0.005, segments=2)
    for x in (-1, 1):
        model.add(box((rail, thick, board_height - 2 * rail + 0.004), (x * (width - rail) / 2, 0, board_height / 2)), trim, bevel=0.005, segments=2)

    lower_z, gap = board_height + 0.004, 0.004
    upper_z = lower_z + stick + gap
    hinge = (-width / 2 + 0.045, 0, lower_z + stick + gap / 2)
    top = model.part("stick", hinge, turn=(-24, "Y"))
    # The stripes lean opposite ways on the two sticks, so they meet in arrowheads when it claps shut.
    for z, slant, part in ((lower_z, 0.1, None), (upper_z, -0.1, top)):
        painted = Surface(f"stripes {z:.2f}", stripes(z, stick, slant), detail=1.4)
        model.add(box((width, thick, stick), (0, 0, z + stick / 2)), painted, bevel=0.007, segments=3, part=part)

    # Hinge hardware: a plate on each stick's front with two rivets, and the barrel they turn on.
    face = -thick / 2
    for z, part in ((lower_z + stick * 0.42, None), (upper_z + stick * 0.58, top)):
        model.add(box((0.13, 0.008, 0.07), (-width / 2 + 0.085, face - 0.003, z)), steel, bevel=0.003, segments=2, part=part)
        for x in (-width / 2 + 0.05, -width / 2 + 0.12):
            model.add(cylinder(0.012, 0.007, segments=14), steel, bevel=0.003, segments=2, place=facing_camera((x, face - 0.007, z)), part=part)
    for radius, long in ((0.028, thick + 0.026), (0.014, thick + 0.04)):
        model.add(cylinder(radius, long, (0, 0, -long / 2), segments=24), steel, bevel=0.005, segments=2, place=facing_camera(hinge))
    return model


def big_bro_pager():
    """A chunky nineties pager leaning back on its belt clip: two-tone case, a green backlit window, rubber buttons, a key ring."""
    model = Model("big-bro-pager")
    width, height, thick = 0.96, 0.62, 0.25
    front = -thick / 2
    teal = Surface("teal case", moulded((0.018, 0.2, 0.215), 0.24))
    graphite = Surface("graphite case", moulded((0.1, 0.112, 0.125), 0.42))
    gloss = Surface("window frame", moulded((0.02, 0.026, 0.03), 0.12))
    chrome = Surface("chrome", brushed((0.62, 0.64, 0.66), (0.9, 0.9, 0.92), wear=0.3, gloss=0.16, metal=0.7))
    pale = Surface("pale rubber", moulded((0.6, 0.62, 0.58), 0.62))
    red = Surface("red rubber", moulded((0.6, 0.035, 0.055), 0.55))
    lit = Surface("screen", glowing((0.4, 0.66, 0.26), 0.6), flat=True)

    # The case leans about its bottom back edge; everything on it leans along, so its parts move in plain directions.
    lean = 14
    model.part(model.name, (0, thick / 2, 0), turn=(-lean, "X"))
    screen_at = (-0.03, front - 0.006, 0.405)
    screen = model.part("screen", screen_at)
    left = model.part("button-left", (0.1, front - 0.004, 0.145))
    right = model.part("button-right", (0.33, front - 0.004, 0.145))

    middle = height / 2
    model.add(prism(rounded(width, height, 0.11, (0, middle), corner=8), front, 0.03), teal, bevel=0.05, segments=5)
    model.add(prism(rounded(width - 0.012, height - 0.012, 0.105, (0, middle), corner=8), 0.022, 0.042), chrome, bevel=0.004, segments=1)
    model.add(prism(rounded(width, height, 0.11, (0, middle), corner=8), 0.034, thick / 2), graphite, bevel=0.035, segments=4)
    # Grip ribs down both ends.
    for side in (-1, 1):
        for number in range(6):
            model.add(box((0.016, 0.105, 0.022), (side * width / 2, -0.03, 0.17 + number * 0.055)), teal, bevel=0.007, segments=2)

    # The window: a chrome line, a glossy frame, and the lit face sunk inside it.
    across, up = screen_at[0], screen_at[2]
    model.add(prism(rounded(0.79, 0.285, 0.05, (across, up)), front - 0.012, front + 0.02), chrome, bevel=0.006, segments=2)
    model.add(prism(rounded(0.76, 0.255, 0.038, (across, up)), front - 0.02, front + 0.02), gloss, bevel=0.005, segments=2)
    frame = cells([across - 0.345, across - 0.315, across + 0.315, across + 0.345], [front - 0.032, front - 0.01], [up - 0.1, up - 0.08, up + 0.08, up + 0.1], lambda x, y, z: abs(x - across) > 0.315 or abs(z - up) > 0.08)
    model.add(frame, gloss, bevel=0.007, segments=2)
    face = bmesh.new()
    corners = [face.verts.new((across + x * 0.316, front - 0.0215, up + z * 0.081)) for x, z in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    face.faces.new(corners)
    model.add(face, lit, part=screen)

    for name, x, rubber in ((left, 0.1, pale), (right, 0.33, red)):
        model.add(prism(rounded(0.205, 0.118, 0.058, (x, 0.145)), front - 0.006, front + 0.02), gloss, bevel=0.005, segments=2)
        model.add(prism(rounded(0.176, 0.09, 0.044, (x, 0.145)), front - 0.04, front + 0.012), rubber, bevel=0.016, segments=4, part=name)
    # The speaker: slots, each a dark inlay in the case.
    for number in range(4):
        model.add(prism(rounded(0.25, 0.015, 0.007, (-0.25, 0.095 + number * 0.034), corner=3), front - 0.0025, front + 0.01), gloss)

    # Belt clip: a sprung steel plate hinged high on the back; its foot reaches the floor and holds the lean.
    model.add(box((0.34, 0.05, 0.06), (0, thick / 2 + 0.02, 0.47)), graphite, bevel=0.012, segments=2)
    model.add(cylinder(0.024, 0.4, segments=20), chrome, bevel=0.005, segments=2, place=Matrix.Translation((-0.2, thick / 2 + 0.05, 0.47)) @ Matrix.Rotation(math.radians(90), 4, "Y"))
    top, foot = Vector((0, thick / 2 + 0.06, 0.49)), Vector((0, thick / 2 + 0.2, 0.052))
    slope = math.atan2(foot.y - top.y, top.z - foot.z)
    model.add(prism(rounded(0.3, (top - foot).length, 0.05, (0, -(top - foot).length / 2)), -0.01, 0.01), chrome, bevel=0.006, segments=2, place=Matrix.Translation(top) @ Matrix.Rotation(slope, 4, "X"))

    # A lug on the shoulder and the split ring for keys through it.
    lug = Vector((-0.335, 0.03, height))
    model.add(prism(link(0.03, 0.026, 0.028), 0.012, 0.05), graphite, bevel=0.006, segments=2, place=Matrix.Translation(lug) @ Matrix.Rotation(math.radians(90), 4, "Z") @ Matrix.Translation((0, -0.031, 0)))
    for turn, wide in ((0, 0.082), (5, 0.08)):
        loop = lathe([(wide + 0.0085 * math.cos(math.radians(angle)), 0.0085 * math.sin(math.radians(angle))) for angle in range(0, 360, 45)], segments=36, closed=True)
        model.add(loop, chrome, place=Matrix.Translation((lug.x, lug.y, lug.z + 0.085)) @ Matrix.Rotation(math.radians(-14 + turn), 4, "Z") @ Matrix.Rotation(math.radians(78 + turn), 4, "X"))
    return model


def demo_day():
    """A friendly little robot arm on a wooden workbench, caught reaching over a stack of blocks."""
    model = Model("demo-day")
    oak = Surface("bench wood", polished_wood((0.2, 0.088, 0.034), (0.38, 0.19, 0.08), 0.45, along="X"))
    legs = Surface("leg wood", polished_wood((0.15, 0.065, 0.027), (0.29, 0.14, 0.06), 0.5))
    white = Surface("white enamel", moulded((0.78, 0.77, 0.72), 0.24))
    blue = Surface("blue enamel", moulded((0.045, 0.2, 0.62), 0.24))
    joint = Surface("dark joints", moulded((0.075, 0.082, 0.092), 0.38, metal=0.3))
    bolts = Surface("brass", brass)
    pad = Surface("rubber pads", moulded((0.05, 0.054, 0.06), 0.8))

    bench, board = 0.2, 0.055
    # The bench: a thick top on four square legs, aprons between them.
    for number in range(3):
        model.add(box((0.86, 0.166, board), (0, (number - 1) * 0.17, bench - board / 2)), oak, bevel=0.009, segments=3)
    for x in (-1, 1):
        for y in (-1, 1):
            model.add(box((0.085, 0.085, bench - board), (x * 0.36, y * 0.185, (bench - board) / 2)), legs, bevel=0.008, segments=2)
        model.add(box((0.04, 0.3, 0.06), (x * 0.36, 0, bench - board - 0.034)), legs, bevel=0.005, segments=2)
    for y in (-1, 1):
        model.add(box((0.65, 0.035, 0.06), (0, y * 0.195, bench - board - 0.034)), legs, bevel=0.005, segments=2)

    stand = Vector((-0.235, 0.06, bench))
    shoulder_up, upper, lower, grip = 0.23, 0.33, 0.29, 0.19
    turn, lean = 58, 24
    block = 0.105
    # The elbow bends just enough for the fingers to sit round the top block of the stack.
    wrist_z = bench + block * 1.5 + grip
    reach_z = bench + shoulder_up + upper * math.cos(math.radians(lean))
    down = math.degrees(math.acos((wrist_z - reach_z) / lower))

    base = stand + Vector((0, 0, 0.05))
    shoulder = stand + Vector((0, 0, shoulder_up))
    elbow = shoulder + Vector((0, 0, upper))
    wrist = elbow + Vector((0, 0, lower))
    # Zero is the arm straight up. Turning about X tips it toward the front.
    turret = model.part("turret", base, turn=(turn, "Z"))
    arm = model.part("arm", shoulder, parent=turret, turn=(lean, "X"))
    forearm = model.part("forearm", elbow, parent=arm, turn=(down - lean, "X"))
    hand = model.part("hand", wrist, parent=forearm, turn=(180 - down, "X"))

    model.add(cylinder(0.15, 0.03, stand, segments=48), joint, bevel=0.007, segments=2)
    model.add(cylinder(0.128, 0.022, stand + Vector((0, 0, 0.026)), segments=48), blue, bevel=0.006, segments=2)
    for number in range(6):
        angle = math.radians(number * 60 + 30)
        model.add(cylinder(0.0115, 0.012, stand + Vector((0.139 * math.cos(angle), 0.139 * math.sin(angle), 0.028)), segments=6), bolts, bevel=0.003, segments=1)

    # Turned so an XZ outline lies in the plane the arm swings in.
    def side_on(at):
        return Matrix.Translation(at) @ Matrix.Rotation(math.radians(90), 4, "Z")

    def across(at, radius, long, surface, part, bevel=0.006):
        axle = Matrix.Translation(at + Vector((-long / 2, 0, 0))) @ Matrix.Rotation(math.radians(90), 4, "Y")
        model.add(cylinder(radius, long, segments=32), surface, bevel=bevel, segments=3, place=axle, part=part)

    model.add(lathe(((0, 0), (0.105, 0), (0.113, 0.012), (0.113, 0.04), (0.098, 0.062), (0.06, 0.07), (0, 0.07)), segments=48), white, place=Matrix.Translation(base), part=turret)
    for side in (-1, 1):
        cheek = link(0.062, 0.062, shoulder_up - 0.05 - 0.05)
        model.add(prism(cheek, side * 0.07 - 0.0125, side * 0.07 + 0.0125), white, bevel=0.007, segments=2, place=side_on(base + Vector((0, 0, 0.05))), part=turret)
    across(shoulder, 0.043, 0.186, joint, turret)
    across(shoulder, 0.017, 0.2, bolts, turret, 0.004)

    model.add(prism(link(0.062, 0.05, upper), -0.05, 0.05), white, bevel=0.018, segments=4, place=side_on(shoulder), part=arm)
    model.add(prism(link(0.032, 0.026, upper - 0.17), -0.054, 0.054), blue, bevel=0.006, segments=2, place=side_on(shoulder + Vector((0, 0, 0.09))), part=arm)

    for side in (-1, 1):
        model.add(prism(link(0.053, 0.043, lower), side * 0.0665 - 0.0125, side * 0.0665 + 0.0125), white, bevel=0.007, segments=2, place=side_on(elbow), part=forearm)
    model.add(prism(rounded(0.07, lower - 0.15, 0.02, (0, lower / 2)), -0.056, 0.056), blue, bevel=0.006, segments=2, place=side_on(elbow), part=forearm)
    across(elbow, 0.036, 0.176, joint, forearm)
    across(elbow, 0.0145, 0.19, bolts, forearm, 0.004)
    across(wrist, 0.03, 0.172, joint, forearm)
    across(wrist, 0.012, 0.184, bolts, forearm, 0.003)

    model.add(prism(link(0.044, 0.04, 0.06), -0.048, 0.048), white, bevel=0.012, segments=3, place=side_on(wrist), part=hand)
    model.add(box((0.21, 0.075, 0.042), wrist + Vector((0, 0, 0.104))), blue, bevel=0.012, segments=3, part=hand)
    for side, name in ((-1, "finger-left"), (1, "finger-right")):
        inner = block / 2 + 0.004
        root = wrist + Vector((side * (inner + 0.019), 0, 0.12))
        finger = model.part(name, root, parent=hand)
        model.add(box((0.03, 0.052, 0.03), root + Vector((0, 0, 0.008))), joint, bevel=0.006, segments=2, part=finger)
        model.add(box((0.022, 0.056, 0.1), root + Vector((side * 0.003, 0, 0.06))), white, bevel=0.008, segments=3, part=finger)
        model.add(box((0.011, 0.046, 0.055), root + Vector((side * -0.0125, 0, 0.076))), pad, bevel=0.003, segments=2, part=finger)

    # The blocks stand under the hand, square to it.
    out = upper * math.sin(math.radians(lean)) + lower * math.sin(math.radians(down))
    pile = stand + Vector((math.sin(math.radians(turn)) * out, -math.cos(math.radians(turn)) * out, 0))
    square = Matrix.Translation(pile) @ Matrix.Rotation(math.radians(turn), 4, "Z")
    model.add(box((block * 1.12, block * 1.12, block), (0, 0, block / 2)), white, bevel=0.01, segments=3, place=square @ Matrix.Rotation(math.radians(12), 4, "Z"))
    model.add(box((block,) * 3, (0, 0, block * 1.5)), blue, bevel=0.01, segments=3, place=square)
    model.add(box((block,) * 3, (0, 0, block / 2)), oak, bevel=0.01, segments=3, place=Matrix.Translation((0.335, 0.11, bench)) @ Matrix.Rotation(math.radians(-24), 4, "Z"))
    return model


def year_2029():
    """One bay of an old brick warehouse, its shutter stuck half up, and robots standing in the dark behind it."""
    model = Model("year-2029")
    ground = 0.035
    wide, deep, eaves = 0.84, 0.56, 0.52
    front = -0.24
    back = front + deep
    door, door_high = 0.5, 0.4
    lamp_at = Vector((0, front - 0.105, ground + door_high + 0.118))
    spill = (tuple(lamp_at + Vector((0, 0, -0.02))), 0.34, (0.34, 0.38, 0.4))
    sign_at, sign_size = (0, ground + 0.625), (0.4, 0.1)
    faded = (mask("sign", 4.0, 1.0, [], [("2029", (0, 0), 1.25)], pixels=768), sign_at, sign_size)
    brick = Surface("brick", old_brick(spill, faded), detail=1.4)
    coping = Surface("coping", moulded((0.36, 0.335, 0.295), 0.85))
    concrete = Surface("yard", yard(spill))
    sheet = Surface("shutter", rusting((0.22, 0.31, 0.32), spill=spill), detail=1.2)
    roofing = Surface("roof sheets", rusting((0.22, 0.235, 0.245), streaks=0.65))
    iron = Surface("iron", moulded((0.12, 0.13, 0.14), 0.5, metal=0.4))
    drum = Surface("oil drum", rusting((0.06, 0.2, 0.33), streaks=0.9))
    crate = Surface("crate", polished_wood((0.33, 0.2, 0.11), (0.52, 0.35, 0.2), 0.75, along="X"))
    pane = Surface("dusty glass", moulded((0.16, 0.22, 0.25), 0.2))
    inside = Surface("inside", gloom((0.0, front + 0.17, ground + 0.16)), detail=0.5)
    machine = Surface("machines", gloom((0.0, front + 0.05, ground + 0.16)), detail=0.5)
    cold = Surface("eyes", glowing((0.62, 0.86, 1.0), 5.0), flat=True)
    bulb = Surface("lamp glow", glowing((0.86, 0.95, 1.0), 4.0), flat=True)

    model.add(box((1.0, 0.82, ground), (0, -0.05, ground / 2)), concrete, bevel=0.009, segments=2)

    # Front wall: a stepped parapet with the door cut out of it. The other walls stop at the eaves.
    half, wall = wide / 2, 0.055
    outline = [(-half, 0), (-door / 2, 0), (-door / 2, door_high), (door / 2, door_high), (door / 2, 0), (half, 0), (half, 0.545), (0.27, 0.545), (0.27, 0.69), (-0.27, 0.69), (-0.27, 0.545), (-half, 0.545)]
    up = Matrix.Translation((0, 0, ground))
    model.add(prism(outline, front, front + wall), brick, bevel=0.005, segments=1, place=up)
    for x in (-1, 1):
        model.add(box((wall, deep - wall, eaves), (x * (half - wall / 2), front + wall + (deep - wall) / 2, eaves / 2)), brick, bevel=0.005, segments=1, place=up)
        model.add(box((0.075, 0.03, 0.5), (x * (half - 0.0375), front - 0.011, 0.25)), brick, bevel=0.005, segments=1, place=up)
        model.add(box((half - 0.27 + 0.02, wall + 0.035, 0.024), (x * (half + 0.27 + 0.02) / 2, front + wall / 2 - 0.004, 0.557)), coping, bevel=0.006, segments=2, place=up)
    model.add(box((wide - 2 * wall, wall, eaves), (0, back - wall / 2, eaves / 2)), brick, bevel=0.005, segments=1, place=up)
    model.add(box((0.58, wall + 0.035, 0.026), (0, front + wall / 2 - 0.004, 0.703)), coping, bevel=0.007, segments=2, place=up)

    # A shallow curved roof in corrugated sheets behind the parapet.
    def bow(x):
        return eaves + 0.13 * (1 - (x / (half + 0.02)) ** 2)

    waves = 44
    over = [((number / waves * 2 - 1) * (half + 0.02), 0) for number in range(waves + 1)]
    top = [(x, bow(x) + (0.011 if number % 2 else 0)) for number, (x, _) in enumerate(over)]
    model.add(prism(top + [(half + 0.02, eaves - 0.015), (-half - 0.02, eaves - 0.015)], front + wall - 0.004, back + 0.025), roofing, place=up)
    vent = Matrix.Translation((0.2, 0.1, ground + bow(0.2)))
    model.add(cylinder(0.035, 0.1, (0, 0, -0.02), segments=20), sheet, bevel=0.004, segments=1, place=vent)
    model.add(cylinder(0.055, 0.035, (0, 0, 0.09), segments=20, top_radius=0.012), sheet, bevel=0.004, segments=1, place=vent)

    # The dark inside, a hair in from the walls so no lit brick shows through the door.
    room, room_deep = wide - 2 * wall - 0.004, deep - 2 * wall - 0.004
    centre_y = front + wall + room_deep / 2 + 0.002
    model.add(box((room, room_deep, 0.004), (0, centre_y, 0.003)), inside, place=up)
    model.add(box((room, 0.004, eaves - 0.02), (0, back - wall - 0.004, eaves / 2)), inside, place=up)
    for x in (-1, 1):
        model.add(box((0.004, room_deep, eaves - 0.02), (x * room / 2, centre_y, eaves / 2)), inside, place=up)
    model.add(box((room, room_deep, 0.004), (0, centre_y, eaves - 0.02)), inside, place=up)

    # Door frame and lintel.
    for x in (-1, 1):
        model.add(box((0.026, 0.03, door_high), (x * (door / 2 + 0.006), front - 0.004, door_high / 2)), iron, bevel=0.005, segments=2, place=up)
    model.add(box((door + 0.11, 0.036, 0.05), (0, front - 0.006, door_high + 0.02)), coping, bevel=0.006, segments=2, place=up)

    # The shutter runs just behind the front wall, so it disappears up behind the lintel.
    line = front + wall + 0.014
    shutter = model.part("shutter", (0, line, ground), offset=(0, 0, 0.225))
    slats = 9
    slat = (door_high + 0.02 - 0.03) / slats
    for number in range(slats):
        model.add(box((door + 0.012, 0.018, slat - 0.002), (0, line, 0.03 + slat * (number + 0.5))), sheet, bevel=0.0085, segments=3, place=up, part=shutter)
    model.add(box((door + 0.004, 0.026, 0.032), (0, line, 0.016)), iron, bevel=0.005, segments=2, place=up, part=shutter)
    model.add(box((0.09, 0.012, 0.012), (0, line - 0.018, 0.018)), coping, bevel=0.004, segments=2, place=up, part=shutter)

    # Three machines waiting at different heights; only their eyes really show.
    eyes = model.part("eyes", (0, front + wall + 0.09, ground + 0.15))
    for x, y, z, size, tilt in ((-0.135, 0.13, 0.152, 1.0, 5), (0.035, 0.105, 0.105, 0.9, 0), (0.165, 0.15, 0.165, 1.05, -7)):
        stands = up @ Matrix.Translation((x, front + wall + y, z)) @ Matrix.Rotation(math.radians(tilt), 4, "Y")
        model.add(box((0.11 * size, 0.07, 0.085 * size), (0, 0.045, 0)), machine, bevel=0.018, segments=3, place=stands)
        model.add(box((0.15 * size, 0.07, z), (0, 0.055, -z / 2 - 0.045 * size)), machine, bevel=0.012, segments=2, place=up @ Matrix.Translation((x, front + wall + y, z)))
        for side in (-1, 1):
            model.add(prism(rounded(0.03 * size, 0.022 * size, 0.01 * size, (side * 0.025 * size, 0.004), corner=4), -0.002, 0.012), cold, place=stands, part=eyes)

    # The lamp over the door: a bracket, a hood, the bulb, and a cage round it.
    lamp_part = model.part("lamp", lamp_at)
    model.add(box((0.05, 0.012, 0.05), (0, front - 0.005, lamp_at.z + 0.045)), iron, bevel=0.004, segments=1)
    model.add(box((0.014, 0.1, 0.014), (0, front - 0.055, lamp_at.z + 0.05)), iron, bevel=0.004, segments=1)
    model.add(cylinder(0.062, 0.03, lamp_at + Vector((0, 0, 0.022)), segments=28, top_radius=0.02), sheet, bevel=0.004, segments=1)
    globe = bmesh.new()
    bmesh.ops.create_uvsphere(globe, u_segments=16, v_segments=10, radius=0.029)
    model.add(globe, bulb, place=Matrix.Translation(lamp_at) @ Matrix.Diagonal((1, 1, 1.15, 1)), part=lamp_part)
    for angle in (0, 90):
        hoop = lathe([(0.037 + 0.003 * math.cos(math.radians(step)), 0.003 * math.sin(math.radians(step))) for step in range(0, 360, 90)], segments=20, closed=True)
        model.add(hoop, iron, place=Matrix.Translation(lamp_at) @ Matrix.Rotation(math.radians(angle), 4, "Z") @ Matrix.Rotation(math.radians(90), 4, "X"))
    ring = lathe([(0.037 + 0.003 * math.cos(math.radians(step)), 0.003 * math.sin(math.radians(step))) for step in range(0, 360, 90)], segments=20, closed=True)
    model.add(ring, iron, place=Matrix.Translation(lamp_at + Vector((0, 0, -0.006))))

    # Side windows, a downpipe, and what got left in the yard.
    for x in (-1, 1):
        for y in (-0.06, 0.15):
            out = Matrix.Translation((x * half, y, ground + 0.2)) @ Matrix.Rotation(math.radians(x * 90), 4, "Z")
            window(model, coping, pane, out, width=0.1, height=0.17)
    pipe = (half + 0.018, front + 0.02)
    model.add(cylinder(0.013, eaves, (*pipe, ground), segments=12), iron)
    for z in (0.1, 0.3, 0.5):
        model.add(cylinder(0.018, 0.014, (*pipe, ground + z), segments=12), iron, bevel=0.003, segments=1)

    barrel = Matrix.Translation((0.37, front - 0.125, ground))
    ribs = [(0, 0), (0.062, 0), (0.066, 0.004), (0.066, 0.012), (0.062, 0.016)]
    for z in (0.055, 0.108):
        ribs += [(0.062, z - 0.008), (0.067, z), (0.062, z + 0.008)]
    ribs += [(0.062, 0.148), (0.066, 0.152), (0.066, 0.162), (0.06, 0.164), (0.058, 0.156), (0, 0.156)]
    model.add(lathe(ribs, segments=32), drum, place=barrel)
    box_at = Matrix.Translation((-0.355, front - 0.12, ground)) @ Matrix.Rotation(math.radians(16), 4, "Z")
    size = 0.135
    model.add(box((size - 0.012, size - 0.012, size - 0.008), (0, 0, size / 2)), crate, place=box_at)
    for z in (0.016, size - 0.016):
        for turn in (0, 90, 180, 270):
            model.add(box((size + 0.006, 0.012, 0.03), (0, -size / 2, z)), crate, bevel=0.003, segments=1, place=box_at @ Matrix.Rotation(math.radians(turn), 4, "Z"))
    for turn in (0, 90, 180, 270):
        model.add(box((0.026, 0.01, size - 0.05), (-size / 2 + 0.016, -size / 2 + 0.001, size / 2)), crate, bevel=0.003, segments=1, place=box_at @ Matrix.Rotation(math.radians(turn), 4, "Z"))
    return model


def approval_desk():
    """A heavy rubber stamp with a turned handle, resting on its open ink pad beside a small stack of blank paper."""
    model = Model("approval-desk")
    hide = Surface("green leather", leather((0.045, 0.2, 0.115)), detail=1.2)
    border = Surface("dark leather", leather((0.1, 0.05, 0.03)))
    fittings = Surface("brass", brass)
    handle_wood = Surface("handle wood", polished_wood((0.13, 0.035, 0.016), (0.34, 0.115, 0.045), 0.1), detail=1.4)
    block_wood = Surface("block wood", polished_wood((0.13, 0.035, 0.016), (0.3, 0.1, 0.04), 0.18, along="X"), detail=1.2)
    tin = Surface("tin", moulded((0.6, 0.6, 0.57), 0.24, metal=0.5))
    felt = Surface("ink pad", inked_felt)
    rubber = Surface("rubber", moulded((0.16, 0.055, 0.06), 0.7))

    width, deep, slab = 0.9, 0.62, 0.03
    model.add(plate(rounded(width, deep, 0.035), 0, slab), border, bevel=0.008, segments=3)
    model.add(plate(rounded(width - 0.07, deep - 0.07, 0.02), 0.01, slab + 0.004), hide, bevel=0.004, segments=2)
    # A fine brass line between the two leathers, and brass corners that catch the light.
    for y in (-1, 1):
        model.add(box((width - 0.066, 0.004, 0.004), (0, y * (deep / 2 - 0.034), slab + 0.002)), fittings)
    for x in (-1, 1):
        model.add(box((0.004, deep - 0.066, 0.004), (x * (width / 2 - 0.034), 0, slab + 0.002)), fittings)
    for turn, x, y in ((0, 1, 1), (90, -1, 1), (180, -1, -1), (270, 1, -1)):
        corner = [(0.004, 0.004), (-0.1, 0.004), (0.004, -0.1)]
        model.add(plate(corner, -0.001, slab + 0.007), fittings, bevel=0.004, segments=2, place=Matrix.Translation((x * width / 2, y * deep / 2, 0.001)) @ Matrix.Rotation(math.radians(turn), 4, "Z"))
    top = slab + 0.004

    # The ink pad: an open tin, its lid tipped back on the hinge behind it.
    pad_at = Vector((-0.2, -0.015, top))
    pad_turn = Matrix.Translation(pad_at) @ Matrix.Rotation(math.radians(6), 4, "Z")
    long, short, high = 0.37, 0.29, 0.05
    tray, _ = hollowed(plate(rounded(long, short, 0.03), 0, high), 0.01, 0.03)
    model.add(tray, tin, bevel=0.003, segments=2, place=pad_turn)
    model.add(plate(rounded(long - 0.026, short - 0.026, 0.022), 0.015, high - 0.006), felt, bevel=0.007, segments=2, place=pad_turn)
    lid, _ = hollowed(plate(rounded(long + 0.008, short + 0.008, 0.032), 0, 0.032), 0.009, 0.024)
    lid_place = pad_turn @ Matrix.Translation((0, short / 2 + 0.006, high - 0.004)) @ Matrix.Rotation(math.radians(68), 4, "X") @ Matrix.Translation((0, short / 2 + 0.004, -0.032))
    model.add(lid, tin, bevel=0.003, segments=2, place=lid_place)
    for x in (-0.11, 0.11):
        model.add(cylinder(0.008, 0.06, segments=12), fittings, bevel=0.002, segments=1, place=pad_turn @ Matrix.Translation((x - 0.03, short / 2 + 0.005, high - 0.004)) @ Matrix.Rotation(math.radians(90), 4, "Y"))

    # Blank paper: a few squared-up stacks, each a touch off the last.
    paper_at = Vector((0.225, -0.01, top))
    sheets = Surface("cream paper", paper_edges(top, 0.0035))
    layers = ((-3, 0.0, 0.0), (-2, 0.003, 0.002), (2, 0.004, 0.003), (1, 0.001, -0.002), (-1, -0.004, 0.002), (0, 0.002, 0.0), (4, 0.002, -0.004))
    thick = 0.0068
    for number, (turn, x, y) in enumerate(layers):
        model.add(box((0.285, 0.39, thick - 0.0004), (0, 0, thick / 2)), sheets, bevel=0.0012, segments=1, place=Matrix.Translation(paper_at + Vector((x, y, number * thick))) @ Matrix.Rotation(math.radians(turn), 4, "Z"))
    model.part("paper", paper_at + Vector((0, 0, len(layers) * thick)))

    # The stamp, modelled standing on the pad with its rubber face at the origin of its part.
    foot = pad_at + Vector((0, 0, high - 0.005))
    stamp = model.part("stamp", foot, turn=(12, "Z"))
    stands = Matrix.Translation(foot)
    # The handle and collar are drawn a size up from the block: heavy in the hand, and easy to read from far off.
    tall = stands @ Matrix.Translation((0, 0, 0.072)) @ Matrix.Scale(1.25, 4) @ Matrix.Translation((0, 0, -0.072))
    model.add(plate(rounded(0.235, 0.165, 0.018), 0, 0.016), rubber, bevel=0.002, segments=1, place=stands, part=stamp)
    model.add(plate(rounded(0.26, 0.19, 0.026), 0.014, 0.075), block_wood, bevel=0.012, segments=4, place=stands, part=stamp)
    model.add(plate(rounded(0.264, 0.194, 0.027), 0.03, 0.041), fittings, bevel=0.003, segments=2, place=stands, part=stamp)
    collar = ((0, 0.072), (0.07, 0.072), (0.074, 0.077), (0.074, 0.086), (0.066, 0.093), (0.05, 0.097), (0.046, 0.104), (0.046, 0.122), (0.052, 0.127), (0.052, 0.137), (0.046, 0.142), (0, 0.142))
    model.add(lathe(collar, segments=40), fittings, place=tall, part=stamp)
    turned = [(0, 0.138), (0.04, 0.138), (0.041, 0.15), (0.036, 0.175), (0.033, 0.205), (0.036, 0.235), (0.046, 0.262), (0.062, 0.288), (0.077, 0.315), (0.085, 0.345), (0.085, 0.372), (0.077, 0.4), (0.06, 0.422), (0.036, 0.436), (0.014, 0.441), (0, 0.4415)]
    model.add(lathe(turned, segments=48), handle_wood, place=tall, part=stamp)
    model.add(lathe(((0, 0.438), (0.02, 0.438), (0.018, 0.445), (0.008, 0.449), (0, 0.45)), segments=20), fittings, place=tall, part=stamp)
    return model


MODELS = {
    "hall": hall,
    "classroom": classroom,
    "boxcutter": boxcutter,
    "money-crew": money_crew,
    "content-pipeline": content_pipeline,
    "big-bro-pager": big_bro_pager,
    "demo-day": demo_day,
    "year-2029": year_2029,
    "approval-desk": approval_desk,
}


# ---- Baking: procedural surfaces into image textures glTF can carry ----

def unwrap(solid, surfaces):
    """Lays the baked surfaces out on one atlas; glass bakes nothing, so it gets no room."""
    bpy.context.view_layer.objects.active = solid
    solid.select_set(True)
    if any(not surface.baked or surface.detail != 1.0 for surface in surfaces if not surface.glass):
        unwrap_by_detail(solid, surfaces)
        return
    glass = {index for index, surface in enumerate(surfaces) if surface.glass}
    for face in solid.data.polygons:
        face.select = face.material_index not in glass
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.004, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")


def unwrap_by_detail(solid, surfaces):
    """Unwraps one surface at a time, scales each to its share of the atlas, then packs them all together."""
    mesh = solid.data
    of_face = numpy.empty(len(mesh.polygons), dtype=numpy.int32)
    mesh.polygons.foreach_get("material_index", of_face)
    of_loop = numpy.repeat(of_face, [face.loop_total for face in mesh.polygons])
    for index, surface in enumerate(surfaces):
        if not (of_face == index).any():
            continue
        select_faces(mesh, of_face == index)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.0, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
        bpy.ops.object.mode_set(mode="OBJECT")
        if surface.flat:
            continue
        layout = numpy.empty(len(mesh.loops) * 2, dtype=numpy.float32)
        mesh.uv_layers.active.data.foreach_get("uv", layout)
        layout = layout.reshape(-1, 2)
        covered = sum(area_of([layout[loop] for loop in face.loop_indices]) for face in mesh.polygons if face.material_index == index)
        real = sum(face.area for face in mesh.polygons if face.material_index == index)
        layout[of_loop == index] *= surface.detail * math.sqrt(real / max(covered, 1e-9))
        mesh.uv_layers.active.data.foreach_set("uv", layout.ravel())
    baked = [index for index, surface in enumerate(surfaces) if surface.baked]
    select_faces(mesh, numpy.isin(of_face, baked))
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.context.tool_settings.use_uv_select_sync = True
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method="FRACTION", margin=0.003)
    bpy.ops.object.mode_set(mode="OBJECT")


def select_faces(mesh, chosen):
    bpy.context.tool_settings.mesh_select_mode = (False, False, True)
    mesh.vertices.foreach_set("select", [False] * len(mesh.vertices))
    mesh.edges.foreach_set("select", [False] * len(mesh.edges))
    mesh.polygons.foreach_set("select", chosen)


def area_of(corners):
    return abs(sum(one[0] * two[1] - two[0] * one[1] for one, two in zip(corners, corners[1:] + corners[:1]))) / 2


def bake_pass(solid, surfaces, kind, source):
    """Bakes one pass to a float image. source(surface) gives the socket or value to show, or None for a BSDF pass."""
    image = bpy.data.images.new(f"bake {kind}", BAKE_SIZE, BAKE_SIZE, float_buffer=True, is_data=True)
    for surface in surfaces:
        if not surface.baked:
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
            # A plain value doesn't replace the last pass's wire, so "no metal" baked as that pass's roughness.
            # Hall and classroom were approved looking that way, so only models with parts get it right.
            if p.has_parts and show.inputs["Color"].is_linked:
                p.tree.links.remove(show.inputs["Color"].links[0])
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
        if not surface.baked:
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
    glowing = [surface for surface in surfaces if surface.baked and isinstance(surface.painted.get("glow", (None,))[0], bpy.types.NodeSocket)]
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
    return glowing


def share_materials(solid, surfaces, glowing):
    """Every baked surface wears the same textures, so one material can draw them all: far fewer draws per frame.
    Surfaces that glow by a plain colour keep their own."""
    shared = [surface for surface in surfaces if surface.baked and (surface in glowing or "glow" not in surface.painted)]
    if not shared:
        return
    keeper = surfaces.index(next((surface for surface in shared if surface in glowing), shared[0]))
    numbers = {surfaces.index(surface) for surface in shared}
    for face in solid.data.polygons:
        if face.material_index in numbers:
            face.material_index = keeper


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

    if surface.flat:
        shader.inputs["Base Color"].default_value = (*surface.painted["colour"], 1.0)
        shader.inputs["Roughness"].default_value = surface.painted["roughness"]
        shader.inputs["Metallic"].default_value = surface.painted["metal"]
        if "glow" in surface.painted:
            shader.inputs["Emission Color"].default_value = (*surface.painted["glow"][0], 1.0)
            shader.inputs["Emission Strength"].default_value = surface.painted["glow"][1]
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
    glowing = bake(solid, model.surfaces)
    if model.parts:
        share_materials(solid, model.surfaces, glowing)
        model.split(solid)
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format="GLB",
        export_draco_mesh_compression_enable=False,
        export_animations=False,
        export_cameras=False,
        export_lights=False,
        export_apply=True,
        export_image_format="JPEG",
        export_jpeg_quality=80 if model.parts else 86,
    )
    shutil.rmtree(SCRATCH, ignore_errors=True)
    print(f"model-object: {name} has {triangles} triangles, {os.path.getsize(out) / 1024:.0f} KB")


main()
