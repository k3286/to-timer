// バスケ TOタイマー 純粋ロジック（テスト可能・DOMなし）
(function (root) {
  'use strict';
  var MODES = {
    u12:     { label: 'U12',  periodSec: 360, periods: 4, shotSec: 24, shotResetSec: 14, shotDefaultVisible: false, scoreButtons: [1, 2, 3] },
    general: { label: '一般', periodSec: 600, periods: 4, shotSec: 24, shotResetSec: 14, shotDefaultVisible: true,  scoreButtons: [1, 2, 3] },
    x3:      { label: '3x3',  periodSec: 600, periods: 1, shotSec: 12, shotResetSec: 12, shotDefaultVisible: true,  scoreButtons: [1, 2] }
  };
  function mode(key) { return MODES[key] || MODES.general; }
  // 残りミリ秒 → "M:SS"（1分未満は "SS.d" で残りが分かるように）
  function formatClock(ms) {
    var t = Math.max(0, Math.ceil(ms / 100) / 10);
    if (t >= 60) {
      var m = Math.floor(t / 60), s = Math.floor(t % 60);
      return m + ':' + (s < 10 ? '0' : '') + s;
    }
    return t.toFixed(1);
  }
  function formatShot(ms) {
    var t = Math.max(0, ms / 1000);
    return t >= 10 ? String(Math.ceil(t)) : t.toFixed(1);
  }
  function clampScore(n) { return Math.max(0, Math.min(999, n | 0)); }
  function periodLabel(key, period) {
    if (key === 'x3') return period > 1 ? 'OT' : '3x3';
    return period <= 4 ? 'Q' + period : 'OT' + (period - 4);
  }
  // タイムアウト合図（河野さん指定）: 残り時間基準
  // x分前(x>=2)は「x分前」合図、1分前は半分(1/2)、30秒前は1/4、
  // 15秒前はノータイム(合図なし・表示のみ)、10秒前から毎秒カウントダウン、0はブザー
  function timeoutSignals(totalMs) {
    var ev = [];
    for (var x = Math.floor((totalMs - 1) / 60000); x >= 2; x--) {
      ev.push({ atMs: x * 60000, label: x + '分前', buzzerMs: 700 });
    }
    if (totalMs > 60000) ev.push({ atMs: 60000, label: '1分前（半分 1/2）', buzzerMs: 500 });
    if (totalMs > 30000) ev.push({ atMs: 30000, label: '30秒前（1/4）', buzzerMs: 250 });
    if (totalMs > 15000) ev.push({ atMs: 15000, label: 'ノータイム', buzzerMs: 0 });
    for (var sec = 10; sec >= 1; sec--) {
      if (totalMs > sec * 1000) ev.push({ atMs: sec * 1000, label: String(sec), buzzerMs: 120 });
    }
    ev.push({ atMs: 0, label: 'ブザー', buzzerMs: 1500 });
    return ev;
  }
  var api = { MODES: MODES, mode: mode, formatClock: formatClock, formatShot: formatShot, clampScore: clampScore, periodLabel: periodLabel, timeoutSignals: timeoutSignals };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TOTimerLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
