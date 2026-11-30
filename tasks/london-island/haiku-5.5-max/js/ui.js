/* =============================================================================
 * ui.js — Hud：頁面控制列、狀態標籤、鍵盤快捷鍵、除錯資訊面板
 * -----------------------------------------------------------------------------
 * HUD 放在 canvas 之外的獨立區域（footer），不會遮住 3D 場景。
 * 小尺寸（嵌入預覽）時，文字標籤隱藏，只保留圖示按鈕（CSS 負責）。
 * 文字更新節流為約 4 次/秒，避免每幀改 DOM 造成卡頓。
 * ========================================================================== */
'use strict';

const SEASON_NAMES = [
  { zh: '春', en: 'Spring', icon: '🌸' },
  { zh: '夏', en: 'Summer', icon: '☀️' },
  { zh: '秋', en: 'Autumn', icon: '🍂' },
  { zh: '冬', en: 'Winter', icon: '❄️' },
];

/** 依相位回傳時段名稱（黎明 / 白天 / 黃昏 / 夜晚） */
function phaseLabel(p) {
  if (p >= 0.88 || p < 0.08) return { zh: '黎明', en: 'Dawn', icon: '🌅' };
  if (p < 0.42) return { zh: '白天', en: 'Day', icon: '☀️' };
  if (p < 0.52) return { zh: '黃昏', en: 'Dusk', icon: '🌇' };
  return { zh: '夜晚', en: 'Night', icon: '🌙' };
}

class Hud {
  /**
   * @param {Document} doc
   * @param {Object} handlers  由 main.js 提供的操作回呼
   */
  constructor(doc, handlers) {
    this.doc = doc;
    this.handlers = handlers;
    this.seasonButtons = Array.from(doc.querySelectorAll('[data-season]'));
    this.el = {
      pause: doc.getElementById('btn-pause'),
      daynight: doc.getElementById('btn-daynight'),
      sound: doc.getElementById('btn-sound'),
      info: doc.getElementById('btn-info'),
      chipSeason: doc.getElementById('chip-season'),
      chipTime: doc.getElementById('chip-time'),
      panel: doc.getElementById('info-panel'),
      infoText: doc.getElementById('info-text'),
      hint: doc.getElementById('hint'),
    };
    this._last = {};
    this._infoOn = false;
    this._infoClock = 0;
    this._bind();
    // 操作提示：幾秒後淡出，避免長時間遮住畫面
    setTimeout(() => { if (this.el.hint) this.el.hint.classList.add('faded'); }, 7000);
  }

  _bind() {
    const h = this.handlers;
    this.seasonButtons.forEach((btn) => {
      btn.addEventListener('click', () => h.setSeason(Number(btn.getAttribute('data-season'))));
    });
    this.el.pause.addEventListener('click', () => h.togglePause());
    this.el.daynight.addEventListener('click', () => h.toggleNight());
    this.el.sound.addEventListener('click', () => h.toggleSound());
    this.el.info.addEventListener('click', () => this.toggleInfo());
    this.doc.addEventListener('keydown', (e) => this._onKey(e));
  }

  _onKey(e) {
    // 在輸入框或修飾鍵組合時不攔截
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    const h = this.handlers;
    if (k >= '1' && k <= '4') { h.setSeason(Number(k) - 1); return; }
    switch (k) {
      case ' ':
        // 焦點在按鈕上時，空白鍵會由按鈕本身觸發 click；這裡不重複處理，避免暫停被切換兩次
        if (t && t.tagName === 'BUTTON') break;
        e.preventDefault();
        h.togglePause();
        break;
      case 'n': case 'N': h.toggleNight(); break;
      case 'm': case 'M': h.toggleSound(); break;
      case 'i': case 'I': this.toggleInfo(); break;
      case 'r': case 'R': h.toggleRotate(); break;
      case '0': case 'Home': h.resetView(); break;
      default: break;
    }
  }

  toggleInfo() {
    this._infoOn = !this._infoOn;
    this.el.panel.hidden = !this._infoOn;
    this.el.info.setAttribute('aria-pressed', String(this._infoOn));
  }

  get infoVisible() { return this._infoOn; }

  /** 狀態按鈕與標籤：只有值改變時才寫入 DOM */
  refresh(s) {
    const L = this._last;
    if (L.season !== s.seasonIndex) {
      L.season = s.seasonIndex;
      this.seasonButtons.forEach((btn) => {
        const on = Number(btn.getAttribute('data-season')) === s.seasonIndex;
        btn.setAttribute('aria-pressed', String(on));
        btn.classList.toggle('active', on);
      });
    }
    const ph = phaseLabel(s.phase);
    const timeText = `${ph.zh} · ${ph.en}`;
    if (L.seasonText !== SEASON_NAMES[s.seasonIndex].zh) {
      L.seasonText = SEASON_NAMES[s.seasonIndex].zh;
      this.el.chipSeason.textContent = `${SEASON_NAMES[s.seasonIndex].icon} ${SEASON_NAMES[s.seasonIndex].en}`;
    }
    if (L.timeText !== timeText) {
      L.timeText = timeText;
      this.el.chipTime.textContent = `${ph.icon} ${timeText}`;
    }
    if (L.paused !== s.paused) {
      L.paused = s.paused;
      this.el.pause.textContent = s.paused ? '▶' : '⏸';
      this.el.pause.setAttribute('aria-pressed', String(s.paused));
      this.el.pause.setAttribute('title', s.paused ? '繼續 Resume (Space)' : '暫停 Pause (Space)');
    }
    if (L.night !== s.isNight) {
      L.night = s.isNight;
      this.el.daynight.textContent = s.isNight ? '☀️' : '🌙';
      this.el.daynight.setAttribute('title', s.isNight ? '跳到白天 Day (N)' : '跳到夜晚 Night (N)');
    }
    if (L.sound !== s.soundOn) {
      L.sound = s.soundOn;
      this.el.sound.textContent = s.soundOn ? '🔊' : '🔈';
      this.el.sound.setAttribute('aria-pressed', String(s.soundOn));
    }
  }

  /** 除錯資訊（節流約 4 次/秒） */
  updateInfo(dt, stats) {
    if (!this._infoOn) return;
    this._infoClock -= dt;
    if (this._infoClock > 0) return;
    this._infoClock = 0.25;
    const lines = [
      `FPS ${stats.fps.toFixed(0)} · ${stats.frameMs.toFixed(1)} ms`,
      `Draw calls ${stats.calls} · Tris ${(stats.tris / 1000).toFixed(0)}k`,
      `Particles ${stats.particles} (leaves ${stats.leaves} · snow ${stats.snow} · petals ${stats.petals})`,
      `Season ${SEASON_NAMES[stats.seasonIndex].en} ${(stats.seasonProgress * 100).toFixed(0)}% · Phase ${stats.phase.toFixed(2)}`,
      `Lamps ${(stats.lampLevel * 100).toFixed(0)}% · Az ${stats.azimuthDeg.toFixed(0)}° · PR ${stats.pixelRatio.toFixed(2)}`,
    ];
    this.el.infoText.textContent = lines.join('\n');
  }
}
