/**
 * hud.js — 介面
 * ---------------------------------------------------------------------------
 * 只負責 DOM：把使用者操作轉成對 cycle / rig / audio 的呼叫，並把狀態寫回畫面。
 * 每幀更新的只有時間軸把手；其餘文字每 0.4 秒或階段切換時才動，避免多餘的 layout。
 */
(function (TI) {
  'use strict';

  const { clamp } = TI.math;
  const $ = (selector) => document.querySelector(selector);

  class HUD {
    /**
     * @param {object} deps
     * @param {DayNightCycle} deps.cycle
     * @param {OrbitRig} deps.rig
     * @param {Soundscape} deps.audio
     * @param {() => void} deps.onGust
     */
    constructor({ cycle, rig, audio, onGust }) {
      this.cycle = cycle;
      this.rig = rig;
      this.audio = audio;
      this.onGust = onGust;

      this.el = {
        seal: $('#seal'), sealChar: $('.seal__char'), panel: $('#panel'), hint: $('.hint'),
        play: $('#btn-play'), speed: $('#btn-speed'), gust: $('#btn-gust'), sound: $('#btn-sound'), view: $('#btn-view'),
        scrub: $('#scrub'), track: $('.timeline__track'), marks: $('.timeline__marks'),
      };
      this.stats = {};
      for (const node of document.querySelectorAll('[data-stat]')) this.stats[node.dataset.stat] = node;

      this._scrubbing = false;
      this._lastValue = -1;
      this._statTimer = 0;
      this._frames = 0;

      this._buildTimeline();
      this._bindControls();
      this._bindKeyboard();
      cycle.onPhaseChange.push((phase) => this._showPhase(phase));
      this._showPhase(cycle.phase, true);

      this._hintTime = 4.5; // 提示在畫面開始播放後停留幾秒；第一次拖曳會提早收起
      rig.onFirstDrag = () => this._hideHint();
      if (!TI.Soundscape.supported) this.el.sound.hidden = true;
    }

    /* ---------------------------------------------------------------- 時間軸 */

    /** 時間軸底色直接取樣日夜色盤，看到的漸層就是天空實際會經過的顏色 */
    _buildTimeline() {
      const stops = [];
      const N = 32;
      for (let i = 0; i <= N; i++) stops.push(`${this.cycle.sampleSkyHex(i / N)} ${((i / N) * 100).toFixed(1)}%`);
      this.el.track.style.setProperty('--sky', `linear-gradient(90deg, ${stops.join(', ')})`);
      this.markNodes = TI.PHASES.map((phase) => {
        const span = document.createElement('span');
        span.textContent = phase.seal;
        span.style.left = `${((phase.start + phase.end) / 2) * 100}%`;
        this.el.marks.append(span);
        return span;
      });
    }

    _showPhase(phase, silent = false) {
      document.body.dataset.phase = phase.id;
      document.body.dataset.tone = phase.id === 'night' ? 'night' : 'day';
      this.el.sealChar.textContent = phase.seal;
      this.el.seal.setAttribute('aria-label', `目前時刻：${phase.label}。按下可查看效能資訊`);
      this.markNodes.forEach((node, i) => node.classList.toggle('is-current', TI.PHASES[i] === phase));
      this.el.scrub.style.setProperty('--body', phase.id === 'night' ? '#ffe9a8' : phase.id === 'day' ? '#ffb02e' : '#ff6a3c');
      if (!silent) {
        this.el.seal.classList.remove('is-stamping');
        void this.el.seal.offsetWidth; // 重新觸發動畫
        this.el.seal.classList.add('is-stamping');
      }
    }

    /* ---------------------------------------------------------------- 操作 */

    togglePause(force) {
      const paused = force === undefined ? !this.cycle.paused : force;
      this.cycle.paused = paused;
      this.el.play.classList.toggle('is-paused', paused);
      this.el.play.setAttribute('aria-label', paused ? '繼續日夜循環' : '暫停日夜循環');
    }

    cycleSpeed() {
      const { SPEEDS } = TI.CONFIG;
      const next = SPEEDS[(SPEEDS.indexOf(this.cycle.speed) + 1) % SPEEDS.length];
      this.cycle.speed = next;
      this.el.speed.textContent = `×${next}`;
      this.el.speed.classList.toggle('is-active', next !== 1);
      this.el.speed.setAttribute('aria-label', `日夜速度 ${next} 倍`);
      if (this.cycle.paused) this.togglePause(false);
    }

    togglePanel() {
      const open = this.el.panel.hidden;
      this.el.panel.hidden = !open;
      this.el.seal.setAttribute('aria-expanded', String(open));
    }

    async toggleSound() {
      const on = await this.audio.toggle();
      this.el.sound.setAttribute('aria-pressed', String(on));
      this.el.sound.setAttribute('aria-label', on ? '關閉環境音' : '開啟環境音');
    }

    _bindControls() {
      const { el, cycle } = this;
      el.play.addEventListener('click', () => this.togglePause());
      el.speed.addEventListener('click', () => this.cycleSpeed());
      el.gust.addEventListener('click', () => this.onGust());
      el.sound.addEventListener('click', () => this.toggleSound());
      el.view.addEventListener('click', () => this.rig.reset());
      el.seal.addEventListener('click', () => this.togglePanel());

      // 拖動時間軸：直接跳轉 progress；按住期間暫停推進，放開後恢復原狀
      const release = () => {
        this._scrubbing = false;
        cycle.held = false;
      };
      el.scrub.addEventListener('input', () => {
        this._scrubbing = true;
        cycle.held = true;
        cycle.seek(el.scrub.value / 1000);
      });
      for (const type of ['change', 'pointerup', 'pointercancel', 'blur']) el.scrub.addEventListener(type, release);

      // 滑鼠 / 觸控操作完就交還焦點：接著按 Space 是「暫停」、方向鍵是「旋轉」，而不是再動一次剛才的控制項。
      // 以鍵盤觸發的 click（detail = 0）保留焦點，Tab 瀏覽不受影響
      for (const button of document.querySelectorAll('button')) {
        button.addEventListener('click', (e) => e.detail > 0 && button.blur());
      }
      el.scrub.addEventListener('pointerup', () => el.scrub.blur());
    }

    _bindKeyboard() {
      const actions = {
        ArrowLeft: () => this.rig.nudge(-0.16),
        ArrowRight: () => this.rig.nudge(0.16),
        ArrowUp: () => this.rig.nudge(0, 0.07),
        ArrowDown: () => this.rig.nudge(0, -0.07),
        '+': () => this.rig.zoomBy(0.9),
        '=': () => this.rig.zoomBy(0.9),
        '-': () => this.rig.zoomBy(1.1),
        ' ': () => this.togglePause(),
        f: () => this.cycleSpeed(),
        g: () => this.onGust(),
        m: () => this.toggleSound(),
        r: () => this.rig.reset(),
        d: () => this.togglePanel(),
        h: () => document.body.classList.toggle('ui-hidden'),
      };
      // 1–4：跳到各階段的代表時刻
      const moments = [0.12, 0.4, 0.66, 0.93];
      moments.forEach((t, i) => (actions[String(i + 1)] = () => this.cycle.seek(t)));

      window.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        const action = actions[key];
        if (!action) return;
        // 保留控制項原生的鍵盤行為：按鈕的 Space、滑桿的方向鍵
        if (key === ' ' && e.target instanceof HTMLButtonElement) return;
        if (key.startsWith('Arrow') && e.target instanceof HTMLInputElement) return;
        if (e.repeat && !key.startsWith('Arrow') && key !== '-' && key !== '+' && key !== '=') return;
        e.preventDefault();
        action();
      });
    }

    _hideHint() {
      this._hintTime = 0;
      this.el.hint.classList.add('is-hidden');
    }

    /* ---------------------------------------------------------------- 每幀 */

    update(rawDelta, info) {
      if (this._hintTime > 0 && (this._hintTime -= rawDelta) <= 0) this._hideHint();
      if (!this._scrubbing) {
        const value = Math.round(this.cycle.progress * 1000) % 1000;
        if (value !== this._lastValue) {
          this._lastValue = value;
          this.el.scrub.value = value;
        }
      }
      this._frames++;
      this._statTimer += rawDelta;
      if (this._statTimer < 0.4) return;
      const fps = this._frames / this._statTimer;
      this._frames = 0;
      this._statTimer = 0;
      if (this.el.panel.hidden) return;
      const { stats } = this;
      stats.fps.textContent = String(Math.round(clamp(fps, 0, 999)));
      stats.leaves.textContent = `${info.leaves.active} / ${info.leaves.capacity}`;
      stats.calls.textContent = String(info.render.calls);
      stats.triangles.textContent = `${(info.render.triangles / 1000).toFixed(1)}k`;
      stats.lamp.textContent = info.lamp > 0.01 ? `${Math.round(info.lamp * 100)}%` : '熄';
      stats.quality.textContent = info.quality;
    }
  }

  TI.HUD = HUD;
})(window.TI);
