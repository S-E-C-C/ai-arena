/* =============================================================
 * boot.js — Three.js 載入器（多 CDN 容錯）
 * -------------------------------------------------------------
 * 使用 classic <script>（UMD build），因此直接用 file:// 開啟
 * index.html 也能運作，不需要 import map 或 static server。
 * 對外提供：
 *   window.ThreeReady : Promise<THREE>
 *   window.THREE_INFO : { version, src }
 * ============================================================= */
(function () {
  'use strict';

  var VERSION = '0.149.0'; // >= v134，含 UMD build/three.min.js
  var SOURCES = [
    'https://cdn.jsdelivr.net/npm/three@' + VERSION + '/build/three.min.js',
    'https://unpkg.com/three@' + VERSION + '/build/three.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/three.js/' + VERSION + '/three.min.js'
  ];

  window.THREE_INFO = { version: VERSION, src: null };

  window.ThreeReady = new Promise(function (resolve, reject) {
    var i = 0;

    function tryNext() {
      if (i >= SOURCES.length) {
        reject(new Error('無法從任何 CDN 載入 Three.js（請確認網路連線）'));
        return;
      }
      var url = SOURCES[i++];
      var s = document.createElement('script');
      s.src = url;
      s.async = false;
      s.crossOrigin = 'anonymous';
      s.onload = function () {
        if (window.THREE && window.THREE.WebGLRenderer) {
          window.THREE_INFO.src = url;
          resolve(window.THREE);
        } else {
          tryNext();
        }
      };
      s.onerror = function () { tryNext(); };
      document.head.appendChild(s);
    }
    tryNext();
  });

  // 載入失敗時在 overlay 顯示訊息（main.js 也會處理，這裡保底）
  window.ThreeReady.catch(function (err) {
    function show() {
      var t = document.getElementById('loaderText');
      var l = document.getElementById('loader');
      if (l) l.classList.add('error');
      if (t) {
        t.innerHTML = '⚠️ ' + err.message +
          '<br><span style="opacity:.7;font-size:11px">嘗試過：' + SOURCES.join('<br>') + '</span>';
      }
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', show);
    } else { show(); }
  });
})();
