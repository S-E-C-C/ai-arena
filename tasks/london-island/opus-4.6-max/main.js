import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// ================================================================
// Configuration
// ================================================================
const CFG = {
    DAY_DURATION: 15,        // seconds for one full day/night cycle
    SEASON_DURATION: 30,     // seconds per season
    SEASON_TRANSITION: 5,    // crossfade duration between seasons
    LEAF_COUNT: 250,
    SNOW_COUNT: 400,
    MIST_COUNT: 12,
    CLOUD_COUNT: 8,
    ISLAND_RADIUS: 15,
    ISLAND_FLOAT_AMP: 0.35,
    ISLAND_FLOAT_SPEED: 0.7,
};

const SEASONS = ['spring', 'summer', 'autumn', 'winter'];

// Sky color palettes keyed by phase of day
const SKY = {
    spring: { day: 0x87ceeb, dusk: 0xf4a070, night: 0x0a1628, dawn: 0xf0b0c0 },
    summer: { day: 0x40b0ff, dusk: 0xff6030, night: 0x081830, dawn: 0xffd080 },
    autumn: { day: 0x87a8c8, dusk: 0xc05020, night: 0x0e1420, dawn: 0xd4a070 },
    winter: { day: 0xb0c4d8, dusk: 0x607080, night: 0x101828, dawn: 0x9cb0c0 },
};

const FOG_DENSITY = { spring: 0.014, summer: 0.004, autumn: 0.009, winter: 0.012 };

// ================================================================
// Utilities
// ================================================================
function clamp01(t) { return Math.max(0, Math.min(1, t)); }
function lerp(a, b, t) { return a + (b - a) * clamp01(t); }

function lerpColor(c1, c2, t) {
    const s = clamp01(t);
    return new THREE.Color(
        c1.r + (c2.r - c1.r) * s,
        c1.g + (c2.g - c1.g) * s,
        c1.b + (c2.b - c1.b) * s,
    );
}

function smoothstep(a, b, x) {
    const t = clamp01((x - a) / (b - a));
    return t * t * (3 - 2 * t);
}

// Piecewise sky color from a palette at normalised time-of-day.
// 0 = noon, 0.25 = dusk, 0.5 = midnight, 0.75 = dawn
function skyColorAt(t, pal) {
    const d = new THREE.Color(pal.day);
    const k = new THREE.Color(pal.dusk);
    const n = new THREE.Color(pal.night);
    const w = new THREE.Color(pal.dawn);
    t = ((t % 1) + 1) % 1;
    if (t < 0.15)      return d.clone();
    if (t < 0.25)      return lerpColor(d, k, (t - 0.15) / 0.10);
    if (t < 0.35)      return lerpColor(k, n, (t - 0.25) / 0.10);
    if (t < 0.60)      return n.clone();
    if (t < 0.70)      return lerpColor(n, w, (t - 0.60) / 0.10);
    if (t < 0.80)      return lerpColor(w, d, (t - 0.70) / 0.10);
    return d.clone();
}

function createRadialTexture(r, g, b) {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const ctx = c.getContext('2d');
    const gr = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `rgba(${r},${g},${b},1)`);
    gr.addColorStop(0.4, `rgba(${r},${g},${b},0.4)`);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
}

// ================================================================
// Toon material helpers
// ================================================================
let _gm;
function gradMap() {
    if (_gm) return _gm;
    const c = document.createElement('canvas');
    c.width = 4; c.height = 1;
    const ctx = c.getContext('2d');
    ['#444', '#888', '#ccc', '#fff'].forEach((s, i) => {
        ctx.fillStyle = s; ctx.fillRect(i, 0, 1, 1);
    });
    _gm = new THREE.CanvasTexture(c);
    _gm.minFilter = THREE.NearestFilter;
    _gm.magFilter = THREE.NearestFilter;
    return _gm;
}

function tMat(color, opts) {
    return new THREE.MeshToonMaterial({ color, gradientMap: gradMap(), ...opts });
}

