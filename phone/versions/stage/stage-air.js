// The stage's room (step 180): the polished floors with their soft reflections, the dust in the light,
// and light that follows Keani's own time of day. All decoration: none of it stands for anything happening.
import * as THREE from "./three.js";

// Test browsers draw WebGL in software, where a second look at the scene per floor starves the page.
const PLAIN = navigator.webdriver === true;

/**
 * The light through a day, by the phone's clock. Hours between two entries blend. The stage stays a dark room
 * all day; only the colour of its air, the key light and how warmly the windows burn change.
 * Never amber at the horizon: amber is a project waiting on Keani.
 */
const DAY = [
  { hour: 0, high: 0x04060d, middle: 0x0a1120, low: 0x141c33, key: 0xc3d0ff, keyPower: 1.45, rim: 0x7f9be0, rimPower: 1.25, sky: 0x6f86bd, ground: 0x15131a, fill: 0.5, room: 0.42, windows: 1.75, spill: 1, stars: 1, dust: 0.75 },
  { hour: 5, high: 0x05070f, middle: 0x0d1424, low: 0x202138, key: 0xccd2ff, keyPower: 1.5, rim: 0x8b9fdc, rimPower: 1.2, sky: 0x7587b5, ground: 0x17141a, fill: 0.5, room: 0.44, windows: 1.6, spill: 0.9, stars: 0.7, dust: 0.75 },
  { hour: 7, high: 0x121a2c, middle: 0x263048, low: 0x7a4f54, key: 0xffd5c4, keyPower: 1.95, rim: 0xb3a5d6, rimPower: 1.1, sky: 0x98a2c0, ground: 0x221a19, fill: 0.55, room: 0.52, windows: 1.15, spill: 0.4, stars: 0.08, dust: 1 },
  { hour: 10, high: 0x16222f, middle: 0x2a3d4e, low: 0x4f7088, key: 0xfff0dc, keyPower: 2.35, rim: 0xa9c4dc, rimPower: 0.95, sky: 0xa5bccf, ground: 0x201c17, fill: 0.62, room: 0.72, windows: 0.5, spill: 0.05, stars: 0, dust: 1 },
  { hour: 15, high: 0x15202c, middle: 0x2a3947, low: 0x5a7080, key: 0xffe9cd, keyPower: 2.35, rim: 0xa9c0d8, rimPower: 0.95, sky: 0xa3b7c9, ground: 0x211b16, fill: 0.6, room: 0.7, windows: 0.55, spill: 0.08, stars: 0, dust: 1 },
  { hour: 18, high: 0x0e1024, middle: 0x292342, low: 0x86465a, key: 0xffcfb4, keyPower: 2.05, rim: 0xb69ad8, rimPower: 1.25, sky: 0x9a93bb, ground: 0x231819, fill: 0.55, room: 0.52, windows: 1.3, spill: 0.6, stars: 0.12, dust: 1 },
  { hour: 20.5, high: 0x05070f, middle: 0x0d1325, low: 0x232340, key: 0xd6d4ff, keyPower: 1.6, rim: 0x8a9ee4, rimPower: 1.3, sky: 0x7c8cc0, ground: 0x17141b, fill: 0.5, room: 0.45, windows: 1.65, spill: 0.95, stars: 0.8, dust: 0.8 },
  { hour: 24, high: 0x04060d, middle: 0x0a1120, low: 0x141c33, key: 0xc3d0ff, keyPower: 1.45, rim: 0x7f9be0, rimPower: 1.25, sky: 0x6f86bd, ground: 0x15131a, fill: 0.5, room: 0.42, windows: 1.75, spill: 1, stars: 1, dust: 0.75 },
];
const COLOURS = ["high", "middle", "low", "key", "rim", "sky", "ground"];

/** The light at `hour` (0 to 24, with minutes as a fraction). */
export function lightAt(hour) {
  const at = ((hour % 24) + 24) % 24;
  const next = Math.max(1, DAY.findIndex((each) => each.hour > at));
  const from = DAY[next - 1];
  const to = DAY[next];
  const share = (at - from.hour) / (to.hour - from.hour);
  const light = {};
  for (const key of Object.keys(from)) {
    light[key] = COLOURS.includes(key) ? new THREE.Color(from[key]).lerp(new THREE.Color(to[key]), share) : from[key] + (to[key] - from[key]) * share;
  }
  return light;
}

const hourNow = () => {
  const now = new Date();
  return now.getHours() + now.getMinutes() / 60;
};

