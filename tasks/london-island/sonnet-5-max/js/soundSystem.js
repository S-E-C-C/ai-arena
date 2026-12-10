// Lightweight procedural ambience (Web Audio only, no audio files): filtered noise for
// wind plus a soft low drone, both of which track the current season blend and the
// day/night cycle. Lazily created on the first user gesture to respect autoplay policy,
// and stays muted until the user explicitly opts in via the HUD sound button.
window.LDN = window.LDN || {};

(function (LDN) {
  "use strict";

  LDN.SoundSystem = function () {
    this.ctx = null;
    this.ready = false;
    this.muted = true;
  };

  LDN.SoundSystem.prototype._ensureContext = function () {
    if (this.ctx) return;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();

    var sampleRate = this.ctx.sampleRate;
    var buffer = this.ctx.createBuffer(1, sampleRate * 2, sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    this.noiseSource = this.ctx.createBufferSource();
    this.noiseSource.buffer = buffer;
    this.noiseSource.loop = true;

    this.filter = this.ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.frequency.value = 900;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0;
    this.noiseSource.connect(this.filter);
    this.filter.connect(this.windGain);

    this.drone = this.ctx.createOscillator();
    this.drone.type = "sine";
    this.drone.frequency.value = 65;
    this.droneGain = this.ctx.createGain();
    this.droneGain.gain.value = 0;
    this.drone.connect(this.droneGain);

    this.master = this.ctx.createGain();
    this.master.gain.value = 0;
    this.windGain.connect(this.master);
    this.droneGain.connect(this.master);
    this.master.connect(this.ctx.destination);

    this.noiseSource.start();
    this.drone.start();
    this.ready = true;
  };

  LDN.SoundSystem.prototype.toggleMute = function () {
    this._ensureContext();
    if (!this.ctx) return this.muted;
    this.muted = !this.muted;
    if (!this.muted && this.ctx.state === "suspended") this.ctx.resume();
    return this.muted;
  };

  // Wind brightens/loudens in winter, calms in summer, stays soft in spring and picks
  // up a little dry rustle-like brightness in autumn; the drone deepens the night mood.
  LDN.SoundSystem.prototype.update = function (dt, weights, nightFactor) {
    if (!this.ready) return;
    var fSpring = weights[0], fSummer = weights[1], fAutumn = weights[2], fWinter = weights[3];

    var targetFilter = 500 + fWinter * 2600 + fAutumn * 900 + fSpring * 300 + fSummer * 150;
    var targetWindGain = this.muted ? 0 : 0.05 + fWinter * 0.16 + fAutumn * 0.08 + fSpring * 0.05 + fSummer * 0.02;
    var targetDroneGain = this.muted ? 0 : 0.02 + nightFactor * 0.05;
    var targetMaster = this.muted ? 0 : 0.5;

    var k = 1 - Math.exp(-dt * 1.2);
    this.filter.frequency.value += (targetFilter - this.filter.frequency.value) * k;
    this.windGain.gain.value += (targetWindGain - this.windGain.gain.value) * k;
    this.droneGain.gain.value += (targetDroneGain - this.droneGain.gain.value) * k;
    this.master.gain.value += (targetMaster - this.master.gain.value) * k;
    this.drone.frequency.value = 60 + nightFactor * 8;
  };
})(window.LDN);
