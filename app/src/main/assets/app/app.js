'use strict';
/* バスケ TOタイマー v1.0
   効率: 実行中のみ requestAnimationFrame、時刻は performance.now() 基準で
   ドリフトなし。DOM更新は表示文字列が変わったときだけ（毎フレーム生成なし）。 */
var APP_VERSION = '1.0';
var APP_VERSION_CODE = 1;
var L = window.TOTimerLogic;
var $ = function (id) { return document.getElementById(id); };
var els = {
  clock: $('clock'), shot: $('shot'), shotWrap: $('shotWrap'), period: $('period'),
  start: $('btnStart'), possession: $('possession'),
  shotResetLabel: $('shotResetLabel'), shot14: $('btnShot14'),
  toOverlay: $('timeoutOverlay'), toClock: $('toClock'), toTitle: $('toTitle'), toSignal: $('toSignal'),
  settings: $('settings'), optShot: $('optShot'), optSound: $('optSound'), optVibrate: $('optVibrate')
};
var teamEls = ['teamA', 'teamB'].map(function (id) {
  var root = $(id);
  return { root: root, name: root.querySelector('.tname'), score: root.querySelector('.score'),
           fouls: root.querySelector('.fouls'), tos: root.querySelector('.tos'),
           btns: root.querySelector('.score-btns') };
});

var state = {
  mode: 'general', period: 1, running: false,
  clockMs: 600000, shotMs: 24000, lastTick: 0, raf: 0,
  possession: 'left', shotVisible: true,
  teams: [{ name: 'チームA', score: 0, fouls: 0, tos: 0 },
          { name: 'チームB', score: 0, fouls: 0, tos: 0 }],
  timeout: { active: false, ms: 60000, signals: [], nextSignal: 0, team: -1 }
};
var shown = {}; // 表示済み文字列キャッシュ（無駄なDOM更新防止）
function setText(key, el, text) { if (shown[key] !== text) { shown[key] = text; el.textContent = text; } }

/* ---- ブザー（WebAudio生成。素材ファイルなし＝メモリ軽量） ---- */
var audioCtx = null, buzzerNodes = null;
function ensureAudio() {
  if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* 音なしでも動く */ } }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}
function buzzerStart() {
  if (!els.optSound.checked || buzzerNodes) return;
  var ctx = ensureAudio(); if (!ctx) return;
  var osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = 'square'; osc.frequency.value = 220;
  gain.gain.value = 0.18;
  osc.connect(gain); gain.connect(ctx.destination); osc.start();
  buzzerNodes = { osc: osc, gain: gain };
  vibrate(200);
}
function buzzerStop() {
  if (!buzzerNodes) return;
  try { buzzerNodes.osc.stop(); } catch (e) {}
  buzzerNodes = null;
}
function buzzerFor(ms) { buzzerStart(); setTimeout(buzzerStop, ms); }
function vibrate(ms) {
  if (!els.optVibrate.checked) return;
  if (window.AndroidTimer && AndroidTimer.vibrate) AndroidTimer.vibrate(ms);
  else if (navigator.vibrate) navigator.vibrate(ms);
}

/* ---- 表示 ---- */
function render() {
  setText('clock', els.clock, L.formatClock(state.clockMs));
  els.clock.classList.toggle('low', state.clockMs <= 60000);
  setText('shot', els.shot, L.formatShot(state.shotMs));
  els.shot.classList.toggle('low', state.shotMs <= 5000);
  els.shotWrap.style.display = state.shotVisible ? '' : 'none';
  setText('period', els.period, L.periodLabel(state.mode, state.period));
  setText('start', els.start, state.running ? 'ストップ' : 'スタート');
  els.start.classList.toggle('running', state.running);
  els.possession.className = state.possession;
  setText('poss', els.possession, state.possession === 'left' ? '◀ ポゼッション' : 'ポゼッション ▶');
  for (var i = 0; i < 2; i++) {
    var t = state.teams[i], e = teamEls[i];
    setText('name' + i, e.name, t.name);
    setText('score' + i, e.score, String(t.score));
    setText('fouls' + i, e.fouls, String(t.fouls));
    setText('tos' + i, e.tos, String(t.tos));
  }
  if (state.timeout.active) {
    setText('toClock', els.toClock, L.formatClock(state.timeout.ms));
    els.toClock.classList.toggle('low', state.timeout.ms <= 15000);
    els.toClock.classList.toggle('countdown', state.timeout.ms <= 10000);
  }
}
function buildScoreButtons() {
  var buttons = L.mode(state.mode).scoreButtons;
  teamEls.forEach(function (e, idx) {
    e.btns.innerHTML = '';
    buttons.concat([-1]).forEach(function (p) {
      var b = document.createElement('button');
      b.textContent = p > 0 ? '+' + p : '−1';
      b.addEventListener('click', function () {
        state.teams[idx].score = L.clampScore(state.teams[idx].score + p); render();
      });
      e.btns.appendChild(b);
    });
  });
}