/** The dark behind everything: night blue high up, a glow of the hour's own colour low down behind the Hall, a few stars at night. */
function paintBackdrop(brush, size, light) {
  const css = (colour) => `#${colour.getHexString()}`;
  const fall = brush.createLinearGradient(0, 0, 0, size);
  fall.addColorStop(0, css(light.high));
  fall.addColorStop(0.3, css(light.middle));
  fall.addColorStop(1, "#050609");
  brush.fillStyle = fall;
  brush.fillRect(0, 0, size, size);
  // Drawn flattened: a wide band of light lying on the horizon instead of a round spot.
  brush.save();
  brush.translate(size / 2, size * 0.34);
  brush.scale(1, 0.42);
  const glow = brush.createRadialGradient(0, 0, 0, 0, 0, size * 0.72);
  const { r, g, b } = light.low.clone().convertLinearToSRGB();
  const tone = (alpha) => `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha})`;
  glow.addColorStop(0, tone(0.9));
  glow.addColorStop(0.45, tone(0.36));
  glow.addColorStop(1, tone(0));
  brush.fillStyle = glow;
  brush.fillRect(-size, -size * 2, size * 2, size * 4);
  brush.restore();
  if (light.stars > 0.02) {
    // The same stars every night: a fixed little sum instead of Math.random.
    let seed = 7;
    const next = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let index = 0; index < 90; index += 1) {
      const x = next() * size;
      const y = next() ** 1.6 * size * 0.4;
      const bright = (0.12 + next() ** 3 * 0.6) * light.stars * (1 - y / (size * 0.42));
      brush.fillStyle = `rgba(214, 224, 255, ${bright.toFixed(3)})`;
      const dot = 0.8 + next() * 1.1;
      brush.fillRect(x, y, dot, dot);
    }
  }
}

