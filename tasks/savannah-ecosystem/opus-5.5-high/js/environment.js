/* =====================================================================
 * environment.js — SeasonManager, Palette and the behaviour model that
 * converts (season, weather) into animal behaviour multipliers.
 * ===================================================================== */
(function () {
  'use strict';
  const SV = window.SV;
  const U = SV.util;

  /* ------------------------------------------------------------------
   * SeasonManager
   * Dry <-> Wet rotation every `period` seconds (default 60 s) or
   * manually. `blend` is the continuous 0 (dry) … 1 (wet) value used by
   * every visual / behavioural system.
   *
   * SEASON TRANSITION ALGORITHM
   *   When the season flips we do NOT snap: we record the current blend
   *   as `from`, the destination (0 or 1) as `to`, and advance a
   *   normalised clock `transT` over TRANSITION seconds. The blend is
   *   lerp(from, to, smoothstep(transT)), giving an ease-in/ease-out
   *   colour + behaviour morph. Because `from` is the *current* value,
   *   toggling again mid-transition reverses smoothly from wherever the
   *   blend currently is (no visual pop).
   * ------------------------------------------------------------------ */
  class SeasonManager {
    constructor(period) {
      this.period = period || 60;
      this.season = 'dry';
      this.blend = 0;
      this.from = 0;
      this.to = 0;
      this.transT = 1;
      this.TRANSITION = 6; // seconds
      this.elapsed = 0;
      this.auto = true;
      this.listeners = [];
    }
    onChange(fn) { this.listeners.push(fn); }
    get remaining() { return Math.max(0, this.period - this.elapsed); }
    get progress() { return U.clamp(this.elapsed / this.period, 0, 1); }

    set(season, reason) {
      if (season === this.season) return;
      this.season = season;
      this.from = this.blend;
      this.to = season === 'wet' ? 1 : 0;
      this.transT = 0;
      this.elapsed = 0;
      for (const fn of this.listeners) fn(season, reason || 'manual');
    }
    toggle(reason) { this.set(this.season === 'dry' ? 'wet' : 'dry', reason); }

    update(dt) {
      if (this.auto) {
        this.elapsed += dt;
        if (this.elapsed >= this.period) this.toggle('auto');
      }
      if (this.transT < 1) {
        this.transT = Math.min(1, this.transT + dt / this.TRANSITION);
        this.blend = U.lerp(this.from, this.to, U.smoothstep(this.transT));
      }
    }
  }

  /* ------------------------------------------------------------------
   * Palette — season colours blended continuously, then tinted by the
   * weather mix (overcast sky, wet/dark ground, snow cover).
   * ------------------------------------------------------------------ */
  const DRY = {
    skyTop: '#5c8cc4', skyMid: '#b5c7cf', skyLow: '#f4cf92', sun: '#fff0c2',
    mtnFar: '#a894ab', mtnNear: '#917f8f', snowCap: '#f6f1f4',
    hillFar: '#bf9d62', hillNear: '#a9864c', hillTree: '#6f6234',
    groundTop: '#d9b56a', groundBot: '#a2742f', patch: '#b88a45',
    grassA: '#b98d3c', grassB: '#ecd08a', grassFg: '#6e5220',
    canopy: '#74803c', canopyHi: '#a5aa58', canopyDark: '#4d5527', trunk: '#5b4231',
    water: '#6b8b8f', mud: '#8a6a45',
    lionBody: '#c48a3c', lioness: '#d4a258', lionBelly: '#efd3a0', lionDark: '#5e3a1a',
    mane1: '#4f2a10', mane2: '#9a5822',
    eleBody: '#9e8676', eleDark: '#6d5a4e', eleEar: '#8d7566',
    leoBody: '#deaa4c', leoBelly: '#f5e2b6', leoSpot: '#2c1f12',
  };
  const WET = {
    skyTop: '#2c74cc', skyMid: '#8cc3ea', skyLow: '#dcf0ea', sun: '#fffbe8',
    mtnFar: '#86a6bd', mtnNear: '#5f8597', snowCap: '#f7fbff',
    hillFar: '#78a65a', hillNear: '#5b8d3f', hillTree: '#2f5a24',
    groundTop: '#97bd5b', groundBot: '#4a7b2a', patch: '#6f9a3c',
    grassA: '#3d7226', grassB: '#a4d35c', grassFg: '#244d17',
    canopy: '#3d7b2f', canopyHi: '#71b04a', canopyDark: '#24501c', trunk: '#4a3628',
    water: '#4a8db3', mud: '#6b5237',
    lionBody: '#c18a40', lioness: '#d0a05a', lionBelly: '#eed4a4', lionDark: '#5a3818',
    mane1: '#4a2810', mane2: '#8f5422',
    eleBody: '#8c8e95', eleDark: '#5f6168', eleEar: '#7d7f87',
    leoBody: '#dfa94a', leoBelly: '#f6e4ba', leoSpot: '#2a1d10',
  };
  const SKY_KEYS = ['skyTop', 'skyMid', 'skyLow'];
  const FAR_KEYS = ['mtnFar', 'mtnNear', 'hillFar', 'hillNear', 'hillTree'];
  const GROUND_KEYS = ['groundTop', 'groundBot', 'patch', 'grassA', 'grassB', 'grassFg', 'mud'];
  const TREE_KEYS = ['canopy', 'canopyHi', 'canopyDark'];
  const ANIMAL_KEYS = ['lionBody', 'lioness', 'lionBelly', 'lionDark', 'mane1', 'mane2',
    'eleBody', 'eleDark', 'eleEar', 'leoBody', 'leoBelly', 'leoSpot'];
  const SNOW_RGB = [238, 243, 250];

  class Palette {
    constructor() {
      this.dry = {}; this.wet = {}; this.c = {}; this.s = {};
      for (const k in DRY) {
        this.dry[k] = U.hexToRgb(DRY[k]);
        this.wet[k] = U.hexToRgb(WET[k]);
        this.c[k] = [0, 0, 0];
      }
      this._tmp = [0, 0, 0];
      this.update(0, { overcast: [255, 255, 255], overcastAmt: 0, groundDark: 0, wetLook: 0, sunVis: 1 }, 0);
    }

    update(seasonBlend, wm, snowCover) {
      const c = this.c, s = this.s;
      for (const k in DRY) U.mixRgb(this.dry[k], this.wet[k], seasonBlend, c[k]);

      // overcast skies
      for (const k of SKY_KEYS) U.mixRgb(c[k], wm.overcast, wm.overcastAmt * (k === 'skyLow' ? 0.8 : 1), c[k]);
      // distant layers fade into haze when the sky closes in
      for (const k of FAR_KEYS) U.mixRgb(c[k], c.skyLow, wm.overcastAmt * 0.45, c[k]);
      // wet ground is darker and more saturated; snow whitens it
      const gd = 1 - wm.groundDark;
      for (const k of GROUND_KEYS) {
        U.scaleRgb(c[k], gd, c[k]);
        U.mixRgb(c[k], SNOW_RGB, snowCover * (k === 'grassFg' ? 0.35 : k === 'mud' ? 0.4 : 0.78), c[k]);
      }
      for (const k of TREE_KEYS) U.scaleRgb(c[k], 1 - wm.groundDark * 0.6, c[k]);
      // the snow cap grows with snow cover
      U.mixRgb(c.mtnFar, SNOW_RGB, snowCover * 0.35, c.mtnFar);
      // animals look darker when soaked
      for (const k of ANIMAL_KEYS) U.scaleRgb(c[k], 1 - wm.wetLook * 0.17, c[k]);

      for (const k in c) s[k] = U.rgbStr(c[k]);

      // derived colours
      s.eleFar = U.rgbStr(U.scaleRgb(c.eleBody, 0.8, this._tmp));
      s.lionFar = U.rgbStr(U.scaleRgb(c.lionBody, 0.78, this._tmp));
      s.lionessFar = U.rgbStr(U.scaleRgb(c.lioness, 0.78, this._tmp));
      s.leoFar = U.rgbStr(U.scaleRgb(c.leoBody, 0.78, this._tmp));
      s.eleLight = U.rgbStr(U.scaleRgb(c.eleBody, 1.12, this._tmp));
      s.waterHi = U.rgbStr(U.mixRgb(c.skyMid, [255, 255, 255], 0.35, this._tmp));
      s.reflect = U.rgbStr(U.mixRgb(c.water, c.skyMid, 0.55, this._tmp));
      s.ripple = 'rgba(235,245,255,1)';
      s.rain = U.rgbStr(U.mixRgb([205, 220, 240], wm.overcast, 0.25, this._tmp), 0.5);
      s.rainHeavy = U.rgbStr(U.mixRgb([195, 210, 232], wm.overcast, 0.2, this._tmp), 0.58);
      s.rainSplash = 'rgba(225,236,250,0.75)';
      s.mist = U.rgbStr(U.mixRgb(c.skyLow, [220, 225, 232], 0.5, this._tmp));
      s.dust = U.rgbStr(U.mixRgb(c.groundTop, [215, 185, 140], 0.6, this._tmp));
      s.leafA = U.rgbStr(c.canopyHi);
      s.leafB = 'rgb(150,112,52)';
      s.mote = 'rgb(255,246,196)';
      s.shadow = 'rgba(40,28,12,' + (0.12 + 0.16 * wm.sunVis).toFixed(3) + ')';
    }
  }

  /* ------------------------------------------------------------------
   * Behaviour model. Produces multipliers every frame from the smoothly
   * blended season (0 dry … 1 wet) and weather weights (each 0…1, they
   * cross-fade during a weather change), so animal behaviour also
   * transitions gradually instead of snapping.
   *
   *  Wet season  → grass is lush: more active, faster, looser herds,
   *                more grazing, leopards climb more often.
   *  Dry season  → heat & scarce water: slower, herds bunch together
   *                (tight cohesion), lions rest a lot, elephants are
   *                thirsty and head to the waterhole, dusty footsteps.
   * ------------------------------------------------------------------ */
  function computeEnv(env, seasonBlend, w, snowCover) {
    const wet = seasonBlend, dry = 1 - wet;
    const rainy = U.clamp(w.rain + w.heavy + w.thunder * 0.9 + w.tornado * 0.3, 0, 1);
    env.wet = wet;
    env.heat = w.sunny * (0.35 + 0.65 * dry);
    env.cold = U.clamp(w.snow + snowCover * 0.3, 0, 1);
    env.storm = w.thunder;
    env.twister = w.tornado;
    env.rainy = rainy;
    env.wetLook = U.clamp(w.rain * 0.6 + w.heavy + w.thunder * 0.9 + w.tornado * 0.3, 0, 1);

    env.speedMul = U.lerp(0.86, 1.15, wet) *
      (1 - 0.08 * w.rain - 0.25 * w.heavy - 0.32 * w.snow - 0.05 * w.thunder) *
      (1 - 0.12 * env.heat * dry);
    env.activity = U.lerp(0.7, 1.4, wet) * (1 - 0.35 * w.snow - 0.2 * w.heavy) * (1 - 0.2 * env.heat) +
      0.35 * w.thunder;
    // herd spacing multiplier (lower = tighter bunching)
    env.cohesion = U.clamp(U.lerp(0.62, 1.15, wet) *
      (1 - 0.3 * w.heavy - 0.35 * w.snow - 0.32 * w.thunder - 0.25 * w.tornado), 0.36, 1.3);
    env.restMul = (1 + 1.7 * env.heat) * (1 + 0.8 * w.heavy + 0.7 * w.snow) *
      (1 - 0.85 * w.thunder) * (1 - 0.9 * w.tornado) * U.lerp(1.25, 0.8, wet);
    // leopards: climb trees to stay dry / cool in shade; AVOID trees in lightning
    env.climbMul = (1 + 1.6 * w.rain + 1.3 * w.heavy + 0.8 * env.heat) *
      (1 - 0.95 * w.thunder) * (1 - 0.9 * w.tornado) * U.lerp(0.9, 1.25, wet);
    env.thirst = U.lerp(1, 0.45, wet) * (1 + 0.6 * env.heat) * (1 - 0.5 * rainy);
    env.dusty = dry * (w.sunny * 0.8 + w.tornado);
    env.earFlap = 1 + 2 * env.heat;
    return env;
  }

  SV.SeasonManager = SeasonManager;
  SV.Palette = Palette;
  SV.computeEnv = computeEnv;
})();
