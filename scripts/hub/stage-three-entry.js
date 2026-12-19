// The slice of three.js the 3D home uses, bundled into one served file by `npm run stage:three`.
// The hub's CSP allows only same-origin scripts, so three can't come from a CDN.
export * from "three";
export { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
export { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
export { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