const FLOOR_VERTEX = /* glsl */ `
  uniform mat4 mirror;
  varying vec2 vSpot;
  varying vec4 vMirror;
  void main() {
    vSpot = uv * 2.0 - 1.0;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vMirror = mirror * world;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;
// Dark stone with a pool of light on it, and the picture from under the floor laid over, smeared as polish smears it.
const FLOOR_FRAGMENT = /* glsl */ `
  uniform sampler2D picture;
  uniform vec3 pool;
  uniform vec3 stone;
  uniform float poolPower;
  uniform float shine;
  uniform float opacity;
  uniform vec2 texel;
  varying vec2 vSpot;
  varying vec4 vMirror;
  float grain(vec2 at) { return fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    float out_ = length(vSpot);
    if (out_ > 1.0) discard;
    float edge = smoothstep(1.0, 0.15, out_);
    float light = exp(-out_ * out_ * 3.2);
    vec3 colour = stone + pool * light * poolPower;
    vec3 seen = vec3(0.0);
    #ifdef MIRROR
      vec2 at = vMirror.xy / vMirror.w;
      float turn = grain(gl_FragCoord.xy) * 6.2832;
      float total = 0.0;
      for (int step_ = 0; step_ < 10; step_ += 1) {
        float far = (float(step_) + 0.5) / 10.0;
        float angle = turn + float(step_) * 2.39996;
        // Longer up and down than across: how a not quite flat, polished floor draws out what stands on it.
        vec2 off = vec2(cos(angle) * 2.2, sin(angle) * 6.5) * sqrt(far) * texel;
        float weight = 1.0 - far * 0.5;
        // Capped, so a lit window glows in the floor without washing out the name that hangs over it.
        vec3 bit = texture2D(picture, at + off).rgb;
        seen += bit * min(1.0, 0.6 / max(max(bit.r, bit.g), max(bit.b, 0.001))) * weight;
        total += weight;
      }
      seen *= shine / total;
    #endif
    // A hair of noise, so the long fade into the dark doesn't step into bands.
    float dither = (grain(gl_FragCoord.xy + 0.5) - 0.5) / 255.0;
    gl_FragColor = vec4((colour + seen) * edge + dither, edge * 0.6 * opacity);
    gl_FragColor.rgb *= opacity;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const MIRROR_WIDE = 420;

/** A round polished floor. Sized by its `scale` like a 1 by 1 plane; lies flat at `position.y`. */
function polishedFloor(poolPower) {
  const target = PLAIN ? null : new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
  const look = new THREE.ShaderMaterial({
    vertexShader: FLOOR_VERTEX,
    fragmentShader: FLOOR_FRAGMENT,
    defines: PLAIN ? {} : { MIRROR: "" },
    uniforms: {
      mirror: { value: new THREE.Matrix4() },
      picture: { value: target?.texture ?? null },
      pool: { value: new THREE.Color(0xffd9b0) },
      stone: { value: new THREE.Color(0x07090d) },
      poolPower: { value: poolPower },
      shine: { value: 0.28 },
      opacity: { value: 1 },
      texel: { value: new THREE.Vector2(1, 1) },
    },
    transparent: true,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    depthWrite: false,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), look);
  floor.rotation.x = -Math.PI / 2;
  floor.renderOrder = -10;
  floor.userData.target = target;
  floor.userData.basePool = poolPower;
  return floor;
}

const under = new THREE.PerspectiveCamera();
const lookAt = new THREE.Vector3();
const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

/** Draws what the floor would mirror: the scene as seen by the camera's twin under the floor, small, with `hidden` left out. */
function drawMirror(renderer, scene, camera, floor, hidden) {
  const target = floor.userData.target;
  const height = floor.position.y;
  const tall = Math.round((MIRROR_WIDE * window.innerHeight) / window.innerWidth);
  if (target.width !== MIRROR_WIDE || target.height !== tall) target.setSize(MIRROR_WIDE, tall);
  camera.getWorldDirection(lookAt).add(camera.position);
  lookAt.y = 2 * height - lookAt.y;
  under.position.set(camera.position.x, 2 * height - camera.position.y, camera.position.z);
  under.up.set(0, -1, 0);
  under.lookAt(lookAt);
  under.projectionMatrix.copy(camera.projectionMatrix);
  under.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
  under.updateMatrixWorld();
  const { mirror, texel } = floor.material.uniforms;
  mirror.value.copy(BIAS).multiply(under.projectionMatrix).multiply(under.matrixWorldInverse);
  texel.value.set(1 / target.width, 1 / target.height);
  const shown = hidden.map((each) => each.visible);
  for (const each of hidden) each.visible = false;
  const background = scene.background;
  scene.background = null;
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.render(scene, under);
  renderer.setRenderTarget(null);
  scene.background = background;
  hidden.forEach((each, index) => {
    each.visible = shown[index];
  });
}

const DUST = 110;
/** Motes hanging in the light: they rise and wander in the shader, so a frame costs one number. */
function dustIn() {
  const spots = new Float32Array(DUST * 3);
  const ways = new Float32Array(DUST * 3);
  for (let index = 0; index < DUST; index += 1) {
    spots.set([(Math.random() - 0.5) * 2, Math.random(), (Math.random() - 0.5) * 2], index * 3);
    ways.set([Math.random() * 6.28, 0.4 + Math.random() * 0.8, 0.35 + Math.random() ** 3 * 0.9], index * 3);
  }
  const shape = new THREE.BufferGeometry();
  shape.setAttribute("position", new THREE.BufferAttribute(spots, 3));
  shape.setAttribute("way", new THREE.BufferAttribute(ways, 3));
  const look = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, box: { value: new THREE.Vector3(6, 8, 5) }, base: { value: -1 }, size: { value: 3 }, power: { value: 1 }, tint: { value: new THREE.Color(0xffe6c8) } },
    vertexShader: /* glsl */ `
      attribute vec3 way;
      uniform float time;
      uniform vec3 box;
      uniform float base;
      uniform float size;
      varying float vBright;
      void main() {
        float up = fract(position.y + time * 0.006 * way.y);
        vec3 at = vec3(position.x * box.x, base + up * box.y, position.z * box.z);
        at.x += sin(time * 0.11 * way.y + way.x) * 0.45;
        at.z += cos(time * 0.09 * way.y + way.x * 1.7) * 0.35;
        vBright = way.z * smoothstep(0.0, 0.12, up) * smoothstep(1.0, 0.75, up) * (0.55 + 0.45 * sin(time * 0.6 * way.y + way.x * 3.0));
        vec4 seen = viewMatrix * vec4(at, 1.0);
        gl_Position = projectionMatrix * seen;
        gl_PointSize = size * way.z;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float power;
      uniform vec3 tint;
      varying float vBright;
      void main() {
        float soft = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(tint * soft * vBright * power * 0.36, 1.0);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const dust = new THREE.Points(shape, look);
  dust.frustumCulled = false;
  dust.raycast = () => {};
  return dust;
}

const CLOCK_MS = 60_000;

/**
 * Builds the room and returns its handles. `lights` are the stage's own lamps; the hour colours them.
 * `windows()` names the buildings whose lit panes burn warmer at night.
 */
export function airOf({ renderer, scene, lights, windows }) {
  const size = 768;
  const paint = document.createElement("canvas");
  paint.width = size;
  paint.height = size;
  const brush = paint.getContext("2d");
  const backdrop = new THREE.CanvasTexture(paint);
  backdrop.colorSpace = THREE.SRGBColorSpace;
  scene.background = backdrop;
  const floor = polishedFloor(0.04);
  const crewFloor = polishedFloor(0.085);
  const dust = dustIn();
  // The Hall's light falling out of its door and windows onto whoever stands in front of it.
  const spill = new THREE.PointLight(0xffb978, 0, 7, 1.6);
  scene.add(floor, crewFloor, dust, spill);

  let light = lightAt(hourNow());
  let fixedHour = null;
  const glowing = new Map();
  /** Windows are lit in the models themselves; only how hard they burn follows the hour. */
  function burnWindows() {
    for (const building of windows()) {
      building.traverse((part) => {
        if (!part.isMesh) return;
        for (const material of [part.material].flat()) {
          if (!material.isMeshStandardMaterial || material.isMeshPhysicalMaterial || (material.emissiveMap === null && material.emissive.getHex() === 0)) continue;
          if (!glowing.has(material)) glowing.set(material, material.emissiveIntensity);
          material.emissiveIntensity = glowing.get(material) * light.windows;
        }
      });
    }
  }
  function relight() {
    light = lightAt(fixedHour ?? hourNow());
    paintBackdrop(brush, size, light);
    backdrop.needsUpdate = true;
    lights.key.color.copy(light.key);
    lights.key.intensity = light.keyPower;
    lights.rim.color.copy(light.rim);
    lights.rim.intensity = light.rimPower;
    lights.fill.color.copy(light.sky);
    lights.fill.groundColor.copy(light.ground);
    lights.fill.intensity = light.fill;
    lights.side.intensity = 0.35 + light.room * 0.5;
    scene.environmentIntensity = light.room;
    spill.intensity = light.spill * 5;
    dust.material.uniforms.power.value = light.dust;
    dust.material.uniforms.tint.value.copy(light.key).lerp(new THREE.Color(0xffe2bd), 0.5);
    for (const each of [floor, crewFloor]) each.material.uniforms.pool.value.copy(light.key).lerp(new THREE.Color(0xffc890), 0.2);
    burnWindows();
  }
  relight();
  setInterval(() => {
    if (document.visibilityState === "visible") relight();
  }, CLOCK_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") relight();
  });

  // Smooth beats shiny: if frames run long for a while, the crew's floor stops mirroring first, then the projects'.
  let mirrors = PLAIN ? 0 : 2;
  let slow = 0;
  function watchPace(seconds) {
    // A long gap is the app coming back from the background, not a slow phone.
    if (seconds > 0.25) return;
    slow = Math.max(0, slow + (seconds > 0.0245 ? 1 : -0.6));
    if (slow > 90 && mirrors > 0) {
      mirrors -= 1;
      slow = 0;
      const off = mirrors === 1 ? crewFloor : floor;
      off.material.defines = {};
      off.material.needsUpdate = true;
    }
  }

  return {
    floor,
    crewFloor,
    spill,
    relight,
    /** Test and picture hook: pins the light to an hour; null follows the clock again. */
    setHour(hour) {
      fixedHour = hour;
      relight();
    },
    /** Fits the dust's box to the stage: `wide` and `deep` from the middle, `low` to `high`. */
    fill(wide, low, high, deep) {
      const { box, base } = dust.material.uniforms;
      box.value.set(wide, high - low, deep);
      base.value = low;
    },
    /** Once a frame, before the picture itself: `away` is how far the stage has stepped back for something up close. */
    frame({ camera, time, seconds, moving, away, ring, village, settled }) {
      dust.material.uniforms.time.value = moving ? time : 40;
      dust.material.uniforms.size.value = Math.max(2, window.innerHeight / 250) * renderer.getPixelRatio();
      const shown = 1 - away;
      for (const each of [floor, crewFloor]) {
        each.material.uniforms.opacity.value = shown;
        each.visible = shown > 0.01;
      }
      if (mirrors === 0) return;
      if (settled) watchPace(seconds);
      if (shown <= 0.01) return;
      drawMirror(renderer, scene, camera, floor, [floor, crewFloor, dust, village]);
      if (mirrors > 1) drawMirror(renderer, scene, camera, crewFloor, [floor, crewFloor, dust, ring]);
    },
  };
}
