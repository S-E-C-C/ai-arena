/**
 * ui.js — 介面層：只負責「讀狀態 → 更新 DOM」與「按鈕 / 按鍵 → 呼叫 app 的方法」，
 * 不直接碰任何 Three.js 物件。DOM 更新節流到每秒 10 次，且只有值改變時才寫入，不影響繪製效能。
 */
(function (LI) {
  'use strict';
  const { mod } = LI.math;

  const CAPTIONS = [
    ['晨霧輕籠，櫻花初醒', '細雨濕潤，草木抽芽', '霧氣染上粉橘色', '薄霧裡暈開的燈火'],
    ['暖陽破曉', '烈日晴空，色彩飽滿', '金色晚霞', '螢火蟲飛舞的夏夜'],
    ['晨光裡的楓紅', '楓葉隨風飄落', '夕陽與落葉同色', '微涼秋夜，落葉未歇'],
    ['雪地映著粉色天光', '大雪紛飛', '雪暮低垂', '雪夜與聖誕燈火'],
  ];

  class Interface {
    /** @param {object} app 需提供 selectSeason / jumpToPhase / togglePause / toggleLock / toggleSound / resetView / nudge */
    constructor(app) {
      this.app = app;
      const $ = (id) => document.getElementById(id);
      this.el = {
        body: document.body, stage: $('stage'), status: $('status'), glyph: $('glyph'), name: $('seasonName'), clock: $('clock'), caption: $('caption'),
        dock: $('dock'), knob: $('knob'), phaseIcon: $('phaseIcon'), more: $('btnMore'), debug: $('debug'), tag: $('tag'),
        pause: $('btnPause'), lock: $('btnLock'), sound: $('btnSound'), view: $('btnView'), stats: $('btnDebug'), cycle: $('phaseCycle'),
        fps: $('dbgFps'), particles: $('dbgParticles'), calls: $('dbgCalls'), tris: $('dbgTris'), memory: $('dbgMemory'), quality: $('dbgQuality'),
      };
      this.seasonButtons = [...document.querySelectorAll('[data-season][type=button]')];
      this.phaseButtons = [...document.querySelectorAll('.daybar button')];
      this.daybar = document.querySelector('.daybar');
      this.cache = {};
      this.clockIn = 0;
      this.debugIn = 0;
      this.tagLife = 0;
      this.bind();
    }

    bind() {
      const { app, el } = this;
      this.seasonButtons.forEach((b) => b.addEventListener('click', () => app.selectSeason(+b.dataset.season)));
      this.phaseButtons.forEach((b) => b.addEventListener('click', () => app.jumpToPhase(+b.dataset.phase)));
      el.cycle.addEventListener('click', () => app.jumpToPhase((app.phaseTarget + 1) % 4));
      el.pause.addEventListener('click', () => app.togglePause());
      el.lock.addEventListener('click', () => app.toggleLock());
      el.sound.addEventListener('click', () => app.toggleSound());
      el.view.addEventListener('click', () => app.resetView());
      el.stats.addEventListener('click', () => this.toggleDebug());
      el.more.addEventListener('click', () => this.openTools(!el.dock.classList.contains('is-open')));
      el.stage.addEventListener('pointerdown', () => this.openTools(false));
      window.addEventListener('keydown', (e) => this.key(e));
    }

    /** 鍵盤快捷鍵 */
    key(e) {
      if (e.ctrlKey || e.metaKey || e.altKey || !e.key) return;
      const { app } = this, k = e.key.toLowerCase();
      const actions = {
        1: () => app.selectSeason(0), 2: () => app.selectSeason(1), 3: () => app.selectSeason(2), 4: () => app.selectSeason(3),
        q: () => app.jumpToPhase(0), w: () => app.jumpToPhase(1), e: () => app.jumpToPhase(2), r: () => app.jumpToPhase(3),
        l: () => app.toggleLock(), m: () => app.toggleSound(), c: () => app.resetView(), d: () => this.toggleDebug(),
        h: () => { this.el.dock.hidden = this.el.status.hidden = !this.el.dock.hidden; },
        escape: () => this.openTools(false),
        arrowleft: () => app.nudge(-0.16, 0), arrowright: () => app.nudge(0.16, 0),
        arrowup: () => app.nudge(0, 0.09), arrowdown: () => app.nudge(0, -0.09),
        '+': () => app.nudge(0, 0, -0.12), '=': () => app.nudge(0, 0, -0.12), '-': () => app.nudge(0, 0, 0.12),
      };
      if (k === ' ') {
        if (e.target && e.target.tagName === 'BUTTON') return; // 讓空白鍵維持按鈕本身的行為
        e.preventDefault();
        app.togglePause();
      } else if (actions[k]) {
        if (k.startsWith('arrow')) e.preventDefault();
        actions[k]();
      }
    }

    openTools(open) {
      this.el.dock.classList.toggle('is-open', open);
      this.el.more.setAttribute('aria-expanded', String(open));
    }
    toggleDebug() {
      this.el.debug.hidden = !this.el.debug.hidden;
      this.el.stats.setAttribute('aria-pressed', String(!this.el.debug.hidden));
      this.debugIn = 0;
    }

    /** 值有變才寫 DOM */
    set(key, value, write) {
      if (this.cache[key] === value) return;
      this.cache[key] = value;
      write(value);
    }
    toggle(button, key, on, icons, labels) {
      this.set(key, on, () => {
        button.setAttribute('aria-pressed', String(on));
        if (icons) button.querySelector('use').setAttribute('href', icons[on ? 1 : 0]);
        if (labels) button.setAttribute('aria-label', labels[on ? 1 : 0]);
      });
    }

    /**
     * @param {object} s { season, progress, phase, time, clock, paused, locked, sound }
     */
    update(dt, s, stats) {
      const { el } = this;
      // 日夜旋鈕：時間軸由黎明開始，因此平移 0.93；只改 transform，不觸發版面重排
      this.set('knob', Math.round(mod(s.time - 0.93, 1) * this.barWidth), (x) => { el.knob.style.transform = `translateX(${x}px)`; });

      if ((this.clockIn -= dt) <= 0) {
        this.clockIn = 0.1;
        const season = LI.SEASONS[s.season], phase = LI.PHASES[s.phase];
        this.set('season', s.season, (i) => {
          el.body.dataset.season = season.key;
          el.glyph.textContent = season.zh;
          el.name.textContent = season.en;
          this.seasonButtons.forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
          el.status.classList.remove('is-turning');
          void el.status.offsetWidth; // 重新觸發動畫
          el.status.classList.add('is-turning');
        });
        this.set('phase', s.phase, (i) => {
          el.body.dataset.phase = phase.key;
          el.phaseIcon.setAttribute('href', `#i-${phase.key}`);
          this.phaseButtons.forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
        });
        this.set('caption', CAPTIONS[s.season][s.phase], (t) => { el.caption.textContent = t; });
        this.set('clock', s.clock, (t) => { el.clock.textContent = t; });
        this.set('progress', Math.round(s.progress * 200) / 200, (p) => el.dock.style.setProperty('--progress', p));
        this.toggle(el.pause, 'paused', s.paused, ['#i-pause', '#i-play'], ['暫停時間', '繼續時間']);
        this.toggle(el.lock, 'locked', s.locked, ['#i-unlock', '#i-lock'], ['鎖定目前季節', '恢復四季輪替']);
        this.toggle(el.sound, 'sound', s.sound, ['#i-mute', '#i-sound'], ['開啟音效', '關閉音效']);
      }

      if (!el.debug.hidden && (this.debugIn -= dt) <= 0) {
        this.debugIn = 0.25;
        const n = (v) => Math.round(v).toLocaleString('en-US');
        el.fps.textContent = `${stats.fps.toFixed(0)}（${stats.ms.toFixed(1)} ms）`;
        el.particles.textContent = n(stats.particles);
        el.calls.textContent = n(stats.calls);
        el.tris.textContent = n(stats.triangles);
        el.memory.textContent = `${stats.geometries} / ${stats.textures}`;
        el.quality.textContent = stats.quality;
      }

      if (this.tagLife > 0 && (this.tagLife -= dt) <= 0) el.tag.hidden = true;
    }

    /** 顯示地標名牌；位置由 moveTag 每幀跟隨 */
    showTag(zh, en) {
      const { tag } = this.el;
      tag.hidden = true;
      tag.children[0].textContent = zh;
      tag.children[1].textContent = en;
      void tag.offsetWidth;
      tag.hidden = false;
      this.tagSize = [tag.offsetWidth, tag.offsetHeight];
      this.tagLife = 2.8;
    }
    moveTag(x, y, width) {
      const [w, h] = this.tagSize;
      const left = Math.min(Math.max(x - w / 2, 6), width - w - 6), top = Math.max(y - h - 6, 6);
      this.el.tag.style.left = `${left.toFixed(0)}px`;
      this.el.tag.style.top = `${top.toFixed(0)}px`;
    }

    resize() {
      this.barWidth = this.daybar.clientWidth;
      this.cache.knob = null;
    }

    /* ---- 載入畫面 ---- */
    static ready() { document.getElementById('loader').classList.add('is-done'); }
    static fail(message, onRetry) {
      const loader = document.getElementById('loader'), retry = document.getElementById('retry');
      loader.classList.remove('is-done');
      document.getElementById('loaderText').textContent = message;
      retry.hidden = false;
      retry.onclick = onRetry;
    }
  }

  LI.Interface = Interface;
})(window.LondonIsland);
