// Drives the 15-second day -> dusk -> night -> dawn loop: sun/moon position, the two
// directional lights, hemisphere ambient, sky dome colours and the star field, all as
// smooth continuous functions of a single `phase` value in [0, 1).
window.LDN = window.LDN || {};

(function (LDN) {
  "use strict";

  // Samples one of the four fixed keyframes (t = 0 / 0.25 / 0.5 / 0.75, standing for
  // dawn / noon / dusk / midnight) and linearly blends within whichever quarter the
  // current phase falls in. Because the keyframes are always equally spaced we can
  // find the segment with simple division instead of a general keyframe search.
  function sampleKeyframes(keys, phase, out) {
    var p = phase - Math.floor(phase);
    var idx = Math.floor(p / 0.25) % 4;
    var nextIdx = (idx + 1) % 4;
    var localT = (p - idx * 0.25) / 0.25;
    out.copy(keys[idx].c).lerp(keys[nextIdx].c, localT);
    return out;
  }

  LDN.DayNightCycle = function (THREE, opts) {
    opts = opts || {};
    this.THREE = THREE;
    this.CYCLE = opts.cycleDuration || 15;
    this.radius = opts.radius || 150;
    this.timeOffset = (opts.startPhase || 0) * this.CYCLE;
    this._lastElapsed = 0;

    this.group = new THREE.Group();

    var sunTex = LDN.makeDiscTexture(THREE, "255,248,224", 0.3);
    var sunGlowTex = LDN.makeDiscTexture(THREE, "255,221,140", 0.02);
    this.sunMat = new THREE.SpriteMaterial({ map: sunTex, transparent: true, depthWrite: false, fog: false });
    this.sun = new THREE.Sprite(this.sunMat);
    this.sun.scale.set(14, 14, 1);
    this.sunGlowMat = new THREE.SpriteMaterial({
      map: sunGlowTex,
      transparent: true,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    });
    this.sunGlow = new THREE.Sprite(this.sunGlowMat);
    this.sunGlow.scale.set(46, 46, 1);
    this.group.add(this.sun, this.sunGlow);

    var moonTex = LDN.makeDiscTexture(THREE, "226,233,246", 0.35);
    var moonGlowTex = LDN.makeDiscTexture(THREE, "170,195,255", 0.02);
    this.moonMat = new THREE.SpriteMaterial({ map: moonTex, transparent: true, depthWrite: false, fog: false });
    this.moon = new THREE.Sprite(this.moonMat);
    this.moon.scale.set(10, 10, 1);
    this.moonGlowMat = new THREE.SpriteMaterial({
      map: moonGlowTex,
      transparent: true,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    });
    this.moonGlow = new THREE.Sprite(this.moonGlowMat);
    this.moonGlow.scale.set(28, 28, 1);
    this.group.add(this.moon, this.moonGlow);

    this.sunLight = new THREE.DirectionalLight(0xfff1d8, 0);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    var shadowRange = opts.shadowRange || 70;
    this.sunLight.shadow.camera.left = -shadowRange;
    this.sunLight.shadow.camera.right = shadowRange;
    this.sunLight.shadow.camera.top = shadowRange;
    this.sunLight.shadow.camera.bottom = -shadowRange;
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = this.radius * 2.4;
    this.sunLight.shadow.bias = -0.0015;
    this.group.add(this.sunLight, this.sunLight.target);

    this.moonLight = new THREE.DirectionalLight(0x7f9bd6, 0);
    this.moonLight.castShadow = false;
    this.group.add(this.moonLight, this.moonLight.target);

    this.hemi = new THREE.HemisphereLight(0x8fb8e8, 0x4a3a2c, 0.6);
    this.group.add(this.hemi);

    this.stars = new LDN.StarField(THREE, opts.starCount || 650, (opts.skyRadius || 820) * 0.95);
    this.group.add(this.stars.points);

    this.sky = opts.sky || null;

    this._skyTop = new THREE.Color();
    this._skyBottom = new THREE.Color();
    this._ambientColor = new THREE.Color();
    this._groundColor = new THREE.Color();

    // Keyframes at dawn(0) / noon(0.25) / dusk(0.5) / midnight(0.75).
    this.skyTopKeys = [
      { c: new THREE.Color(0xffd3b0) },
      { c: new THREE.Color(0x4fa6e8) },
      { c: new THREE.Color(0xff7a46) },
      { c: new THREE.Color(0x0c1130) },
    ];
    this.skyBottomKeys = [
      { c: new THREE.Color(0xffe9c7) },
      { c: new THREE.Color(0xd8ecf6) },
      { c: new THREE.Color(0xffc98a) },
      { c: new THREE.Color(0x1b2550) },
    ];
    this.ambientKeys = [
      { c: new THREE.Color(0xffcfa0) },
      { c: new THREE.Color(0xcfe3ff) },
      { c: new THREE.Color(0xff9a66) },
      { c: new THREE.Color(0x1c2440) },
    ];
    this.groundKeys = [
      { c: new THREE.Color(0x6b5a4a) },
      { c: new THREE.Color(0x4a3a2c) },
      { c: new THREE.Color(0x3a2c28) },
      { c: new THREE.Color(0x10141f) },
    ];

    this.phase = opts.startPhase || 0;
    this.dayFactor = 0;
    this.nightFactor = 0;
    this.lightsOnFactor = 0;
  };

  // Core algorithm: a single sine of the phase angle drives sun elevation; the moon
  // sits exactly opposite. Everything else (light intensity, ambient colour, sky
  // gradient, star opacity, landmark lamp factor) is a smooth, independent function of
  // that one elevation value, which is what keeps every transition glitch-free.
  LDN.DayNightCycle.prototype.update = function (dt, elapsed) {
    this._lastElapsed = elapsed;
    var p = ((elapsed + this.timeOffset) % this.CYCLE) / this.CYCLE;
    if (p < 0) p += 1;
    this.phase = p;

    var angle = p * Math.PI * 2;
    var sunElevation = Math.sin(angle);

    var sunX = Math.cos(angle) * this.radius;
    var sunY = Math.sin(angle) * this.radius;
    this.sun.position.set(sunX, sunY, -this.radius * 0.3);
    this.sunGlow.position.copy(this.sun.position);

    var moonAngle = angle + Math.PI;
    var moonX = Math.cos(moonAngle) * this.radius * 0.88;
    var moonY = Math.sin(moonAngle) * this.radius * 0.88;
    this.moon.position.set(moonX, moonY, -this.radius * 0.26);
    this.moonGlow.position.copy(this.moon.position);

    var dayFactor = LDN.clamp(sunElevation, 0, 1);
    var nightFactor = LDN.clamp(-sunElevation, 0, 1);
    this.dayFactor = dayFactor;
    this.nightFactor = nightFactor;

    this.sunMat.opacity = LDN.smoothstep(-0.1, 0.05, sunElevation);
    this.sunGlowMat.opacity = this.sunMat.opacity * 0.9;
    this.moonMat.opacity = LDN.smoothstep(-0.1, 0.05, -sunElevation);
    this.moonGlowMat.opacity = this.moonMat.opacity * 0.85;

    var sunStrength = LDN.smoothstep(-0.15, 0.3, sunElevation);
    this.sunLight.intensity = sunStrength * 2.6;
    this.sunLight.position.copy(this.sun.position).normalize().multiplyScalar(80);

    var moonStrength = LDN.smoothstep(-0.15, 0.3, -sunElevation);
    this.moonLight.intensity = moonStrength * 0.55;
    this.moonLight.position.copy(this.moon.position).normalize().multiplyScalar(80);

    sampleKeyframes(this.ambientKeys, p, this._ambientColor);
    sampleKeyframes(this.groundKeys, p, this._groundColor);
    this.hemi.color.copy(this._ambientColor);
    this.hemi.groundColor.copy(this._groundColor);
    this.hemi.intensity = LDN.lerp(0.45, 0.9, dayFactor);

    sampleKeyframes(this.skyTopKeys, p, this._skyTop);
    sampleKeyframes(this.skyBottomKeys, p, this._skyBottom);
    if (this.sky) this.sky.update(this._skyTop, this._skyBottom);

    this.stars.setOpacity(LDN.smoothstep(0.08, 0.35, nightFactor));

    // Landmarks switch on early in dusk and off again just before dawn completes.
    this.lightsOnFactor = LDN.smoothstep(0.03, 0.22, nightFactor);

    return {
      phase: p,
      dayFactor: dayFactor,
      nightFactor: nightFactor,
      lightsOnFactor: this.lightsOnFactor,
      skyTop: this._skyTop,
      skyBottom: this._skyBottom,
      timeLabel: this._timeLabel(p),
    };
  };

  LDN.DayNightCycle.prototype._timeLabel = function (phase) {
    if (phase < 0.12 || phase >= 0.95) return "Dawn";
    if (phase < 0.38) return "Day";
    if (phase < 0.58) return "Dusk";
    return "Night";
  };

  // Re-anchors the internal time offset so the next update() lands exactly on the
  // requested phase, then carries on advancing normally from there.
  LDN.DayNightCycle.prototype.setPhase = function (p) {
    this.timeOffset = p * this.CYCLE - this._lastElapsed;
  };
})(window.LDN);
