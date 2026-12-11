// A small QR code encoder for the chat's pinned phone link (step 60b). Written for the
// hub, after the ISO/IEC 18004 steps: byte mode, error correction level M, versions 1 to 10
// (up to 213 bytes, plenty for a tunnel link). No CDN and no package: the widget runs offline.

const LONGEST_VERSION = 10;
// Level M, by version (index 0 unused): error correction bytes per block, and how many blocks.
const ECC_PER_BLOCK = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const LEVEL_M_FORMAT_BITS = 0;

function rawDataModules(version) {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const aligns = Math.floor(version / 7) + 2;
    modules -= (25 * aligns - 10) * aligns - 55;
    if (version >= 7) modules -= 36;
  }
  return modules;
}

function dataBytesOf(version) {
  return Math.floor(rawDataModules(version) / 8) - ECC_PER_BLOCK[version] * BLOCKS[version];
}

function gfTimes(a, b) {
  let product = 0;
  for (let bit = 7; bit >= 0; bit -= 1) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((b >>> bit) & 1) * a;
  }
  return product;
}

function reedSolomonDivisor(degree) {
  const divisor = new Array(degree).fill(0);
  divisor[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < degree; j += 1) {
      divisor[j] = gfTimes(divisor[j], root);
      if (j + 1 < degree) divisor[j] ^= divisor[j + 1];
    }
    root = gfTimes(root, 0x02);
  }
  return divisor;
}

function reedSolomonRemainder(data, divisor) {
  const remainder = new Array(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ remainder.shift();
    remainder.push(0);
    divisor.forEach((coefficient, at) => {
      remainder[at] ^= gfTimes(coefficient, factor);
    });
  }
  return remainder;
}

