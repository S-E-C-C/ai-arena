'use strict';
/* ------------------------------------------------------------------
 * ui.js — 控制列。四季是一條地鐵路線，四個站點即四季；列車標記顯示季節進度。
 * 只在數值改變時才寫 DOM，避免每幀觸發 layout。
 * ---------------------------------------------------------------- */

class Hud {
  constructor(actions) {
    this.actions = actions;
    const $ = (id) => document.getElementById(id);
    this.el = { dock: $('dock'), line: $('line'), train: $('train'), readout: $('readout'), clock: $('clock'), day: $('btn-day'), pause: $('btn-pause'),
      sound: $('btn-sound'), stats: $('btn-stats'), more: $('btn-more'), drawer: $('drawer'), slider: $('time'), panel: $('stats') };
    this.stations = [...document.querySelectorAll('.station')];
    this.cache = {};
    this.frames = 0; this.acc = 0; this.showStats = false;

    this.stations.forEach((b, i) => b.addEventListener('click', () => actions.season(i)));
    this.el.day.addEventListener('click', actions.toggleDay);
    this.el.pause.addEventListener('click', actions.pause);
    this.el.sound.addEventListener('click', actions.sound);
    this.el.stats.addEventListener('click', () => this.toggleStats());
    this.el.slider.addEventListener('input', () => actions.time(this.el.slider.value / 1000));
    this.el.more.addEventListener('click', () => this.toggleDrawer());
    document.getElementById('scene').addEventListener('pointerdown', () => this.toggleDrawer(false));
    window.addEventListener('keydown', (e) => this.onKey(e));
  }

  onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const A = this.actions, slider = e.target === this.el.slider;
    const map = {
      1: () => A.season(0), 2: () => A.season(1), 3: () => A.season(2), 4: () => A.season(3),
      n: A.toggleDay, p: A.pause, m: A.sound, f: () => this.toggleStats(), b: A.bridge, Escape: () => this.toggleDrawer(false),
    };
    if (!slider) Object.assign(map, { ArrowLeft: () => A.nudge(-0.25, 0), ArrowRight: () => A.nudge(0.25, 0), ArrowUp: () => A.nudge(0, 0.1), ArrowDown: () => A.nudge(0, -0.1) });
    const fn = map[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (fn) { fn(); if (e.key.startsWith('Arrow')) e.preventDefault(); }
  }

  toggleDrawer(open = !this.el.dock.classList.contains('open')) {
    this.el.dock.classList.toggle('open', open);
    this.el.more.setAttribute('aria-expanded', String(open));
  }
  toggleStats(v = !this.showStats) {
    this.showStats = v;
    this.el.panel.hidden = !v;
    this.el.stats.setAttribute('aria-pressed', String(v));
  }
  setPaused(p) { this.press(this.el.pause, p, p ? '繼續時間流動' : '暫停時間（場景動畫不停）'); }
  setSound(s) { this.press(this.el.sound, s, s ? '關閉聲音' : '開啟聲音'); }
  press(b, on, label) { b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', label); b.title = label; }

  /** 值有變才執行 fn */
  once(key, value, fn) { if (this.cache[key] !== value) { this.cache[key] = value; fn(value); } }

  update(dt, { cycle, dayNight, info, particles, dpr }) {
    const E = this.el;
    this.once('season', cycle.index, (i) => {
      this.stations.forEach((b, k) => { b.setAttribute('aria-pressed', String(k === i)); });
      E.dock.style.setProperty('--season', SEASONS[i].color);
    });
    // 列車位置：站距相等，換季時抵達下一站；冬 → 春為環線，回到起點
    const pos = cycle.index + (cycle.index === 3 ? 0 : cycle.progress);
    this.once('train', Math.round(pos * 100) / 100, (v) => E.train.style.setProperty('--pos', v / 3));
    const h = Math.floor(dayNight.t * 24), m = Math.floor(((dayNight.t * 24) % 1) * 6) * 10;
    this.once('clock', `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, (v) => { E.clock.textContent = v; });
    this.once('phase', SEASONS[cycle.index].full + ' · ' + dayNight.phase.name, (v) => { E.readout.textContent = v; });
    this.once('night', dayNight.daylight < 0.5, (v) => {
      E.day.classList.toggle('night', v);
      E.day.setAttribute('aria-label', v ? '跳到白天' : '跳到夜晚'); E.day.title = v ? '跳到白天 (N)' : '跳到夜晚 (N)';
    });
    if (document.activeElement !== E.slider || !E.slider.matches(':active')) this.once('slider', Math.round(dayNight.t * 200), () => { E.slider.value = dayNight.t * 1000; });

    this.frames++; this.acc += dt;
    if (this.acc >= 0.5) {
      if (this.showStats) {
        E.panel.textContent = `${Math.round(this.frames / this.acc)} FPS\n${particles} 粒子\n${info.calls} draw calls\n${(info.triangles / 1000).toFixed(0)}k 三角形\n×${dpr.toFixed(2)} 解析度`;
      }
      this.frames = 0; this.acc = 0;
    }
  }
}
