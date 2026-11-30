/*
 * ecology.js — turns season + weather into behaviour parameters for the animals.
 *
 * Animals never look at the season or the weather directly. They read this
 * single `eco` object, which is recomputed every frame from the smoothed
 * environment, so every transition (season or weather) is gradual.
 *
 *   speed    ground-speed multiplier          wet season: faster; snow/rain: slower
 *   rest     chance per second of resting     dry & wet extremes, rain, snow: rest more
 *   cluster  herd cohesion, 0 = spread out    dry season and snow: tight groups
 *   drink    willingness to visit water       dry season: waterhole is a hot spot
 *   action   trunk raise / shake per second   wet season and snow (shaking off snow)
 *   climb    leopard tree-climb multiplier    less climbing in rain or snow
 *   alert    0..1 startle level               storms and tornadoes
 *   cold     0..1 snow discomfort (mood)
 */
(function (global) {
  'use strict';

  const NS = global.Savanna;
  const { Num } = NS;

  function createEco() {
    return { speed: 1, rest: 0.1, cluster: 0.5, drink: 0.5, action: 0.1, climb: 1, alert: 0, cold: 0 };
  }

  /**
   * Writes the behaviour parameters into `out` (no allocation).
   * @param {object} out
   * @param {number} wet   eased season value, 0 = dry .. 1 = wet
   * @param {object} env   WeatherManager.env (smoothed channels 0..1)
   */
  function computeEco(out, wet, env) {
    const rain = env.rain;
    const snow = env.snow;
    const storm = env.storm;
    const tornado = env.tornado;

    // Wet season animals are more active; weather slows them down, storms startle them.
    out.speed = (0.84 + 0.28 * wet) * (1 + 0.16 * storm) * (1 - 0.2 * snow) * (1 - 0.12 * rain);

    // Resting is more common in the dry heat and when it rains or snows.
    out.rest = Num.clamp((0.16 - 0.08 * wet) + 0.1 * rain + 0.14 * snow, 0.04, 0.4);

    // Dry season: herds gather around the few waterholes. Snow: animals huddle.
    out.cluster = Num.clamp(0.85 - 0.5 * wet + 0.25 * snow + 0.1 * storm, 0.15, 1);

    // Dry season: elephants come to water far more often.
    out.drink = Num.clamp((0.9 - 0.5 * wet) * (1 - 0.5 * rain), 0.1, 1);

    // Trunk raises, head shakes and snow-shaking are more frequent when active.
    out.action = (0.08 + 0.14 * wet) * (1 + 0.8 * snow) * (1 - 0.4 * rain);

    // Leopards avoid slippery trunks in the rain and cold trunks in the snow.
    out.climb = Num.clamp((1 - 0.6 * rain - 0.4 * snow) * (0.8 + 0.4 * wet), 0.15, 1.2);

    out.alert = Num.clamp(storm + 0.8 * tornado, 0, 1);
    out.cold = Num.clamp(snow, 0, 1);
    return out;
  }

  NS.createEco = createEco;
  NS.computeEco = computeEco;
})(window);
