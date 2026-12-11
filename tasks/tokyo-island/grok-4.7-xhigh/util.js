/* Shared helpers. Classic scripts share one global scope so index.html can run from file://. */

const SURFACE_Y = 1;

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/* Push side vertices so cylinders read as carved cartoon terrain. Top cap stays flat for buildings. */
function jagGeometry(geo, amount, keepTop) {
  const pos = geo.attributes.position;
  let yMax = -Infinity;
  if (keepTop) {
    for (let i = 0; i < pos.count; i++) yMax = Math.max(yMax, pos.getY(i));
  }
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (keepTop && y > yMax - 0.12) continue;
    const radial = Math.hypot(x, z);
    if (radial < 1e-4) continue;
    const ang = Math.atan2(z, x);
    const n = 1
      + Math.sin(ang * 3 + y * 0.55) * amount
      + Math.cos(ang * 5 - y) * amount * 0.42;
    pos.setXYZ(i, x * n, y, z * n);
  }
  geo.computeVertexNormals();
  return geo;
}

const STRUT_UP = new THREE.Vector3(0, 1, 0);
const _strutDir = new THREE.Vector3();

/* Box stretched between two points. Long axis is local +Y, then aimed with a quaternion. */
function strut(parent, x1, y1, z1, x2, y2, z2, thickness, material, castShadow) {
  _strutDir.set(x2 - x1, y2 - y1, z2 - z1);
  const len = _strutDir.length();
  if (len < 1e-4) return null;
  _strutDir.multiplyScalar(1 / len);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(thickness, len, thickness), material);
  mesh.position.set((x1 + x2) * 0.5, (y1 + y2) * 0.5, (z1 + z2) * 0.5);
  if (_strutDir.y > 0.999) mesh.quaternion.identity();
  else if (_strutDir.y < -0.999) mesh.quaternion.set(1, 0, 0, 0);
  else mesh.quaternion.setFromUnitVectors(STRUT_UP, _strutDir);
  mesh.castShadow = !!castShadow;
  mesh.receiveShadow = !!castShadow;
  parent.add(mesh);
  return mesh;
}

/* Inverted-hull outline: slightly larger BackSide shell, sibling so parent motion is shared. */
function addOutline(mesh, factor) {
  if (!mesh.parent) return null;
  const shell = new THREE.Mesh(mesh.geometry, Mats.outline);
  shell.name = "outline";
  shell.position.copy(mesh.position);
  shell.quaternion.copy(mesh.quaternion);
  shell.scale.copy(mesh.scale).multiplyScalar(factor || 1.035);
  shell.castShadow = false;
  shell.receiveShadow = false;
  mesh.parent.add(shell);
  return shell;
}

function solid(parent, mesh, outlineFactor) {
  parent.add(mesh);
  if (outlineFactor) addOutline(mesh, outlineFactor);
  return mesh;
}
