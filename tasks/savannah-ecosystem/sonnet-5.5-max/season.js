/* ==========================================================================
 * season.js  -  SeasonManager
 *
 * Two seasons (Dry / Wet) rotate automatically every 60 s (or manually via UI / keyboard).
 *
 * KEY ALGORITHM - smooth season transition:
 *   `blend` moves linearly toward `target` (0 = dry, 1 = wet) taking `transitionTime` seconds;
 *   the value used for rendering and for animal behaviour is `t = smoothstep(blend)`.
 *   Every colour of the scene is a pair [dry, wet] mixed by `t`, and every behaviour multiplier is
 *   `lerp(dryValue, wetValue, t)`  =>  the whole ecosystem eases between seasons, nothing "pops".
 * ========================================================================== */
(function (SV) {
  'use strict';
  const { hex, mixc, rgb, rgba, lerp, approach, smoothstep } = SV;

  /** [dry, wet] colour pairs for every season dependent colour in the scene */
  const PAIRS = {
    skyTop: ['#4a8ece', '#2270d6'],
    skyMid: ['#86bae0', '#62aef0'],
    skyHorizon: ['#fad6a0', '#d4eeff'],
    sunCore: ['#ffeeb0', '#fffae2'],
    sunGlow: ['#ffac54', '#ffeeaa'],
    farMount: ['#b28c98', '#7498b8'],
    midMount: ['#987664', '#52827c'],
    hill: ['#8c6e48', '#407848'],
    hillDark: ['#705638', '#2c6038'],
    groundFar: ['#d6b874', '#88ba5c'],
    groundNear: ['#b08646', '#429032'],
    grassLight: ['#e8ca78', '#92d25a'],
    grassDark: ['#987234', '#28702e'],
    soil: ['#ac8456', '#62482e'],
    canopy: ['#7e8236', '#2e7e36'],
    canopyHi: ['#b4ac4e', '#60b048'],
    canopyDark: ['#505026', '#1a5426'],
    trunk: ['#583c2a', '#44302a'],
    water: ['#768e8e', '#408eb4'],
    waterDeep: ['#4c6a72', '#205e8c'],
    mud: ['#98724e', '#664e34'],
    cloudShade: ['#ecd0ba', '#c4d4e8'],
    fog: ['#ecd6b0', '#d8e6f4']
  };
  const PAL = {};
  for (const k in PAIRS) PAL[k] = [hex(PAIRS[k][0]), hex(PAIRS[k][1])];

  const NAMES = { dry: { label: 'Dry Season', zh: '乾季', short: 'Dry' }, wet: { label: 'Wet Season', zh: '濕季', short: 'Wet' } };

  class SeasonManager {
    /** @param {SV.EventBus} events */
    constructor(events) {
      this.events = events;
      this.period = 60;              // seconds between automatic rotations
      this.transitionTime = 6;       // seconds a crossfade takes
      this.current = 'dry';          // the season we are in (or heading to)
      this.target = 0;               // 0 dry / 1 wet
      this.blend = 0;                // linear 0..1
      this.t = 0;                    // eased 0..1 (0 = pure dry, 1 = pure wet)
      this.timer = this.period;      // seconds until the next automatic rotation
      this.auto = true;
      this.cur = {};                 // mixed [r,g,b] per palette key, refreshed when `t` changes
      this.css = {};                 // cached rgb() strings (no per-frame string churn while stable)
      for (const k in PAL) { this.cur[k] = [0, 0, 0]; this.css[k] = ''; }
      this.remix();
    }

    /** advance; `dtReal` is un-clamped wall-clock seconds so the 60 s cadence stays honest */
    update(dtReal) {
      if (this.auto) {
        this.timer -= dtReal;
        if (this.timer <= 0) this.set(this.current === 'dry' ? 'wet' : 'dry', false);
      }
      this.blend = approach(this.blend, this.target, dtReal / this.transitionTime);
      const t = smoothstep(0, 1, this.blend);
      if (Math.abs(t - this.t) > 0.0004 || (t !== this.t && (t === 0 || t === 1))) { this.t = t; this.remix(); }
    }

    /** @param {'dry'|'wet'} name  @param {boolean} manual */
    set(name, manual) {
      if (name !== 'dry' && name !== 'wet') return;
      this.timer = this.period;                        // every switch restarts the 60 s clock
      if (name === this.current) return;
      this.current = name;
      this.target = name === 'wet' ? 1 : 0;
      this.events.emit('season:change', name, !!manual);
    }
    toggle(manual) { this.set(this.current === 'dry' ? 'wet' : 'dry', manual); }
    setAuto(on) { this.auto = !!on; if (on) this.timer = this.period; this.events.emit('season:auto', this.auto); }

    remix() {
      const t = this.t;
      for (const k in PAL) {
        mixc(PAL[k][0], PAL[k][1], t, this.cur[k]);
        this.css[k] = rgb(this.cur[k]);
      }
    }

    /** seasonal behaviour multiplier helper: lerp(dryValue, wetValue, t) */
    mix(dryValue, wetValue) { return lerp(dryValue, wetValue, this.t); }
    rgba(key, a) { return rgba(this.cur[key], a); }
    get label() { return NAMES[this.current].label; }
    get secondsLeft() { return Math.max(0, Math.ceil(this.timer)); }
    get progress() { return this.auto ? 1 - this.timer / this.period : 0; }
  }

  SV.SEASON_NAMES = NAMES;
  SV.SeasonManager = SeasonManager;
})(window.SV = window.SV || {});