// ================================================================
// Island
// ================================================================
class Island {
    constructor() {
        this.group = new THREE.Group();
        this.elapsed = 0;
        const R = CFG.ISLAND_RADIUS;
        const grass = tMat(0x4caf50);
        const dirt  = tMat(0x8d6e63);
        const rock  = tMat(0x795548);

        const top = new THREE.Mesh(new THREE.CylinderGeometry(R, R - 0.5, 2, 32), grass);
        this.group.add(top);

        const mid = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.5, R * 0.45, 7, 32), dirt);
        mid.position.y = -4.5;
        this.group.add(mid);

        const tip = new THREE.Mesh(new THREE.ConeGeometry(R * 0.45, 5, 16), rock);
        tip.position.y = -10.5;
        tip.rotation.x = Math.PI;
        this.group.add(tip);

        for (let i = 0; i < 10; i++) {
            const a = Math.random() * Math.PI * 2;
            const r = R - 2 + Math.random() * 2;
            const rk = new THREE.Mesh(
                new THREE.DodecahedronGeometry(0.7 + Math.random() * 1.3, 0),
                i % 2 === 0 ? dirt : rock
            );
            rk.position.set(Math.cos(a) * r, -1.5 - Math.random() * 5, Math.sin(a) * r);
            rk.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
            this.group.add(rk);
        }

        this._river();
        this._trees();
        this._grassPatches();
    }

    _river() {
        const s = new THREE.Shape();
        s.moveTo(-13, -1.5);
        s.bezierCurveTo(-8, 2, -3, -1, 2, 1);
        s.bezierCurveTo(7, 3, 11, 0, 14, 2);
        s.lineTo(14, 3.5);
        s.bezierCurveTo(11, 1.5, 7, 4.5, 2, 2.5);
        s.bezierCurveTo(-3, 0.5, -8, 3.5, -13, 0);
        s.closePath();
        const m = new THREE.Mesh(
            new THREE.ShapeGeometry(s),
            tMat(0x42a5f5, { transparent: true, opacity: 0.6 })
        );
        m.rotation.x = -Math.PI / 2;
        m.position.y = 1.08;
        this.group.add(m);
    }

    _trees() {
        const tk = tMat(0x795548);
        const cm = [tMat(0x2e7d32), tMat(0x388e3c), tMat(0x43a047), tMat(0x66bb6a)];
        const R = CFG.ISLAND_RADIUS;
        [[-8,-5],[-11,2],[-5,8],[4,10],[10,5],[12,-2],[5,-9],[-3,-11],[-13,0],[8,7],[-6,5],[11,-6]]
            .forEach(([x, z]) => {
                if (Math.sqrt(x * x + z * z) > R - 2) return;
                const h = 1.5 + Math.random() * 2;
                const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, h, 6), tk);
                trunk.position.set(x, 1 + h / 2, z);
                this.group.add(trunk);
                const cr = 0.7 + Math.random() * 0.9;
                const canopy = new THREE.Mesh(new THREE.SphereGeometry(cr, 7, 5), cm[Math.floor(Math.random() * cm.length)]);
                canopy.position.set(x, 1 + h + cr * 0.4, z);
                canopy.scale.y = 0.6 + Math.random() * 0.5;
                this.group.add(canopy);
            });
    }

    _grassPatches() {
        const gm = tMat(0x66bb6a);
        for (let i = 0; i < 15; i++) {
            const a = Math.random() * Math.PI * 2;
            const r = Math.random() * (CFG.ISLAND_RADIUS - 3);
            const p = new THREE.Mesh(new THREE.SphereGeometry(0.3 + Math.random() * 0.5, 5, 3), gm);
            p.position.set(Math.cos(a) * r, 1.05, Math.sin(a) * r);
            p.scale.set(1, 0.25, 1);
            this.group.add(p);
        }
    }

    update(dt) {
        this.elapsed += dt;
        this.group.position.y = Math.sin(this.elapsed * CFG.ISLAND_FLOAT_SPEED) * CFG.ISLAND_FLOAT_AMP;
    }
}

// ================================================================
// Big Ben
// ================================================================
class BigBen {
    constructor() {
        this.group = new THREE.Group();
        this.lights = [];

        const stone = tMat(0xd4b896);
        const dStone = tMat(0xb89770);
        const roof = tMat(0x546e7a);
        const gold = tMat(0xffd54f);
        const face = tMat(0xf5f0e0);

        this._box(4, 1.5, 4, dStone, 0, 0.75, 0);
        this._box(3, 10, 3, stone, 0, 6.5, 0);
        for (let y = 3; y < 11; y += 2.5) this._box(3.15, 0.15, 3.15, dStone, 0, y, 0);
        this._box(3.5, 3, 3.5, stone, 0, 13, 0);

        // Clock faces on 4 sides
        const faces = [
            [0, 13, 1.76, 0, 0, 0],
            [0, 13, -1.76, 0, Math.PI, 0],
            [1.76, 13, 0, 0, Math.PI / 2, 0],
            [-1.76, 13, 0, 0, -Math.PI / 2, 0],
        ];
        faces.forEach(([px, py, pz, rx, ry, rz]) => {
            const f = new THREE.Mesh(new THREE.CircleGeometry(1.2, 24), face);
            f.position.set(px, py, pz);
            f.rotation.set(rx, ry, rz);
            this.group.add(f);
            const rim = new THREE.Mesh(new THREE.RingGeometry(1.1, 1.25, 24), gold);
            rim.position.set(px * 1.002, py, pz * 1.002);
            rim.rotation.set(rx, ry, rz);
            this.group.add(rim);
        });

        // Pyramid roof
        const r = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 2.1, 3, 4), roof);
        r.position.y = 15.5;
        r.rotation.y = Math.PI / 4;
        this.group.add(r);

        // Gold spire
        const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.25, 3.5, 8), gold);
        sp.position.y = 18.75;
        this.group.add(sp);
        const orb = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 8), gold);
        orb.position.y = 20.6;
        this.group.add(orb);

        // Night illumination
        faces.forEach(([px, py, pz]) => {
            const l = new THREE.PointLight(0xffd080, 0, 12);
            l.position.set(px * 2.5, py, pz * 2.5);
            this.group.add(l);
            this.lights.push(l);
        });

        // Emissive glow on clock faces at night (toggled by DayNight)
        this.clockEmissiveMat = face;

        this.group.position.set(0, 1, 0);
    }

    _box(w, h, d, mat, x, y, z) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        m.position.set(x, y, z);
        this.group.add(m);
        return m;
    }

    update() { /* static landmark */ }
}

