'use strict';
/* ==========================================================================
 * ui.js — 介面
 *   天氣單選、季節切換與倒數、抽屜、鍵盤快捷鍵、現場筆記、效能資訊
 *
 * 介面只呼叫各系統的公開方法，並監聽事件更新自己；不直接改動場景狀態。
 * ========================================================================== */
(() => {
  const { WEATHERS, WEATHER_ORDER } = SV;
  const $ = (id) => document.getElementById(id);

  const WEATHER_NOTES = {
    dry: {
      sunny: '烈日當空，大象頻頻搧耳散熱',
      rain: '乾季難得的雨水，大象樂得噴水嬉戲',
      heavy: '豪雨傾盆，動物放慢腳步、彼此靠攏',
      snow: '乾季罕見的飄雪，雪勢稀疏、積雪不深',
      thunder: '雷暴來襲，閃電只會落在沒有動物的安全區',
      tornado: '龍捲風成形，正朝最近的動物逼近',
    },
    wet: {
      sunny: '濕季放晴，蝴蝶在新草間飛舞',
      rain: '細雨落下，大象愉快，獅子忙著甩水',
      heavy: '豪雨傾盆，花豹爬上大樹躲雨',
      snow: '大雪覆蓋草原，獸群擠在一起取暖',
      thunder: '雷暴來襲，象群把幼象護在中間',
      tornado: '龍捲風成形，動物紛紛加快腳步',
    },
  };
  const SEASON_NOTES = {
    dry: '乾季開始：水塘退縮，獸群彼此靠攏',
    wet: '濕季來臨：綠意由水塘向外蔓延，動物更加活躍',
  };

  class UI {
    constructor(app) {
      this.app = app;
      this.canvas = $('scene');
      this.note = $('note');
      this.live = $('live');
      this.debug = $('debug');
      this.menu = $('menu');
      this.more = $('more');
      this.tools = this.more.parentElement;
      this.weatherButtons = [...document.querySelectorAll('[data-weather]')];
      this.seasonButtons = [...document.querySelectorAll('[data-season]')];
      this.toolButtons = [...document.querySelectorAll('[data-tool]')];
      this.noteTime = 0;
      this.noteGap = 0;
      this.tick = 0;
      this.showDebug = false;
      this.touched = 0;

      this.bindControls();
      this.bindKeyboard();
      this.bindPointer();
      this.bindEvents();
      this.sync();
    }

    // ------------------------------------------------------------ 綁定
    bindControls() {
      const { app } = this;
      for (const b of this.weatherButtons) b.addEventListener('click', () => app.weather.set(b.dataset.weather));
      for (const b of this.seasonButtons) b.addEventListener('click', () => app.season.set(b.dataset.season));
      for (const b of this.toolButtons) b.addEventListener('click', () => this.useTool(b.dataset.tool));
      this.more.addEventListener('click', () => this.openMenu(!('open' in this.tools.dataset)));
      document.addEventListener('pointerdown', (e) => {
        if (!this.tools.contains(e.target)) this.openMenu(false);
      });
    }

    openMenu(open) {
      if (open) this.tools.dataset.open = '';
      else delete this.tools.dataset.open;
      this.more.setAttribute('aria-expanded', open);
    }

    useTool(name) {
      const { app } = this;
      if (name === 'auto') app.weather.setAuto(!app.weather.auto);
      if (name === 'moods') app.wildlife.showMoods = !app.wildlife.showMoods;
      if (name === 'debug') this.showDebug = !this.showDebug;
      this.sync();
      this.refresh();
    }

    /** 1–6 天氣、S 季節、A 自動天氣、M 心情、D 效能資訊、Esc 關閉抽屜 */
    bindKeyboard() {
      const { app } = this;
      window.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
        const n = Number(e.key);
        if (n >= 1 && n <= 6) return app.weather.set(WEATHER_ORDER[n - 1]);
        switch (e.key.toLowerCase()) {
          case 's': return app.season.toggle();
          case 'a': return this.useTool('auto');
          case 'm': return this.useTool('moods');
          case 'd': return this.useTool('debug');
          case 'escape': return this.openMenu(false);
        }
      });
    }

    /** 指標移動帶動視差；停在動物上（或輕觸）顯示名牌 */
    bindPointer() {
      const { app, canvas } = this;
      const locate = (e) => {
        const r = canvas.getBoundingClientRect();
        const { scale } = app.view;
        const slack = (e.pointerType === 'mouse' ? 5 : 14) / scale;
        return app.wildlife.pick((e.clientX - r.left) / scale, (e.clientY - r.top) / scale, slack);
      };
      canvas.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse') return;
        app.scenery.pointer = (e.clientX / app.view.cssW) * 2 - 1;
        app.wildlife.focus = locate(e);
        canvas.classList.toggle('pointing', !!app.wildlife.focus);
      });
      canvas.addEventListener('pointerleave', (e) => {
        if (e.pointerType !== 'mouse') return;
        app.scenery.pointer = 0;
        app.wildlife.focus = null;
      });
      canvas.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse') return;
        app.wildlife.focus = locate(e);
        this.touched = app.wildlife.focus ? 5 : 0;
      });
    }

    bindEvents() {
      const { bus } = this.app;
      bus.on('weather', ({ name }) => {
        const { zh, en } = WEATHERS[name];
        this.sync();
        this.write(WEATHER_NOTES[this.app.season.current][name], true);
        this.live.textContent = `天氣：${zh} ${en}`;
      });
      bus.on('season', ({ season }) => {
        this.sync();
        this.write(SEASON_NOTES[season], true);
        this.live.textContent = `季節：${season === 'dry' ? '乾季' : '濕季'}`;
      });
      bus.on('auto', () => this.sync());
      bus.on('note', ({ zh }) => this.write(zh, false));
    }

    // ------------------------------------------------------------ 更新
    /** 讓按鈕狀態與實際狀態一致 */
    sync() {
      const { weather, season, wildlife } = this.app;
      for (const b of this.weatherButtons) {
        const key = b.dataset.weather;
        const { zh, en } = WEATHERS[key];
        const rare = weather.isRare(key, season.current);
        const hint = rare ? `${season.label}少見` : '';
        b.setAttribute('aria-pressed', key === weather.name);
        b.setAttribute('aria-label', `${zh} ${en}${hint ? `（${hint}）` : ''}`);
        b.title = `${zh} ${en}（${WEATHER_ORDER.indexOf(key) + 1}）${hint ? `\n${hint}` : ''}`;
        b.classList.toggle('rare', rare);
      }
      for (const b of this.seasonButtons) {
        const on = b.dataset.season === season.current;
        b.setAttribute('aria-pressed', on);
        b.title = `${b.dataset.season === 'dry' ? '乾季 Dry Season' : '濕季 Wet Season'}（S 切換，每 60 秒自動輪轉）`;
        b.setAttribute('aria-label', b.dataset.season === 'dry' ? '乾季 Dry Season' : '濕季 Wet Season');
      }
      const on = { auto: weather.auto, moods: wildlife.showMoods, debug: this.showDebug };
      for (const b of this.toolButtons) b.setAttribute('aria-pressed', on[b.dataset.tool]);
      this.debug.hidden = !this.showDebug;
    }

    /** 現場筆記：動物事件需間隔數秒，天氣與季節變化則立即顯示 */
    write(text, urgent) {
      if (!urgent && this.noteGap > 0) return;
      this.note.textContent = text;
      this.note.classList.add('show');
      this.noteTime = 5;
      this.noteGap = urgent ? 6 : 9;
    }

    update(real) {
      this.noteGap -= real;
      if (this.noteTime > 0 && (this.noteTime -= real) <= 0) this.note.classList.remove('show');
      if (this.touched > 0 && (this.touched -= real) <= 0) this.app.wildlife.focus = null;
      this.tick -= real;
      if (this.tick > 0) return;
      this.tick = 0.25; // 每秒更新 4 次即可，避免頻繁觸發版面計算
      this.refresh();
    }

    refresh() {
      const { season } = this.app;
      for (const b of this.seasonButtons) {
        const on = b.dataset.season === season.current;
        b.lastElementChild.style.transform = `scaleX(${on ? season.progress.toFixed(3) : 0})`;
        b.querySelector('.sec').textContent = on ? `${Math.ceil(season.remaining)}s` : '';
      }
      if (this.showDebug) this.drawDebug();
    }

    drawDebug() {
      const { app } = this;
      const { particles: P, weather: W, wildlife: L, quality: Q } = app;
      const S = W.lightning.stats;
      const row = (k, v, extra = true) => `<tr${extra ? ' class="more-info"' : ''}><th>${k}</th><td>${v}</td></tr>`;
      const inUse = P.layers.filter((l) => l.count).map((l) => row(`· ${l.name}`, `${l.count} / ${l.pool.capacity}`)).join('');
      this.debug.innerHTML = `<table>${[
        row('FPS', Math.round(1000 / Q.ema), false),
        row('粒子', `${P.count} / ${P.capacity}`, false),
        inUse,
        row('累計回收', P.recycled.toLocaleString('en-US')),
        row('每幀運算', `${Q.work.toFixed(1)} ms`),
        row('畫質', `${Math.round(Q.scale * 100)}%`),
        row('可見 獅 / 象 / 豹', `${L.visibleCount('lion')} / ${L.visibleCount('elephant')} / ${L.visibleCount('leopard')}`),
        row('落雷 地面 / 雲間', `${S.ground} / ${S.cloud}`),
        row('落雷最近距離', S.minGap === Infinity ? '–' : `${S.minGap.toFixed(0)} 單位`),
        W.tornado.power > 0 ? row('龍捲風目標', W.tornado.target ? `${W.tornado.target.label.zh} ${W.tornado.target.name}` : '–') : '',
      ].join('')}</table>`;
    }
  }

  SV.UI = UI;
})();