/* ---- 時計 ---- */
function tick(now) {
  if (!state.running && !state.timeout.active) { state.raf = 0; return; }
  var dt = Math.min(1000, now - state.lastTick);
  state.lastTick = now;
  if (state.timeout.active) {
    state.timeout.ms -= dt;
    // 合図: x分前／1分前=半分(1/2)／30秒前=1/4／15秒前=ノータイム(無音)／
    // 10秒前から毎秒カウントダウン／0=ブザー（logic.timeoutSignals）
    var sigs = state.timeout.signals;
    while (state.timeout.nextSignal < sigs.length &&
           state.timeout.ms <= sigs[state.timeout.nextSignal].atMs) {
      var sig = sigs[state.timeout.nextSignal++];
      setText('toSignal', els.toSignal, sig.label);
      if (sig.buzzerMs > 0) buzzerFor(sig.buzzerMs);
    }
    if (state.timeout.ms <= 0) {
      state.timeout.ms = 0; endTimeout();
    }
  } else if (state.running) {
    state.clockMs -= dt;
    if (state.shotVisible) {
      state.shotMs -= dt;
      if (state.shotMs <= 0) { state.shotMs = 0; stopClock(); buzzerFor(1200); }
    }
    if (state.clockMs <= 0) { state.clockMs = 0; stopClock(); buzzerFor(2000); }
  }
  render();
  state.raf = requestAnimationFrame(tick);
}
function ensureLoop() {
  if (!state.raf) { state.lastTick = performance.now(); state.raf = requestAnimationFrame(tick); }
}
function startClock() {
  if (state.clockMs <= 0) return;
  ensureAudio(); state.running = true; render(); ensureLoop();
}
function stopClock() { state.running = false; render(); }
function resetShot(sec) { state.shotMs = sec * 1000; render(); }

function setMode(key) {
  state.mode = key;
  var m = L.mode(key);
  state.period = 1; state.clockMs = m.periodSec * 1000; state.shotMs = m.shotSec * 1000;
  state.shotVisible = m.shotDefaultVisible;
  els.optShot.checked = state.shotVisible;
  els.shotResetLabel.textContent = m.shotSec + '秒';
  els.shot14.style.display = key === 'x3' ? 'none' : '';
  document.querySelectorAll('.modes button').forEach(function (b) {
    b.classList.toggle('on', b.dataset.mode === key);
  });
  stopClock(); buildScoreButtons(); render();
}
function resetAll() {
  if (!confirm('スコアと時計をリセットしますか？')) return;
  state.teams.forEach(function (t) { t.score = 0; t.fouls = 0; t.tos = 0; });
  setMode(state.mode);
}

/* ---- タイムアウト ---- */
function startTimeout(teamIdx) {
  stopClock();
  state.timeout = { active: true, ms: 60000, signals: L.timeoutSignals(60000), nextSignal: 0, team: teamIdx };
  setText('toSignal', els.toSignal, '');
  if (teamIdx >= 0) state.teams[teamIdx].tos++;
  els.toTitle.textContent = teamIdx >= 0 ? state.teams[teamIdx].name + ' タイムアウト' : 'タイムアウト';
  els.toOverlay.hidden = false;
  document.querySelectorAll('[data-to]').forEach(function (b) {
    b.classList.toggle('on', b.dataset.to === '60');
  });
  render(); ensureLoop();
}
function endTimeout() {
  state.timeout.active = false;
  els.toOverlay.hidden = true;
  render();
}