// ================================================================
// London Eye
// ================================================================
class LondonEye {
    constructor() {
        this.group = new THREE.Group();
        this.lights = [];
        this.capsules = [];

        const frame = tMat(0xeceff1);
        const capsuleMat = tMat(0x42a5f5);
        const support = tMat(0x78909c);

        this.wheelGroup = new THREE.Group();
        this.wheelGroup.position.y = 7;

        // Rim (torus default is XZ, rotate to XY for vertical wheel)
        const rim = new THREE.Mesh(new THREE.TorusGeometry(6, 0.12, 8, 48), frame);
        rim.rotation.x = Math.PI / 2;
        this.wheelGroup.add(rim);

        const inner = new THREE.Mesh(new THREE.TorusGeometry(5.5, 0.07, 8, 48), frame);
        inner.rotation.x = Math.PI / 2;
        this.wheelGroup.add(inner);

        // Spokes
        for (let i = 0; i < 16; i++) {
            const a = (i / 16) * Math.PI * 2;
            const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 12, 4), frame);
            spoke.rotation.z = a;
            this.wheelGroup.add(spoke);
        }

        // Capsules
        for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2;
            const cap = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.65, 0.5), capsuleMat);
            cap.position.set(Math.sin(a) * 6, Math.cos(a) * 6, 0);
            this.wheelGroup.add(cap);
            this.capsules.push(cap);
        }

        this.group.add(this.wheelGroup);

        // A-frame supports
        const makeLeg = (rz, px) => {
            const l = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 9, 8), support);
            l.position.set(px, 3.5, 0);
            l.rotation.z = rz;
            this.group.add(l);
        };
        makeLeg(0.18, -1.8);
        makeLeg(-0.18, 1.8);

        // Hub
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.6, 16), support);
        hub.position.y = 7;
        hub.rotation.x = Math.PI / 2;
        this.group.add(hub);

        // Platform
        const plat = new THREE.Mesh(new THREE.BoxGeometry(4, 0.4, 3), support);
        plat.position.y = 0.2;
        this.group.add(plat);

        // Night lights
        const l = new THREE.PointLight(0x4488ff, 0, 18);
        l.position.set(0, 7, 0);
        this.group.add(l);
        this.lights.push(l);

        this.group.position.set(-10, 1, 4);
        this.group.rotation.y = Math.PI / 6;
    }

    update(dt) {
        this.wheelGroup.rotation.z -= dt * 0.1;
        // Counter-rotate capsules so they stay level
        const wz = this.wheelGroup.rotation.z;
        this.capsules.forEach(c => { c.rotation.z = -wz; });
    }
}

