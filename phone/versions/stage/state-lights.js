// Light shows what's really going on. A crew member who's thinking has their head ajar like a lid with a
// light on inside; one who's on a job has pinholes twinkling on their sweater. A project's embers crack
// open the longer its job runs, cool off when it ends, and pinholes hold still until you've opened it.
// No lamp is ever added to the scene (a new lamp makes three.js rebuild every material): each body lights itself.
import * as THREE from "./three.js";

/** A trial (Keani, 2026-12-24): these only, until they're liked on the phone. */
const LIT_CREW = new Set(["hexx"]);
const LIT_PROJECTS = new Set(["money-crew"]);
export const hasCrewLight = (agent) => LIT_CREW.has(agent);
export const hasProjectLight = (project) => LIT_PROJECTS.has(project);

const CORAL = new THREE.Color(1, 0.12, 0.05);
const GREEN = new THREE.Color(0.12, 0.75, 0.22);

/** Where the head opens, on a body 1.7 tall: the front is cut a little higher than the back, and lifts this far. */
const LID = { cut: 1.43, tilt: 0.12, open: (-24 * Math.PI) / 180 };
/** A body's own colours sink to this share while its light is on, so the light is what you see. */
const DIMMED = 0.3;
/** How long a light takes to come up or die down (s). */
const EASE_S = 0.9;

/** A just-started job has only a few cracks; at this many minutes the spread is about two thirds done. */
const SPREAD_MINUTES = 8;
const FIRST_CRACKS = 0.45;
const SEEN_KEY = "stage-done-seen";

/** How far the embers have spread (0 to 1) for a job that's been running this long. */
export function spreadOf(runningMs) {
  const minutes = Math.max(0, runningMs) / 60_000;
  return FIRST_CRACKS + (1 - FIRST_CRACKS) * (1 - Math.exp(-minutes / SPREAD_MINUTES));
}

/** What a project's light says: a job going beats a finished one, and a finish you've already opened says nothing. */
export function projectLightOf(activity, seenAt, now = Date.now()) {
  const runningMs = now - Date.parse(activity?.runningSince ?? "");
  if (Number.isFinite(runningMs)) return { embers: spreadOf(runningMs), done: false };
  const doneAt = activity?.doneAt ?? null;
  return { embers: 0, done: doneAt !== null && !(typeof seenAt === "string" && seenAt >= doneAt) };
}

function savedSeen() {
  try {
    const saved = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}");
    return typeof saved === "object" && saved !== null ? saved : {};
  } catch {
    return {};
  }
}

// Kept in hand because the draw loop asks every frame.
let seen = null;
const seenDone = () => (seen ??= savedSeen());

/** The finish you last opened on this device, for one project. */
export const seenAtOf = (project) => seenDone()[project] ?? null;

export function markSeen(project, doneAt) {
  seen = { ...seenDone(), [project]: doneAt };
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // Private mode: it's forgotten when the page closes.
  }
}

const VERTEX_HEAD = /* glsl */ `
uniform mat4 uSpot;
varying vec3 vSpot;
varying vec3 vFacing;
`;
const VERTEX_BODY = /* glsl */ `
#include <begin_vertex>
vSpot = ( uSpot * vec4( position, 1.0 ) ).xyz;
vFacing = normalize( mat3( uSpot ) * normal );
`;

const PINHOLES = /* glsl */ `
float pinHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
/* Dots on a grid that shrink away from the middle; x is the dot, y its own random number. */
vec2 pinhole( vec2 p, vec2 middle, float reach, float gap, float big ) {
  vec2 cell = floor( p / gap );
  float far = distance( ( cell + 0.5 ) * gap, middle ) / reach;
  float size = max( 1.0 - far, 0.0 ) * big;
  float from = length( fract( p / gap ) - 0.5 );
  float soft = max( fwidth( from ), 0.02 );
  return vec2( size < 0.04 ? 0.0 : 1.0 - smoothstep( size - soft, size + soft, from ), pinHash( cell ) );
}
`;

const CREW_HEAD = /* glsl */ `
uniform vec3 uLight;
uniform float uLid, uPins, uLit, uAway, uTime, uSide;
varying vec3 vSpot;
varying vec3 vFacing;
${PINHOLES}
float overCut() { return vSpot.y - ( ${LID.cut.toFixed(3)} + ${LID.tilt.toFixed(3)} * vSpot.z ); }
`;

