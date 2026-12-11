// headless DOM/canvas mock for jsc
const listeners = {};
globalThis.window = globalThis;
globalThis.devicePixelRatio = 1;
globalThis.addEventListener = (t, f) => { (listeners[t] = listeners[t] || []).push(f); };
globalThis.__listeners = listeners;

const g2d = new Proxy({ _props: {} }, {
  get(t, k) {
    if (k === 'createLinearGradient' || k === 'createRadialGradient')
      return () => ({ addColorStop() {} });
    if (k in t._props) return t._props[k];
    return () => {};
  },
  set(t, k, v) { t._props[k] = v; return true; }
});

function el(extra) {
  const e = {
    textContent: '', hidden: false, dataset: {},
    classList: { toggle() {}, add() {}, remove() {} },
    _l: {},
    addEventListener(t, f) { this._l[t] = f; },
    clientWidth: 800, clientHeight: 500,
    width: 0, height: 0,
    getContext: () => g2d
  };
  return Object.assign(e, extra || {});
}

const els = {
  scene: el(), hud: el(), hudWeather: el(), hudSeason: el(),
  debug: el(), seasonBtn: el(), debugBtn: el()
};
globalThis.__els = els;
globalThis.__wbtns = ['sunny','rain','heavy','snow','storm','tornado'].map(w => el({ dataset: { w } }));

globalThis.document = {
  getElementById: id => els[id] || el(),
  querySelectorAll: () => globalThis.__wbtns
};

let __t = 0;
globalThis.__setTime = v => { __t = v; };
globalThis.performance = { now: () => __t };
globalThis.__rafCb = null;
globalThis.requestAnimationFrame = cb => { globalThis.__rafCb = cb; };