// ================================================================
// Tower Bridge
// ================================================================
class TowerBridge {
    constructor() {
        this.group = new THREE.Group();
        this.lights = [];

        const stone = tMat(0x90a4ae);
        const blue  = tMat(0x1565c0);
        const road  = tMat(0x616161);
        const roofM = tMat(0x546e7a);
        const white = tMat(0xe8e8e8);
        const gold  = tMat(0xffd54f);

        const makeTower = (tx) => {
            const g = new THREE.Group();
            g.add(this._m(new THREE.BoxGeometry(2.5, 7, 2.5), stone, 0, 3.5, 0));
            g.add(this._m(new THREE.BoxGeometry(2.8, 2, 2.8), blue, 0, 8, 0));
            g.add(this._m(new THREE.ConeGeometry(1.8, 2.5, 4), roofM, 0, 10.25, 0, 0, Math.PI / 4, 0));
            [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(([dx, dz]) => {
                g.add(this._m(new THREE.CylinderGeometry(0.25, 0.3, 8, 8), stone, dx * 1.1, 4, dz * 1.1));
                g.add(this._m(new THREE.ConeGeometry(0.35, 1, 8), roofM, dx * 1.1, 8.5, dz * 1.1));
            });
            g.position.x = tx;
            this.group.add(g);
        };

        makeTower(-5);
        makeTower(5);

        // Upper walkways
        this.group.add(this._m(new THREE.BoxGeometry(10, 0.4, 1.8), blue, 0, 8.5, 0));
        this.group.add(this._m(new THREE.BoxGeometry(10, 0.4, 1.8), blue, 0, 7, 0));

        // Road deck
        this.group.add(this._m(new THREE.BoxGeometry(16, 0.35, 3.5), road, 0, 1.5, 0));
        this.group.add(this._m(new THREE.BoxGeometry(16, 0.4, 0.1), white, 0, 1.9, 1.7));
        this.group.add(this._m(new THREE.BoxGeometry(16, 0.4, 0.1), white, 0, 1.9, -1.7));

        // Suspension cables (simplified gold lines)
        [[-5, -7], [-5, 7], [5, -7], [5, 7]].forEach(([tx, ex]) => {
            const dy = 9 - 1.7;
            const dx = ex - tx;
            const len = Math.sqrt(dx * dx + dy * dy);
            const angle = Math.atan2(dy, dx);
            const cable = this._m(new THREE.CylinderGeometry(0.04, 0.04, len, 4), gold,
                (tx + ex) / 2, (9 + 1.7) / 2, 0);
            cable.rotation.z = angle - Math.PI / 2;
        });

        // Night lights
        [[-5, 10.5, 0], [5, 10.5, 0], [0, 9, 0]].forEach(([x, y, z]) => {
            const l = new THREE.PointLight(0xffd080, 0, 15);
            l.position.set(x, y, z);
            this.group.add(l);
            this.lights.push(l);
        });

        this.group.position.set(9, 1, -5);
        this.group.rotation.y = -0.3;
    }

    _m(geo, mat, x, y, z, rx, ry, rz) {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        if (rx || ry || rz) m.rotation.set(rx || 0, ry || 0, rz || 0);
        this.group.add(m);
        return m;
    }

    update() { /* static */ }
}

// ================================================================
// Cloud System
// ================================================================
class CloudSystem {
    constructor(scene) {
        this.clouds = [];
        this.material = new THREE.MeshBasicMaterial({
            color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false,
        });

        for (let i = 0; i < CFG.CLOUD_COUNT; i++) {
            const g = new THREE.Group();
            const puffs = 3 + Math.floor(Math.random() * 4);
            for (let j = 0; j < puffs; j++) {
                const size = 1.5 + Math.random() * 2.5;
                const p = new THREE.Mesh(new THREE.SphereGeometry(size, 7, 5), this.material);
                p.position.set((Math.random() - 0.5) * 5, (Math.random() - 0.5) * 1, (Math.random() - 0.5) * 2.5);
                p.scale.y = 0.35 + Math.random() * 0.2;
                g.add(p);
            }
            const angle = (i / CFG.CLOUD_COUNT) * Math.PI * 2;
            const r = 28 + Math.random() * 18;
            g.position.set(Math.cos(angle) * r, 14 + Math.random() * 12, Math.sin(angle) * r);
            scene.add(g);
            this.clouds.push({ group: g, angle, radius: r,
                speed: (0.005 + Math.random() * 0.015) * (Math.random() > 0.5 ? 1 : -1),
                bobPhase: Math.random() * Math.PI * 2 });
        }
    }

    updateColors(sunY) {
        const br = lerp(0.15, 1, sunY / 35);
        const warm = clamp01(1 - Math.abs(sunY) / 15) * 0.5;
        this.material.color.setRGB(br, br * (1 - warm * 0.3), br * (1 - warm * 0.5));
        this.material.opacity = lerp(0.2, 0.55, sunY / 35);
    }

    update(dt) {
        for (const c of this.clouds) {
            c.angle += c.speed * dt;
            c.bobPhase += dt * 0.3;
            c.group.position.x = Math.cos(c.angle) * c.radius;
            c.group.position.z = Math.sin(c.angle) * c.radius;
            c.group.position.y += Math.sin(c.bobPhase) * 0.003;
        }
    }
}

// ================================================================
// Weather Effects
// ================================================================

// --- Spring Mist ---
class MistEffect {
    constructor(scene) {
        this.group = new THREE.Group();
        this.sprites = [];
        const tex = this._tex();
        for (let i = 0; i < CFG.MIST_COUNT; i++) {
            const geo = new THREE.PlaneGeometry(8 + Math.random() * 7, 3 + Math.random() * 3);
            const mat = new THREE.MeshBasicMaterial({
                map: tex, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide,
            });
            const m = new THREE.Mesh(geo, mat);
            m.position.set((Math.random() - 0.5) * 30, 2 + Math.random() * 6, (Math.random() - 0.5) * 30);
            m.rotation.y = Math.random() * Math.PI;
            this.sprites.push({ mesh: m, baseOp: mat.opacity,
                drift: (Math.random() - 0.5) * 0.4, bob: Math.random() * Math.PI * 2, bobS: 0.15 + Math.random() * 0.2 });
            this.group.add(m);
        }
        this.group.visible = false;
        scene.add(this.group);
    }