const CREW_CLIP = /* glsl */ `
#include <clipping_planes_fragment>
if ( uLid > 0.001 && overCut() * uSide < 0.0 ) discard;
`;

const CREW_COLOUR = /* glsl */ `
#include <color_fragment>
diffuseColor.rgb *= mix( 1.0, ${DIMMED.toFixed(2)}, uLit );
`;

const CREW_GLOW = /* glsl */ `
#include <emissivemap_fragment>
{
  float gap = abs( overCut() );
  float edgeOn = 1.0 - abs( dot( normal, normalize( vViewPosition ) ) );
  vec3 lit = vec3( 0.0 );
  /* Inside the head, and a little of it spilling over the rim. */
  if ( ! gl_FrontFacing ) { if ( vSpot.y > 1.1 ) lit += uLight * uLid * ( 0.35 + 1.3 * exp( - gap * 9.0 ) ); }
  else if ( uSide < 0.0 ) lit += uLight * uLid * 0.22 * exp( - gap * 16.0 );
  if ( uPins > 0.001 && vFacing.z > 0.25 && vSpot.y > 0.62 && vSpot.y < 1.04 ) {
    vec2 dot1 = pinhole( vSpot.xy, vec2( 0.0, 0.83 ), 0.29, 0.046, 0.46 );
    float twinkle = 0.55 + 0.45 * sin( uTime * ( 1.1 + dot1.y * 1.7 ) + dot1.y * 40.0 );
    lit += uLight * uPins * dot1.x * 4.5 * twinkle;
  }
  /* The rest goes dark while a light is on; a soft edge keeps the legs standing. */
  lit += vec3( 1.0, 0.66, 0.42 ) * uLit * 0.16 * pow( edgeOn, 2.2 ) * ( 1.0 - smoothstep( 0.45, 0.75, vSpot.y ) );
  totalEmissiveRadiance += lit * uAway;
}
`;

function patch(material, { key, uniforms, head, colour, glow, clip }) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>\n${VERTEX_HEAD}`).replace("#include <begin_vertex>", VERTEX_BODY);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\n${head}`).replace("#include <color_fragment>", colour).replace("#include <emissivemap_fragment>", glow);
    if (clip !== undefined) shader.fragmentShader = shader.fragmentShader.replace("#include <clipping_planes_fragment>", clip);
  };
  material.customProgramCacheKey = () => key;
  material.needsUpdate = true;
}

/** Moves `value` toward `want`, all the way at once when nothing may move. */
function eased(value, want, seconds, moving) {
  if (!moving || Math.abs(want - value) < 0.002) return want;
  return value + (want - value) * (1 - Math.exp((-3 * seconds) / EASE_S));
}

/**
 * Gives a crew body its lights. The head isn't really cut: the parts that reach above the cut are drawn twice,
 * once without their top and once, on a hinge at the back, with nothing but.
 */
