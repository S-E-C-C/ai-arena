/* ui.js — 控制列、選單、除錯面板、鍵盤與指標輸入。只呼叫 manager 的公開方法並監聽事件 */
'use strict';

const FIELD_NOTES = {
  sunny: '象群會在水塘邊停下喝水，獅群不時趴下休息。',
  rain: '大象腳步變快、更常抬鼻；獅群靠攏前進。',
  heavy: '獅群放慢腳步擠在一起，豹傾向上樹避雨。',
  snow: '所有動物放慢速度，緊緊靠攏取暖。',
  thunder: '動物受驚加速。閃電只落在沒有動物的空隙。',
  tornado: '獸群全力奔逃，龍捲風追向最近的一隻。',
};
const SEASON_NOTES = { dry: '乾季步調較慢、隊形緊密。', wet: '濕季更活躍、隊形鬆散。' };

class UI {
  constructor(world) {
    this.world = world;
    const $ = (id) => document.getElementById(id);
    this.el = { bar: $('bar'), season: $('season'), seasonName: $('seasonName'), seasonNext: $('seasonNext'), ring: $('ring'), title: $('noteTitle'), text: $('noteText'), debug: $('debug'), menu: $('menu'), menuBtn: $('menuBtn') };
    this.buttons = [...document.querySelectorAll('[data-weather]')];
    this.toggles = Object.fromEntries([...document.querySelectorAll('[data-toggle]')].map((b) => [b.dataset.toggle, b]));
    this._debugT = 0; this._lastSec = -1;

    this._bindControls();
    this._bindKeyboard();
    this._bindPointer();
    world.bus.on('weather', () => this.sync());
    world.bus.on('season', () => this.sync());
    world.onFrame = (dt) => this.frame(dt);

    const fit = () => this.fit();
    new ResizeObserver(fit).observe(document.documentElement);
    fit(); this.sync();
  }

  /** 控制列實際高度回報給 View，讓動物的活動範圍永遠在控制列上方。 */
  fit() {
    const w = window.innerWidth, h = window.innerHeight;
    if (!w || !h || (w === this._w && h === this._h)) return;
    this._w = w; this._h = h;
    this.world.resize(w, h, h - this.el.bar.getBoundingClientRect().top);
  }

  _bindControls() {
    this.buttons.forEach((b, i) => {
      b.addEventListener('click', () => this.world.weather.set(b.dataset.weather));
      b.addEventListener('keydown', (e) => { // radiogroup 慣例：方向鍵移動並選取
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const next = this.buttons[(i + step + this.buttons.length) % this.buttons.length];
        next.focus(); next.click();
      });
    });
    this.el.season.addEventListener('click', () => this.world.season.toggle());
    this.el.menuBtn.addEventListener('click', () => this.openMenu(this.el.menu.hidden));
    for (const key in this.toggles) this.toggles[key].addEventListener('click', () => this.flip(key));
    document.addEventListener('pointerdown', (e) => {
      if (!this.el.menu.hidden && !this.el.menu.contains(e.target) && !this.el.menuBtn.contains(e.target)) this.openMenu(false);
    });
  }

  _bindKeyboard() {
    const keys = { s: () => this.world.season.toggle(), m: () => this.flip('mood'), d: () => this.flip('debug'), a: () => this.flip('auto'), p: () => this.flip('pause') };
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (e.key === 'Escape' && !this.el.menu.hidden) { this.openMenu(false); this.el.menuBtn.focus(); return; }
      const n = Number(e.key);
      if (n >= 1 && n <= 6) this.world.weather.set(WEATHER_IDS[n - 1]);
      else if (keys[e.key.toLowerCase()]) keys[e.key.toLowerCase()]();
    });
  }

  _bindPointer() {
    const c = this.world.canvas;
    c.addEventListener('pointerdown', (e) => this.world.pickAnimal(e.clientX, e.clientY));
    window.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') this.world.pointer = (e.clientX / window.innerWidth) * 2 - 1; });
    document.documentElement.addEventListener('pointerleave', () => { this.world.pointer = 0; });
  }

  openMenu(open) { this.el.menu.hidden = !open; this.el.menuBtn.setAttribute('aria-expanded', String(open)); }

  flip(key) {
    const w = this.world;
    if (key === 'mood') w.showMood = !w.showMood;
    if (key === 'debug') { w.debug = !w.debug; this._debugT = 0; }
    if (key === 'auto') { w.weather.auto = !w.weather.auto; w.weather.autoTimer = 10; }
    if (key === 'pause') w.paused = !w.paused;
    this.sync();
  }

  sync() {
    const { weather, season } = this.world, w = this.world, id = weather.current;
    for (const b of this.buttons) {
      const on = b.dataset.weather === id, rare = season.isRare(b.dataset.weather), def = WEATHERS[b.dataset.weather];
      b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1;
      b.classList.toggle('rare', rare);
      const label = `${def.en} ${def.name}${rare ? `（${season.def.name}少見，強度減弱）` : ''}`;
      b.title = label; b.setAttribute('aria-label', label);
    }
    const next = season.current === 'dry' ? '濕季' : '乾季';
    this.el.season.dataset.season = season.current;
    this.el.season.title = `${season.def.en}：點擊切換到${next}`;
    this.el.season.setAttribute('aria-label', `目前${season.def.name} ${season.def.en}，切換到${next}`);
    this.el.seasonName.textContent = season.def.name;
    this.el.title.textContent = `${season.def.name} · ${WEATHERS[id].name}`;
    this.el.text.textContent = FIELD_NOTES[id] + (season.isRare(id) ? `這種天氣在${season.def.name}少見，強度減弱。` : SEASON_NOTES[season.current]);
    const state = { mood: w.showMood, debug: w.debug, auto: weather.auto, pause: w.paused };
    for (const key in this.toggles) this.toggles[key].setAttribute('aria-checked', String(state[key]));
    this.el.debug.hidden = !w.debug;
    this._lastSec = -1;
  }

  frame(dt) {
    const { season } = this.world, sec = Math.ceil(season.remaining);
    if (sec !== this._lastSec) { // 每秒最多更新一次 DOM
      this._lastSec = sec;
      this.el.seasonNext.textContent = `${sec} 秒後轉${season.current === 'dry' ? '濕季' : '乾季'}`;
      this.el.ring.style.strokeDashoffset = String(100 * (1 - season.remaining / SEASON_LENGTH));
    }
    if (!this.world.debug || (this._debugT -= dt) > 0) return;
    this._debugT = 0.25;
    const { particles: p, weather, quality, animals, view } = this.world, L = weather.lightning.stats, t = weather.tornado;
    const lines = [
      `FPS ${Math.round(this.world.fps)}　畫質 ${Math.round(quality * 100)}%`,
      `粒子 ${p.count} / ${p.pool.capacity}`,
      `落雷 ${L.strikes}　擊中 ${L.hits}`,
    ];
    if (!view.compact) {
      lines[1] += `　累計重用 ${Math.max(0, p.pool.acquired - p.pool.capacity).toLocaleString()}`;
      lines[2] += `　最近距離 ${L.clearance === Infinity ? '—' : Math.round(L.clearance)}`;
      lines.push(`雲間放電 ${L.sheet}　主動熄滅 ${L.aborted}`, `動物 ${animals.length}　風力 ${weather.wind.toFixed(2)}`);
      if (t.target) lines.push(`龍捲風 ${Math.abs(t.vx).toFixed(0)} → ${t.target.label} ${t.target.speed.toFixed(0)}（單位/秒）`);
    }
    this.el.debug.textContent = lines.join('\n');
  }
}