    _tex() {
        const c = document.createElement('canvas'); c.width = 128; c.height = 128;
        const ctx = c.getContext('2d');
        const gr = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
        gr.addColorStop(0, 'rgba(255,255,255,0.5)');
        gr.addColorStop(0.5, 'rgba(255,255,255,0.15)');
        gr.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = gr; ctx.fillRect(0, 0, 128, 128);
        return new THREE.CanvasTexture(c);
    }

    setOpacity(o) {
        this.group.visible = o > 0.01;
        for (const s of this.sprites) s.mesh.material.opacity = s.baseOp * o;
    }

    update(dt) {
        if (!this.group.visible) return;
        for (const s of this.sprites) {
            s.mesh.position.x += s.drift * dt;
            s.bob += s.bobS * dt;
            s.mesh.position.y += Math.sin(s.bob) * 0.008;
            if (Math.abs(s.mesh.position.x) > 20) s.drift *= -1;
        }
    }
}

// --- Autumn Leaves (InstancedMesh with per-instance color) ---
class LeafEffect {
    constructor(scene) {
        this.count = CFG.LEAF_COUNT;
        this.data = [];
        const geo = new THREE.PlaneGeometry(0.4, 0.28);
        this.mat = new THREE.MeshToonMaterial({
            gradientMap: gradMap(), side: THREE.DoubleSide, transparent: true, opacity: 1,
        });
        this.mesh = new THREE.InstancedMesh(geo, this.mat, this.count);
        const colors = new Float32Array(this.count * 3);
        const palette = [[1, 0.3, 0.1], [1, 0.5, 0], [0.9, 0.7, 0.1], [0.65, 0.33, 0.1], [0.85, 0.2, 0.15]];
        const dummy = new THREE.Object3D();

        for (let i = 0; i < this.count; i++) {
            const d = {
                x: (Math.random() - 0.5) * 38, y: Math.random() * 30 + 8, z: (Math.random() - 0.5) * 38,
                vy: -(1 + Math.random() * 1.8),
                rx: Math.random() * 6, ry: Math.random() * 6, rz: Math.random() * 6,
                rsx: (Math.random() - 0.5) * 3, rsy: (Math.random() - 0.5) * 2, rsz: (Math.random() - 0.5) * 4,
                swP: Math.random() * Math.PI * 2, swF: 1 + Math.random() * 2, swA: 0.5 + Math.random() * 1.5,
            };
            this.data.push(d);
            dummy.position.set(d.x, d.y, d.z);
            dummy.updateMatrix();
            this.mesh.setMatrixAt(i, dummy.matrix);
            const c = palette[Math.floor(Math.random() * palette.length)];
            colors.set(c, i * 3);
        }
        this.mesh.instanceMatrix.needsUpdate = true;
        this.mesh.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
        this.mesh.visible = false;
        scene.add(this.mesh);
        this._dummy = new THREE.Object3D();
    }

    setOpacity(o) {
        this.mesh.visible = o > 0.01;
        this.mat.opacity = o;
    }

