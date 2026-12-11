/* Shared cartoon materials. One gradient map, many meshes. No external textures. */

function createToonGradient() {
  /* getGradientIrradiance() reads the red channel; NdotL -1..1 maps to u 0..1. RGBA keeps the upload aligned. */
  const data = new Uint8Array([
    42, 42, 42, 255,
    96, 96, 96, 255,
    150, 150, 150, 255,
    210, 210, 210, 255,
    255, 255, 255, 255
  ]);
  const tex = new THREE.DataTexture(data, 5, 1);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

const TOON_GRADIENT = createToonGradient();

function toon(hex, extra) {
  return new THREE.MeshToonMaterial(Object.assign({
    color: hex,
    gradientMap: TOON_GRADIENT
  }, extra || {}));
}

const Mats = {
  outline: new THREE.MeshBasicMaterial({
    color: 0x241620,
    side: THREE.BackSide,
    toneMapped: false
  }),
  grass: toon(0x2f9e45),
  grassDeep: toon(0x1f7a38),
  lawn: toon(0x5ec447),
  dirt: toon(0xc4844a),
  cliff: toon(0x8a4e32),
  rock: toon(0x6d5a86),
  rockDark: toon(0x3e3158),
  stone: toon(0xd5d0c6),
  stoneDark: toon(0x9a958c),
  bark: toon(0x6b4228),
  foliageRed: toon(0xd83a2e),
  foliageOrange: toon(0xf08a1a),
  foliageGold: toon(0xf2c14e),
  foliageGreen: toon(0x2f8f4e),
  towerRed: toon(0xe10600),
  towerWhite: toon(0xf4f1ea),
  torii: toon(0xef3b2b),
  toriiDark: toon(0x1a1a1e),
  wall: toon(0xf7f3e8),
  wood: toon(0x8b5a2b),
  roofIndigo: toon(0x2a4f86),
  roofRed: toon(0xc0392b),
  gold: toon(0xf0c14a),
  pond: new THREE.MeshBasicMaterial({
    color: 0x2a9ec4,
    transparent: true,
    opacity: 0.9
  }),
  pondDeep: new THREE.MeshBasicMaterial({
    color: 0x1478a8,
    transparent: true,
    opacity: 0.55
  }),
  snow: toon(0xf7fbff),
  fujiRock: toon(0x6a849c),
  cloud: toon(0xffffff),
  mountain: toon(0x8aa4bc),
  /* Unlit so windows stay a readable lamp color, day or night. */
  glow: new THREE.MeshBasicMaterial({ color: 0x2a241c, toneMapped: false }),
  glowOff: new THREE.Color(0x2a241c),
  glowOn: new THREE.Color(0xffc56a),
  beacon: new THREE.MeshBasicMaterial({ color: 0x4a1518, toneMapped: false }),
  beaconOff: new THREE.Color(0x4a1518),
  beaconOn: new THREE.Color(0xff2a2a),
  mist: new THREE.MeshBasicMaterial({
    color: 0xf4fbff,
    transparent: true,
    opacity: 0.38,
    depthWrite: false
  }),
  koiRed: toon(0xe85d4c),
  koiWhite: toon(0xfff6ee),
  flagRed: toon(0xd7263d),
  flowerPink: toon(0xff7aa2),
  flowerWhite: toon(0xfffaf2),
  flowerYellow: toon(0xffd45a)
};