export function crewLightOf(model) {
  const shared = { uLight: { value: CORAL }, uLid: { value: 0 }, uPins: { value: 0 }, uLit: { value: 0 }, uAway: { value: 1 }, uTime: { value: 0 }, uSpot: { value: new THREE.Matrix4() } };
  const looks = new Map();
  const lookOf = (material, side) => {
    const known = looks.get(material) ?? {};
    looks.set(material, known);
    if (known[side] === undefined) {
      known[side] = side === "top" ? material.clone() : material;
      patch(known[side], { key: "crew-light", uniforms: { ...shared, uSide: { value: side === "top" ? 1 : -1 } }, head: CREW_HEAD, colour: CREW_COLOUR, glow: CREW_GLOW, clip: CREW_CLIP });
    }
    return known[side];
  };

  const head = new THREE.Box3();
  const parts = [];
  model.traverse((part) => {
    if (part.isMesh) parts.push(part);
  });
  const lid = new THREE.Group();
  const lidParts = new THREE.Group();
  for (const part of parts) {
    part.geometry.computeBoundingBox();
    const whole = part.material;
    if (part.geometry.boundingBox.max.y > LID.cut - 0.1) {
      const top = new THREE.Mesh(part.geometry, lookOf(whole, "top"));
      top.raycast = () => {};
      lidParts.add(top);
      if (part.geometry.boundingBox.min.y < LID.cut - 0.1) head.union(part.geometry.boundingBox);
    }
    part.material = lookOf(whole, "bottom");
  }
  const middle = head.getCenter(new THREE.Vector3());
  const size = head.getSize(new THREE.Vector3());
  lid.position.set(middle.x, LID.cut, head.min.z * 0.9);
  lidParts.position.copy(lid.position).negate();
  lid.add(lidParts);
  lid.visible = false;
  const bulbLook = new THREE.MeshBasicMaterial({ color: CORAL.clone().multiplyScalar(3) });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 12), bulbLook);
  bulb.raycast = () => {};
  bulb.scale.set(size.x * 0.4, 0.03, size.z * 0.4);
  bulb.position.set(middle.x, LID.cut - 0.03, middle.z);
  bulb.rotation.x = -Math.atan(LID.tilt);
  bulb.visible = false;
  model.add(lid, bulb);

  let thinking = false;
  let working = false;
  return {
    set(next) {
      thinking = next.thinking;
      working = next.working;
    },
    says: () => ({ thinking, working }),
    frame(seconds, time, moving, away) {
      const { uLid, uPins, uLit, uAway, uTime } = shared;
      uLid.value = eased(uLid.value, thinking ? 1 : 0, seconds, moving);
      uPins.value = eased(uPins.value, working ? 1 : 0, seconds, moving);
      uLit.value = Math.max(uLid.value, uPins.value);
      uAway.value = away;
      uTime.value = moving ? time : 0;
      const open = uLid.value > 0.001;
      lid.visible = open;
      bulb.visible = open;
      lid.rotation.x = LID.open * uLid.value;
    },
  };
}

const PROJECT_HEAD = /* glsl */ `
uniform vec3 uLight;
uniform float uEmber, uSpread, uDone;
varying vec3 vSpot;
varying vec3 vFacing;
${PINHOLES}
vec3 hash3( vec3 p ) {
  return fract( sin( vec3( dot( p, vec3( 127.1, 311.7, 74.7 ) ), dot( p, vec3( 269.5, 183.3, 246.1 ) ), dot( p, vec3( 113.5, 271.9, 124.6 ) ) ) ) * 43758.5453 );
}
float smoothNoise( vec3 p ) {
  vec3 cell = floor( p );
  vec3 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float low = mix( mix( hash3( cell ).x, hash3( cell + vec3( 1, 0, 0 ) ).x, f.x ), mix( hash3( cell + vec3( 0, 1, 0 ) ).x, hash3( cell + vec3( 1, 1, 0 ) ).x, f.x ), f.y );
  float high = mix( mix( hash3( cell + vec3( 0, 0, 1 ) ).x, hash3( cell + vec3( 1, 0, 1 ) ).x, f.x ), mix( hash3( cell + vec3( 0, 1, 1 ) ).x, hash3( cell + vec3( 1, 1, 1 ) ).x, f.x ), f.y );
  return mix( low, high, f.z );
}
/* How far this spot is from the nearest border between two cells: the borders are the cracks. */
float toCrack( vec3 p ) {
  vec3 cell = floor( p );
  vec3 f = fract( p );
  vec3 nearest = vec3( 0.0 );
  float best = 9.0;
  for ( int x = -1; x <= 1; x ++ ) for ( int y = -1; y <= 1; y ++ ) for ( int z = -1; z <= 1; z ++ ) {
    vec3 step3 = vec3( x, y, z );
    vec3 to = step3 + hash3( cell + step3 ) - f;
    float d = dot( to, to );
    if ( d < best ) { best = d; nearest = to; }
  }
  float edge = 9.0;
  for ( int x = -1; x <= 1; x ++ ) for ( int y = -1; y <= 1; y ++ ) for ( int z = -1; z <= 1; z ++ ) {
    vec3 step3 = vec3( x, y, z );
    vec3 to = step3 + hash3( cell + step3 ) - f;
    vec3 apart = to - nearest;
    if ( dot( apart, apart ) > 0.0001 ) edge = min( edge, dot( 0.5 * ( to + nearest ), normalize( apart ) ) );
  }
  return edge;
}
float share( float value, float low, float high ) { return clamp( ( value - low ) / ( high - low ), 0.0, 1.0 ); }
`;