    // Particle update with gravity, wind sway, and rotation
    update(dt) {
        if (!this.mesh.visible) return;
        const dm = this._dummy;
        for (let i = 0; i < this.count; i++) {
            const d = this.data[i];
            d.swP += d.swF * dt;
            d.x += (Math.sin(d.swP) * d.swA) * dt;
            d.y += d.vy * dt;
            d.z += (Math.cos(d.swP * 0.7) * d.swA * 0.5) * dt;
            d.rx += d.rsx * dt; d.ry += d.rsy * dt; d.rz += d.rsz * dt;

            // Object-pool recycle: respawn above when fallen below island
            if (d.y < -6) {
                d.x = (Math.random() - 0.5) * 35;
                d.y = 20 + Math.random() * 12;
                d.z = (Math.random() - 0.5) * 35;
            }

            dm.position.set(d.x, d.y, d.z);
            dm.rotation.set(d.rx, d.ry, d.rz);
            dm.updateMatrix();
            this.mesh.setMatrixAt(i, dm.matrix);
        }
        this.mesh.instanceMatrix.needsUpdate = true;
    }
}

// --- Winter Snow (Points) ---
class SnowEffect {
    constructor(scene) {
        this.count = CFG.SNOW_COUNT;
        this.data = [];
        const pos = new Float32Array(this.count * 3);
        for (let i = 0; i < this.count; i++) {
            const d = {
                x: (Math.random() - 0.5) * 44, y: Math.random() * 35 + 5, z: (Math.random() - 0.5) * 44,
                vy: -(0.5 + Math.random() * 1.2),
                swP: Math.random() * Math.PI * 2, swF: 0.5 + Math.random() * 1.2, swA: 0.2 + Math.random() * 0.6,
            };
            this.data.push(d);
            pos.set([d.x, d.y, d.z], i * 3);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        this.mat = new THREE.PointsMaterial({
            color: 0xffffff, size: 0.28, transparent: true, opacity: 0.85,
            sizeAttenuation: true, depthWrite: false,
        });
        this.points = new THREE.Points(geo, this.mat);
        this.points.visible = false;
        scene.add(this.points);
    }

    setOpacity(o) {
        this.points.visible = o > 0.01;
        this.mat.opacity = o * 0.85;
    }

    update(dt) {
        if (!this.points.visible) return;
        const p = this.points.geometry.attributes.position.array;
        for (let i = 0; i < this.count; i++) {
            const d = this.data[i];
            d.swP += d.swF * dt;
            d.x += Math.sin(d.swP) * d.swA * dt;
            d.y += d.vy * dt;
            d.z += Math.cos(d.swP * 0.6) * d.swA * 0.4 * dt;
            if (d.y < -6) {
                d.x = (Math.random() - 0.5) * 40;
                d.y = 25 + Math.random() * 12;
                d.z = (Math.random() - 0.5) * 40;
            }
            p[i * 3] = d.x; p[i * 3 + 1] = d.y; p[i * 3 + 2] = d.z;
        }
        this.points.geometry.attributes.position.needsUpdate = true;
    }
}

// --- Summer Dust (subtle golden motes floating upward) ---
class DustEffect {
    constructor(scene) {
        this.count = 100;
        this.data = [];
        const pos = new Float32Array(this.count * 3);
        for (let i = 0; i < this.count; i++) {
            const d = {
                x: (Math.random() - 0.5) * 32, y: 2 + Math.random() * 18, z: (Math.random() - 0.5) * 32,
                vy: 0.2 + Math.random() * 0.4, swP: Math.random() * Math.PI * 2, life: Math.random() * 8,
            };
            this.data.push(d);
            pos.set([d.x, d.y, d.z], i * 3);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        this.mat = new THREE.PointsMaterial({
            color: 0xffdd88, size: 0.14, transparent: true, opacity: 0.45,
            sizeAttenuation: true, depthWrite: false,
        });
        this.points = new THREE.Points(geo, this.mat);
        this.points.visible = false;
        scene.add(this.points);
    }

    setOpacity(o) {
        this.points.visible = o > 0.01;
        this.mat.opacity = o * 0.45;
    }

    update(dt) {
        if (!this.points.visible) return;
        const p = this.points.geometry.attributes.position.array;
        for (let i = 0; i < this.count; i++) {
            const d = this.data[i];
            d.swP += dt;
            d.x += Math.sin(d.swP) * 0.15 * dt;
            d.y += d.vy * dt;
            d.z += Math.cos(d.swP * 0.7) * 0.1 * dt;
            d.life += dt;
            if (d.y > 25 || d.life > 10) {
                d.x = (Math.random() - 0.5) * 28;
                d.y = 2 + Math.random() * 3;
                d.z = (Math.random() - 0.5) * 28;
                d.life = 0;
            }
            p[i * 3] = d.x; p[i * 3 + 1] = d.y; p[i * 3 + 2] = d.z;
        }
        this.points.geometry.attributes.position.needsUpdate = true;
    }
}

// --- Unified weather controller ---
class WeatherSystem {
    constructor(scene) {
        this.effects = {
            spring: new MistEffect(scene),
            summer: new DustEffect(scene),
            autumn: new LeafEffect(scene),
            winter: new SnowEffect(scene),
        };
    }

    // Crossfade between current and next season's weather effect
    update(dt, current, next, transitionFactor) {
        for (const key of SEASONS) {
            if (key === current) {
                this.effects[key].setOpacity(1 - transitionFactor);
                this.effects[key].update(dt);
            } else if (key === next && transitionFactor > 0) {
                this.effects[key].setOpacity(transitionFactor);
                this.effects[key].update(dt);
            } else {
                this.effects[key].setOpacity(0);
            }
        }
    }