function codewordsOf(bytes, version) {
  const bits = [];
  const push = (value, length) => {
    for (let at = length - 1; at >= 0; at -= 1) bits.push((value >>> at) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, version <= 9 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  const capacityBits = dataBytesOf(version) * 8;
  push(0, Math.min(4, capacityBits - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  const data = [];
  for (let at = 0; at < bits.length; at += 8) data.push(bits.slice(at, at + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
  for (let pad = 0xec; data.length < dataBytesOf(version); pad ^= 0xec ^ 0x11) data.push(pad);

  const blockCount = BLOCKS[version];
  const eccLength = ECC_PER_BLOCK[version];
  const rawCodewords = Math.floor(rawDataModules(version) / 8);
  const shortBlocks = blockCount - (rawCodewords % blockCount);
  const shortLength = Math.floor(rawCodewords / blockCount);
  const divisor = reedSolomonDivisor(eccLength);
  const blocks = [];
  for (let block = 0, taken = 0; block < blockCount; block += 1) {
    const part = data.slice(taken, taken + shortLength - eccLength + (block < shortBlocks ? 0 : 1));
    taken += part.length;
    const ecc = reedSolomonRemainder(part, divisor);
    // A short block gets a placeholder byte so every block lines up when interleaved.
    if (block < shortBlocks) part.push(0);
    blocks.push([...part, ...ecc]);
  }
  const interleaved = [];
  for (let at = 0; at < blocks[0].length; at += 1) {
    blocks.forEach((block, index) => {
      if (at !== shortLength - eccLength || index >= shortBlocks) interleaved.push(block[at]);
    });
  }
  return interleaved;
}

function alignmentPositions(version, size) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const positions = [6];
  for (let at = size - 7; positions.length < count; at -= step) positions.splice(1, 0, at);
  return positions;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function grid(size, value) {
  return Array.from({ length: size }, () => new Array(size).fill(value));
}

function drawn(version, codewords, mask) {
  const size = version * 4 + 17;
  const dark = grid(size, false);
  const fixed = grid(size, false);
  const set = (x, y, isDark) => {
    dark[y][x] = isDark;
    fixed[y][x] = true;
  };
  for (let at = 0; at < size; at += 1) {
    set(6, at, at % 2 === 0);
    set(at, 6, at % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        if (cx + dx >= 0 && cx + dx < size && cy + dy >= 0 && cy + dy < size) set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
      }
    }
  }
  const aligns = alignmentPositions(version, size);
  aligns.forEach((ay, row) => aligns.forEach((ax, column) => {
    const last = aligns.length - 1;
    if ((row === 0 && column === 0) || (row === 0 && column === last) || (row === last && column === 0)) return;
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }));

  const formatData = (LEVEL_M_FORMAT_BITS << 3) | mask;
  let remainder = formatData;
  for (let i = 0; i < 10; i += 1) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  const format = ((formatData << 10) | remainder) ^ 0x5412;
  const formatBit = (at) => ((format >>> at) & 1) === 1;
  for (let at = 0; at <= 5; at += 1) set(8, at, formatBit(at));
  set(8, 7, formatBit(6));
  set(8, 8, formatBit(7));
  set(7, 8, formatBit(8));
  for (let at = 9; at < 15; at += 1) set(14 - at, 8, formatBit(at));
  for (let at = 0; at < 8; at += 1) set(size - 1 - at, 8, formatBit(at));
  for (let at = 8; at < 15; at += 1) set(8, size - 15 + at, formatBit(at));
  set(8, size - 8, true);

  if (version >= 7) {
    let versionRemainder = version;
    for (let i = 0; i < 12; i += 1) versionRemainder = (versionRemainder << 1) ^ ((versionRemainder >>> 11) * 0x1f25);
    const versionBits = (version << 12) | versionRemainder;
    for (let at = 0; at < 18; at += 1) {
      const isDark = ((versionBits >>> at) & 1) === 1;
      const a = size - 11 + (at % 3);
      const b = Math.floor(at / 3);
      set(a, b, isDark);
      set(b, a, isDark);
    }
  }

  // The data snakes up and down two columns at a time from the bottom right, skipping the timing column.
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      for (let side = 0; side < 2; side += 1) {
        const x = right - side;
        const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
        if (fixed[y][x] || bit >= codewords.length * 8) continue;
        dark[y][x] = ((codewords[bit >>> 3] >>> (7 - (bit & 7))) & 1) === 1;
        bit += 1;
      }
    }
  }
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) if (!fixed[y][x] && MASKS[mask](x, y)) dark[y][x] = !dark[y][x];
  }
  return dark;
}

const FINDER_LIKE = [[1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0], [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1]];

/** The standard's penalty score: a lower one scans more easily. */
function penaltyOf(dark) {
  const size = dark.length;
  const lines = [...dark, ...dark.map((_, x) => dark.map((row) => row[x]))];
  let penalty = 0;
  for (const line of lines) {
    let run = 1;
    for (let at = 1; at <= size; at += 1) {
      if (at < size && line[at] === line[at - 1]) run += 1;
      else {
        if (run >= 5) penalty += run - 2;
        run = 1;
      }
    }
    for (let at = 0; at + 11 <= size; at += 1) {
      if (FINDER_LIKE.some((pattern) => pattern.every((value, offset) => line[at + offset] === (value === 1)))) penalty += 40;
    }
  }
  for (let y = 0; y + 1 < size; y += 1) {
    for (let x = 0; x + 1 < size; x += 1) {
      const value = dark[y][x];
      if (dark[y][x + 1] === value && dark[y + 1][x] === value && dark[y + 1][x + 1] === value) penalty += 3;
    }
  }
  const darkCount = dark.flat().filter(Boolean).length;
  penalty += Math.floor(Math.abs(darkCount * 20 - size * size * 10) / (size * size)) * 10;
  return penalty;
}

/**
 * The QR code for `text` as rows of booleans (true is dark), with no quiet zone;
 * null when it is too long. `mask` (0 to 7) is picked by the standard's penalty unless given.
 * @param {string} text
 * @param {number | null} [mask]
 * @returns {boolean[][] | null}
 */
export function qrModulesOf(text, mask = null) {
  const bytes = [...new TextEncoder().encode(text)];
  let version = 1;
  while (version <= LONGEST_VERSION && bytes.length * 8 + 4 + (version <= 9 ? 8 : 16) > dataBytesOf(version) * 8) version += 1;
  if (version > LONGEST_VERSION) return null;
  const codewords = codewordsOf(bytes, version);
  if (mask !== null) return drawn(version, codewords, mask);
  let best = null;
  for (let each = 0; each < MASKS.length; each += 1) {
    const candidate = drawn(version, codewords, each);
    const penalty = penaltyOf(candidate);
    if (best === null || penalty < best.penalty) best = { candidate, penalty };
  }
  return best.candidate;
}