/** Charcoal, with a whisper of its own shading so its shapes still read. */
const PROJECT_COLOUR = /* glsl */ `
#include <color_fragment>
diffuseColor.rgb = vec3( 1.0, 0.95, 0.9 ) * ( 0.018 + 0.05 * dot( diffuseColor.rgb, vec3( 0.3, 0.6, 0.1 ) ) );
`;

const PROJECT_GLOW = /* glsl */ `
#include <emissivemap_fragment>
{
  /* The light baked inside it now only comes on when something is happening. */
  float inside = dot( totalEmissiveRadiance, vec3( 0.3, 0.6, 0.1 ) );
  float awake = max( uEmber, uDone );
  vec3 lit = uLight * inside * awake * 1.5;
  if ( uEmber > 0.001 ) {
    float near = share( distance( vSpot, vec3( -0.6, 0.3, 0.6 ) ), 1.75 * uSpread, 0.05 ) + ( smoothNoise( vSpot * 2.5 ) - 0.5 ) * 0.7;
    float heat = share( near, 0.2, 0.75 );
    if ( heat > 0.0 ) {
      vec3 wobble = ( vec3( smoothNoise( vSpot * 4.0 ), smoothNoise( vSpot * 4.0 + 17.0 ), smoothNoise( vSpot * 4.0 + 41.0 ) ) - 0.5 ) * 0.2;
      float crack = 1.0 - share( toCrack( ( vSpot + wobble ) * 8.0 ), 0.0, 0.11 );
      float hot = heat * ( crack * 1.1 + heat * smoothNoise( vSpot * 9.0 ) * 0.4 );
      lit += uLight * pow( hot, 1.8 ) * 7.0 * uEmber;
    }
  }
  if ( uDone > 0.001 && gl_FrontFacing ) {
    vec3 side = abs( vFacing );
    vec2 flatSpot = side.x > side.y && side.x > side.z ? vSpot.zy : side.y > side.z ? vSpot.xz : vSpot.xy;
    vec2 middle = side.x > side.y && side.x > side.z ? vec2( 0.6, 0.75 ) : side.y > side.z ? vec2( -0.2, 0.6 ) : vec2( -0.2, 0.75 );
    lit += uLight * pinhole( flatSpot, middle, 0.8, 0.105, 0.4 ).x * 3.5 * uDone;
  }
  totalEmissiveRadiance = lit;
}
`;

/** The size the approved picture's object was drawn at; its cracks and dots are measured on that. */
const DRAWN_AT = 2.1;

/** Turns a project charcoal and gives it its lights. Each part keeps the spot it started on, so cracks swing with a door. */
export function projectLightsOn(model) {
  const shared = { uLight: { value: GREEN }, uEmber: { value: 0 }, uSpread: { value: FIRST_CRACKS }, uDone: { value: 0 } };
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const middle = box.getCenter(new THREE.Vector3());
  const scale = DRAWN_AT / Math.max(size.x, size.y, size.z, 0.001);
  const toPicture = new THREE.Matrix4().makeScale(scale, scale, scale).multiply(new THREE.Matrix4().makeTranslation(-middle.x, -box.min.y, -middle.z));
  const parts = [];
  model.traverse((part) => {
    if (part.isMesh) parts.push(part);
  });
  for (const part of parts) {
    const uSpot = { value: toPicture.clone().multiply(part.matrixWorld) };
    part.material = [part.material].flat().map((material) => {
      const own = material.clone();
      patch(own, { key: "project-light", uniforms: { ...shared, uSpot }, head: PROJECT_HEAD, colour: PROJECT_COLOUR, glow: PROJECT_GLOW });
      return own;
    });
    if (part.material.length === 1) part.material = part.material[0];
  }

  let says = { embers: 0, done: false };
  return {
    set(next) {
      says = next;
    },
    says: () => says,
    frame(seconds, moving) {
      const { uEmber, uSpread, uDone } = shared;
      const burning = says.embers > 0;
      uEmber.value = eased(uEmber.value, burning ? 1 : 0, seconds, moving);
      if (burning) uSpread.value = eased(uSpread.value, says.embers, seconds, moving);
      uDone.value = eased(uDone.value, says.done ? 1 : 0, seconds, moving);
    },
  };
}