    activeParticleCount(current, next, tf) {
        let n = 0;
        const counts = { spring: CFG.MIST_COUNT, summer: 100, autumn: CFG.LEAF_COUNT, winter: CFG.SNOW_COUNT };
        n += Math.round(counts[current] * (1 - tf));
        if (tf > 0) n += Math.round(counts[next] * tf);
        return n;
    }
}

// ================================================================
// Season Manager
// ================================================================
class SeasonManager {
    constructor() { this.elapsed = 0; this.index = 0; this.transition = 0; }

    update(dt) {
        this.elapsed += dt;
        const total = CFG.SEASON_DURATION * 4;
        const cycle = this.elapsed % total;
        this.index = Math.floor(cycle / CFG.SEASON_DURATION) % 4;
        const within = cycle - this.index * CFG.SEASON_DURATION;
        const tStart = CFG.SEASON_DURATION - CFG.SEASON_TRANSITION;
        this.transition = within > tStart ? (within - tStart) / CFG.SEASON_TRANSITION : 0;
    }

    current()   { return SEASONS[this.index]; }
    next()      { return SEASONS[(this.index + 1) % 4]; }
    factor()    { return this.transition; }

    jumpTo(i) {
        this.index = ((i % 4) + 4) % 4;
        this.elapsed = this.index * CFG.SEASON_DURATION;
        this.transition = 0;
    }

    prev() { this.jumpTo(this.index - 1); }
    nextSeason() { this.jumpTo(this.index + 1); }
}

// ================================================================
// Day / Night Cycle
// ================================================================
class DayNightCycle {
    constructor(app) {
        this.app = app;
        this.time = 0; // 0-1, 0 = noon

        // Sun visual
        const sunGeo = new THREE.SphereGeometry(2.5, 16, 16);
        const sunMat = new THREE.MeshBasicMaterial({ color: 0xffee55 });
        this.sun = new THREE.Mesh(sunGeo, sunMat);
        app.scene.add(this.sun);
        const sunGlow = new THREE.Sprite(
            new THREE.SpriteMaterial({ map: createRadialTexture(255, 238, 100), transparent: true, depthWrite: false })
        );
        sunGlow.scale.set(14, 14, 1);
        this.sun.add(sunGlow);

        // Moon visual
        const moonGeo = new THREE.SphereGeometry(1.8, 16, 16);
        const moonMat = new THREE.MeshBasicMaterial({ color: 0xddeeff });
        this.moon = new THREE.Mesh(moonGeo, moonMat);
        app.scene.add(this.moon);
        const moonGlow = new THREE.Sprite(
            new THREE.SpriteMaterial({ map: createRadialTexture(200, 210, 240), transparent: true, depthWrite: false })
        );
        moonGlow.scale.set(8, 8, 1);
        this.moon.add(moonGlow);

        this.sunY = 50; // exported for other systems
        this.skyColor = new THREE.Color(0x87ceeb);
    }

    update(dt, currentSeason, nextSeason, seasonTransition) {
        this.time = (this.time + dt / CFG.DAY_DURATION) % 1;

        // Circular orbit: 0=noon(top), 0.25=dusk, 0.5=midnight, 0.75=dawn
        const angle = this.time * Math.PI * 2;
        const R = 55;
        const sy = Math.cos(angle) * R;
        const sx = Math.sin(angle) * R;
        this.sun.position.set(sx, sy, 0);
        this.moon.position.set(-sx, -sy, 0);
        this.sunY = sy;

        this.sun.visible = sy > -8;
        this.moon.visible = -sy > -8;

        // Directional light follows sun
        this.app.sunLight.position.copy(this.sun.position);
        this.app.sunLight.intensity = Math.max(0, sy / R) * 1.6;

        this.app.moonLight.position.copy(this.moon.position);
        this.app.moonLight.intensity = Math.max(0, -sy / R) * 0.3;

        // Sky color blended between season palettes
        const c1 = skyColorAt(this.time, SKY[currentSeason]);
        const c2 = skyColorAt(this.time, SKY[nextSeason]);
        this.skyColor = lerpColor(c1, c2, seasonTransition);
        this.app.scene.background = this.skyColor;

        // Fog
        const baseDensity = lerp(FOG_DENSITY[currentSeason], FOG_DENSITY[nextSeason], seasonTransition);
        const nightBoost = lerp(1, 1.4, smoothstep(5, -15, sy));
        this.app.scene.fog.color.copy(this.skyColor);
        this.app.scene.fog.density = baseDensity * nightBoost;

        // Ambient light
        const dayAmt = clamp01(sy / 30);
        this.app.ambientLight.intensity = lerp(0.08, 0.5, dayAmt);
        this.app.ambientLight.color.copy(this.skyColor).lerp(new THREE.Color(1, 1, 1), 0.4);

        // Hemisphere light
        this.app.hemiLight.color.copy(this.skyColor);
        this.app.hemiLight.intensity = lerp(0.1, 0.4, dayAmt);

        // Building lights on at dusk, off at dawn
        const lightsOn = smoothstep(5, -5, sy);
        const allLights = [
            ...this.app.bigBen.lights,
            ...this.app.londonEye.lights,
            ...this.app.towerBridge.lights,
        ];
        for (const l of allLights) l.intensity = lightsOn * 2.5;

        // Clouds
        this.app.clouds.updateColors(sy);
    }

