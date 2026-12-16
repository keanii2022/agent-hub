// The crew's full-body sprite sheets: one horizontal strip per animation per person,
// frames left to right, made by tools/blender/crew_bodies.py + crew_sprites.sh.
// Play a sheet with CSS: background-size: (frames * w)px h; animation steps(frames).
// walk and idle face screen right at 3/4 (mirror with scaleX(-1) to go left); walk stays in
// place, so the page moves the sprite. arrive plays once and ends facing Keani: hold its last frame.

export const FRAME = { w: 256, h: 320, feetY: 292 };   // feetY: the floor line, px from the frame top

export const SHEETS = {
  // glide: how far to move the sprite per second (frame px) so the feet don't skate
  walk: { frames: 14, fps: 20, loop: true, glide: { x: 44, y: 9 } },
  idle: { frames: 12, fps: 8, loop: true },
  arrive: { frames: 12, fps: 14, loop: false },
};

export const BODIES = ["hexx", "sora", "maya", "carmina", "mello", "jig", "mars", "neo", "big-bro", "benjamin"];

export const sheetOf = (anim, id) => new URL(`./${anim}-${id}.webp`, import.meta.url).href;
