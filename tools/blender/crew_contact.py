"""Lay crew portraits side by side on Home's night colour, to check them as a set.

blender -b -P tools/blender/crew_contact.py -- <out.png> <cols> <portrait.png>...
"""
import bpy, sys
import numpy as np

argv = sys.argv[sys.argv.index("--") + 1:]
out, cols, paths = argv[0], int(argv[1]), argv[2:]
NIGHT = np.array([0x0b, 0x0a, 0x09]) / 255

images = []
for p in paths:
    im = bpy.data.images.load(p)
    w, h = im.size
    px = np.array(im.pixels[:], dtype=np.float32).reshape(h, w, 4)
    images.append(px)
h, w = images[0].shape[:2]
rows = (len(images) + cols - 1) // cols
sheet = np.zeros((rows * h, cols * w, 4), dtype=np.float32)
sheet[..., :3] = NIGHT; sheet[..., 3] = 1
for i, px in enumerate(images):
    # Blender's pixel rows run bottom-up, so row 0 of the sheet is its bottom.
    r, c = rows - 1 - i // cols, i % cols
    cell = sheet[r * h:(r + 1) * h, c * w:(c + 1) * w]
    a = px[..., 3:4]
    cell[..., :3] = px[..., :3] * a + cell[..., :3] * (1 - a)

img = bpy.data.images.new("sheet", cols * w, rows * h, alpha=True)
img.pixels = sheet.ravel()
img.filepath_raw = out; img.file_format = "PNG"; img.save()