    getLabel() {
        const t = this.time;
        if (t < 0.15 || t > 0.85) return 'Day';
        if (t < 0.35) return 'Dusk';
        if (t < 0.65) return 'Night';
        return 'Dawn';
    }
}

// ================================================================
// HUD
// ================================================================
class HUD {
    constructor(app) {
        this.app = app;
        this.fps = 0;
        this.frames = 0;
        this.timer = 0;
        this.elSeason = document.getElementById('season-label');
        this.elTime   = document.getElementById('time-label');
        this.elFPS    = document.getElementById('fps-counter');

        document.getElementById('btn-prev').addEventListener('click', () => app.seasonMgr.prev());
        document.getElementById('btn-next').addEventListener('click', () => app.seasonMgr.nextSeason());

        document.addEventListener('keydown', (e) => {
            if (e.key >= '1' && e.key <= '4') app.seasonMgr.jumpTo(+e.key - 1);
            if (e.key === 'ArrowLeft') app.seasonMgr.prev();
            if (e.key === 'ArrowRight') app.seasonMgr.nextSeason();
        });
    }

    update(dt) {
        this.frames++;
        this.timer += dt;
        if (this.timer >= 0.5) {
            this.fps = Math.round(this.frames / this.timer);
            this.timer = 0; this.frames = 0;
        }
        this.elSeason.textContent = this.app.seasonMgr.current();
        this.elTime.textContent = this.app.dayNight.getLabel();
        this.elFPS.textContent = this.fps + ' FPS';
    }
}

// ================================================================
// App
// ================================================================
class App {
    constructor() {
        const canvas = document.getElementById('canvas');
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;

        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x87ceeb);
        this.scene.fog = new THREE.FogExp2(0x87ceeb, 0.008);

        this.camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 500);
        this.camera.position.set(28, 20, 28);

        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.target.set(0, 5, 0);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.08;
        this.controls.minDistance = 15;
        this.controls.maxDistance = 80;
        this.controls.maxPolarAngle = Math.PI * 0.48;
        this.controls.minPolarAngle = 0.2;
        this.controls.update();

        this._initLights();

        // Build scene
        this.island = new Island();
        this.scene.add(this.island.group);

        this.bigBen = new BigBen();
        this.island.group.add(this.bigBen.group);

        this.londonEye = new LondonEye();
        this.island.group.add(this.londonEye.group);

        this.towerBridge = new TowerBridge();
        this.island.group.add(this.towerBridge.group);

        this.clouds  = new CloudSystem(this.scene);
        this.weather = new WeatherSystem(this.scene);
        this.seasonMgr = new SeasonManager();
        this.dayNight  = new DayNightCycle(this);
        this.hud = new HUD(this);

        window.addEventListener('resize', () => this._onResize());

        this.clock = new THREE.Clock();
        this._animate();
    }

    _initLights() {
        this.ambientLight = new THREE.AmbientLight(0xffffff, 0.4);
        this.scene.add(this.ambientLight);

        this.hemiLight = new THREE.HemisphereLight(0x87ceeb, 0x3a2a1a, 0.35);
        this.scene.add(this.hemiLight);

        this.sunLight = new THREE.DirectionalLight(0xfff4d6, 1.5);
        this.sunLight.position.set(0, 50, 0);
        this.scene.add(this.sunLight);

        this.moonLight = new THREE.DirectionalLight(0xaabbdd, 0.2);
        this.moonLight.position.set(0, -50, 0);
        this.scene.add(this.moonLight);
    }

    _onResize() {
        const w = window.innerWidth, h = window.innerHeight;
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(w, h);
    }

    _animate() {
        requestAnimationFrame(() => this._animate());
        const dt = Math.min(this.clock.getDelta(), 0.05);

        this.island.update(dt);
        this.londonEye.update(dt);

        this.seasonMgr.update(dt);
        const cur = this.seasonMgr.current();
        const nxt = this.seasonMgr.next();
        const tf  = this.seasonMgr.factor();

        this.dayNight.update(dt, cur, nxt, tf);
        this.weather.update(dt, cur, nxt, tf);
        this.clouds.update(dt);

        this.controls.update();
        this.hud.update(dt);

        this.renderer.render(this.scene, this.camera);
    }
}

// ================================================================
// Bootstrap
// ================================================================
new App();