/* ---- イベント ---- */
document.querySelectorAll('.modes button').forEach(function (b) {
  b.addEventListener('click', function () { setMode(b.dataset.mode); });
});
els.start.addEventListener('click', function () { state.running ? stopClock() : startClock(); });
$('btnShotReset').addEventListener('click', function () { resetShot(L.mode(state.mode).shotSec); });
els.shot14.addEventListener('click', function () { resetShot(L.mode(state.mode).shotResetSec); });
$('btnPeriod').addEventListener('click', function () {
  stopClock(); state.period++;
  var m = L.mode(state.mode);
  state.clockMs = m.periodSec * 1000; state.shotMs = m.shotSec * 1000;
  state.teams.forEach(function (t) { t.fouls = 0; });
  render();
});
$('btnReset').addEventListener('click', resetAll);
document.querySelectorAll('[data-adj]').forEach(function (b) {
  b.addEventListener('click', function () {
    state.clockMs = Math.max(0, state.clockMs + Number(b.dataset.adj)); render();
  });
});
els.possession.addEventListener('click', function () {
  state.possession = state.possession === 'left' ? 'right' : 'left'; render();
});
var buzzerBtn = $('btnBuzzer');
buzzerBtn.addEventListener('pointerdown', function (e) { e.preventDefault(); ensureAudio(); buzzerStart(); });
['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
  buzzerBtn.addEventListener(ev, buzzerStop);
});
teamEls.forEach(function (e, idx) {
  e.root.querySelectorAll('[data-act]').forEach(function (b) {
    b.addEventListener('click', function () {
      var act = b.dataset.act, t = state.teams[idx];
      if (act === 'name') {
        var name = prompt('チーム名', t.name);
        if (name && name.trim()) t.name = name.trim().slice(0, 12);
      } else if (act === 'foul+') t.fouls = Math.min(99, t.fouls + 1);
      else if (act === 'foul-') t.fouls = Math.max(0, t.fouls - 1);
      else if (act === 'to') { startTimeout(idx); return; }
      render();
    });
  });
});
document.querySelectorAll('[data-to]').forEach(function (b) {
  b.addEventListener('click', function () {
    state.timeout.ms = Number(b.dataset.to) * 1000;
    state.timeout.signals = L.timeoutSignals(state.timeout.ms);
    state.timeout.nextSignal = 0;
    setText('toSignal', els.toSignal, '');
    document.querySelectorAll('[data-to]').forEach(function (x) { x.classList.toggle('on', x === b); });
    render();
  });
});
$('btnToCancel').addEventListener('click', endTimeout);

/* ---- 設定 ---- */
$('btnSettings').addEventListener('click', function () { els.settings.hidden = false; });
$('btnSettingsClose').addEventListener('click', function () { els.settings.hidden = true; });
els.optShot.addEventListener('change', function () { state.shotVisible = els.optShot.checked; render(); });
$('verName').textContent = APP_VERSION;
function openExternal(url) {
  if (window.AndroidLink && AndroidLink.open) AndroidLink.open(url);
  else window.open(url, '_blank');
}
$('linkFeedback').addEventListener('click', function (e) {
  e.preventDefault();
  openExternal('https://docs.google.com/forms/d/e/1FAIpQLSdjpb5M2tBvlSvaW4_9JNNCQXbIRAhSEvvzs9u5tfqqeKmGqQ/viewform');
});
$('linkPrivacy').addEventListener('click', function (e) {
  e.preventDefault();
  openExternal('https://k3286.github.io/to-timer/privacy-policy.html');
});
window.__handleBack = function () {
  if (!els.settings.hidden) { els.settings.hidden = true; return true; }
  if (state.timeout.active) { endTimeout(); return true; }
  return false;
};
document.addEventListener('keydown', function (e) {
  if (e.code === 'Space') { e.preventDefault(); state.running ? stopClock() : startClock(); }
  else if (e.key === 'r' || e.key === 'R') resetShot(L.mode(state.mode).shotSec);
  else if (e.key === 'f' || e.key === 'F') resetShot(L.mode(state.mode).shotResetSec);
});
window.__toTimer = { state: state, setMode: setMode, startClock: startClock, stopClock: stopClock, startTimeout: startTimeout };
setMode('general');

/* 起動時の更新確認（他アプリと同じ方式。version.json は公開後に上げる） */
(function checkUpdate() {
  fetch('https://k3286.github.io/to-timer/version.json', { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (v) {
      if (v && v.versionCode > APP_VERSION_CODE && confirm('新しいバージョン v' + v.versionName + ' があります。Playで更新しますか？')) {
        openExternal('https://play.google.com/store/apps/details?id=jp.k3286.totimer');
      }
    })
    .catch(function () { /* オフラインでもタイマーは使える */ });
})();
