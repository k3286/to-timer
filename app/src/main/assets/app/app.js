'use strict';
/* バスケ TOタイマー v1.1
   効率: 実行中のみ requestAnimationFrame、時刻は performance.now() 基準で
   ドリフトなし。DOM更新は表示文字列が変わったときだけ（毎フレーム生成なし）。 */
var APP_VERSION = '1.1';
var APP_VERSION_CODE = 2;
var L = window.TOTimerLogic;
var $ = function (id) { return document.getElementById(id); };
var els = {
  clock: $('clock'), shot: $('shot'), shotWrap: $('shotWrap'), period: $('period'),
  start: $('btnStart'), possession: $('possession'),
  shotResetLabel: $('shotResetLabel'), shotReset: $('btnShotReset'),
  shot14: $('btnShot14'), shot14Label: $('shot14Label'),
  toOverlay: $('timeoutOverlay'), toClock: $('toClock'), toTitle: $('toTitle'), toSignal: $('toSignal'),
  settings: $('settings'), optShot: $('optShot'), optSound: $('optSound'), optVibrate: $('optVibrate'),
  optPeriodMin: $('optPeriodMin'), optShotSec: $('optShotSec'),
  optShotResetSec: $('optShotResetSec'), optTimeoutSec: $('optTimeoutSec'),
  optDispScore: $('optDispScore'), optDispFoul: $('optDispFoul'),
  optDispPossession: $('optDispPossession'), optDispPeriod: $('optDispPeriod'), optLang: $('optLang')
};

/* ---- 設定（localStorage に保存して次回も維持） ---- */
var SETTINGS_KEY = 'toTimerSettings.v1';
function loadSettings() {
  try { return L.sanitizeSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY))); }
  catch (e) { return L.defaultSettings(); }
}
var settings = loadSettings();
function saveSettings() {
  settings = L.sanitizeSettings(settings);
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* 保存不可でも動く */ }
}
function modeCfg() { return settings.modes[state.mode]; }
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


/* ---- 言語切替（日本語/英語。設定に保存） ---- */
var I18N = {
  ja: { general:'一般', shot:'ショット', foul:'ファウル', toStart:'TO開始', buzzer:'ブザー', hold:'長押し',
    next:'次の', period:'ピリオド', adjust:'時計修正', shotAdjust:'ショット修正', reset:'リセット', sec30:'30秒', sec45:'45秒',
    min1:'1分', qbreak:'Q間 2分', cancel:'キャンセル', settings:'設定', language:'言語 / Language',
    adjM1:'−1分', adjS10m:'−10秒', adjS1m:'−1秒', adjS1p:'＋1秒', adjS10p:'＋10秒', adjM1p:'＋1分',
    start:'START', stop:'STOP', possession:'ポゼッション', teamA:'チームA', teamB:'チームB',
    timeout:'タイムアウト', sec:'秒', teamNamePrompt:'チーム名',
    resetConfirm:'スコアと時計をリセットしますか？', settingsResetConfirm:'設定を初期に戻しますか？' },
  en: { general:'General', shot:'SHOT', foul:'Fouls', toStart:'Timeout', buzzer:'Buzzer', hold:'hold',
    next:'Next', period:'Period', adjust:'Clock adjust', shotAdjust:'Shot clock adjust', reset:'Reset', sec30:'30s', sec45:'45s',
    min1:'1 min', qbreak:'Break 2 min', cancel:'Cancel', settings:'Settings', language:'Language / 言語',
    adjM1:'−1 min', adjS10m:'−10s', adjS1m:'−1s', adjS1p:'+1s', adjS10p:'+10s', adjM1p:'+1 min',
    start:'START', stop:'STOP', possession:'Possession', teamA:'Team A', teamB:'Team B',
    timeout:'Timeout', sec:'s', teamNamePrompt:'Team name',
    resetConfirm:'Reset score and clock?', settingsResetConfirm:'Reset settings to defaults?' }
};
function tr(key) { return (I18N[settings.lang] || I18N.ja)[key] || key; }
function applyLang() {
  document.documentElement.lang = settings.lang;
  document.querySelectorAll('[data-i18n]').forEach(function (el) {
    el.textContent = tr(el.dataset.i18n);
  });
  // 設定シート内の見出し・項目（順序で対応）
  var en = settings.lang === 'en';
  var h2 = document.querySelectorAll('.sheet h2');
  var h2en = ['Settings', 'Display', 'Time settings', 'How to use', 'Ads', 'App info'];
  var h2ja = ['設定', '表示のカスタマイズ', '時間設定', '使い方', '広告', 'アプリ情報'];
  h2.forEach(function (el, i) { if (h2en[i]) el.textContent = en ? h2en[i] : h2ja[i]; });
  var labels = document.querySelectorAll('.sheet label');
  var labEn = [null, 'Use shot clock', 'Score / team names', 'Fouls / timeouts', 'Possession', 'Period',
    'Buzzer sound', 'Vibration', 'Period time (min)', 'Shot clock (sec)', 'Shot reset (sec)', 'Timeout (sec)'];
  labels.forEach(function (el, i) {
    if (!labEn[i]) return;
    var done = false;
    el.childNodes.forEach(function (n) {
      if (done || n.nodeType !== 3 || !n.textContent.trim()) return;
      if (!n._ja) n._ja = n.textContent.trim();
      n.textContent = ' ' + (en ? labEn[i] : n._ja) + ' ';
      done = true;
    });
  });
  $('btnTimerOnly').textContent = en ? 'Timer only' : 'タイマーのみにする';
  $('btnShowAll').textContent = en ? 'Show all' : '全部表示に戻す';
  $('btnSettingsReset').textContent = en ? 'Reset settings' : '設定を初期に戻す';
  $('btnSettingsClose').textContent = en ? 'Close' : '閉じる';
  var infoEn = ['How to use (help)', 'Privacy policy', 'Send feedback', 'Check for updates'];
  var infoJa = ['使い方（ヘルプ）', 'プライバシーポリシー', 'フィードバックを送る', '更新を確認する'];
  ['linkHelp', 'linkPrivacy', 'linkFeedback', 'btnCheckUpdate'].forEach(function (id, i) {
    $(id).firstElementChild.textContent = en ? infoEn[i] : infoJa[i];
  });
  $('verLabel').textContent = en ? 'Version' : 'バージョン';
  document.querySelectorAll('.sheet .hint, .sheet p[data-en]').forEach(function (el) {
    if (!el.dataset.ja) el.dataset.ja = el.textContent;
    el.textContent = en ? (el.dataset.en || el.textContent) : el.dataset.ja;
  });
  els.shotResetLabel.textContent = modeCfg().shotSec + tr('sec');
  els.shot14Label.textContent = modeCfg().shotResetSec + tr('sec');
  shown = {};
  render();
}

/* ---- 表示 ---- */
function applyDisplay() {
  var d = settings.display;
  document.body.classList.toggle('hide-score', !d.score);
  document.body.classList.toggle('hide-foul', !d.foul);
  document.body.classList.toggle('hide-possession', !d.possession);
  document.body.classList.toggle('hide-period', !d.period);
  document.body.classList.toggle('timer-only',
    !d.score && !d.foul && !d.possession && !d.period && !state.shotVisible);
}
function render() {
  applyDisplay();
  setText('clock', els.clock, L.formatClock(state.clockMs));
  els.clock.classList.toggle('low', state.clockMs <= 60000);
  setText('shot', els.shot, L.formatShot(state.shotMs));
  els.shot.classList.toggle('low', state.shotMs <= 5000);
  els.shotWrap.style.display = state.shotVisible ? '' : 'none';
  document.querySelectorAll('[data-shotadj], #shotAdjustLabel').forEach(function (el) {
    el.style.display = state.shotVisible ? '' : 'none';
  });
  // ショットを使わない設定では、リセットボタンも含めて一切出さない
  els.shotReset.style.display = state.shotVisible ? '' : 'none';
  els.shot14.style.display = state.shotVisible && state.mode !== 'x3' ? '' : 'none';
  setText('period', els.period, L.periodLabel(state.mode, state.period));
  setText('start', els.start, state.running ? tr('stop') : tr('start'));
  els.start.classList.toggle('running', state.running);
  els.possession.className = state.possession;
  setText('poss', els.possession, state.possession === 'left' ? '◀ ' + tr('possession') : tr('possession') + ' ▶');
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
/* ショットクロック訂正（0〜60秒に収める） */
function adjustShot(deltaMs) {
  if (!state.shotVisible) return;
  state.shotMs = Math.min(60000, Math.max(0, state.shotMs + deltaMs)); render();
}

function setMode(key) {
  state.mode = key;
  var cfg = modeCfg();
  state.period = 1; state.clockMs = cfg.periodSec * 1000; state.shotMs = cfg.shotSec * 1000;
  state.shotVisible = cfg.shotEnabled;
  els.shotResetLabel.textContent = cfg.shotSec + tr('sec');
  els.shot14Label.textContent = cfg.shotResetSec + tr('sec');
  syncSettingsUi();
  document.querySelectorAll('.modes button').forEach(function (b) {
    b.classList.toggle('on', b.dataset.mode === key);
  });
  stopClock(); buildScoreButtons(); render();
}
function resetAll() {
  if (!confirm(tr('resetConfirm'))) return;
  state.teams.forEach(function (t) { t.score = 0; t.fouls = 0; t.tos = 0; });
  setMode(state.mode);
}

/* ---- タイムアウト ---- */
function startTimeout(teamIdx) {
  stopClock();
  var ms = settings.timeoutSec * 1000;
  state.timeout = { active: true, ms: ms, signals: L.timeoutSignals(ms), nextSignal: 0, team: teamIdx };
  setText('toSignal', els.toSignal, '');
  if (teamIdx >= 0) state.teams[teamIdx].tos++;
  els.toTitle.textContent = teamIdx >= 0 ? state.teams[teamIdx].name + ' ' + tr('timeout') : tr('timeout');
  els.toOverlay.hidden = false;
  document.querySelectorAll('[data-to]').forEach(function (b) {
    b.classList.toggle('on', Number(b.dataset.to) === settings.timeoutSec);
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
$('btnShotReset').addEventListener('click', function () { if (state.shotVisible) resetShot(modeCfg().shotSec); });
els.shot14.addEventListener('click', function () { if (state.shotVisible) resetShot(modeCfg().shotResetSec); });
$('btnPeriod').addEventListener('click', function () {
  stopClock(); state.period++;
  var cfg = modeCfg();
  state.clockMs = cfg.periodSec * 1000; state.shotMs = cfg.shotSec * 1000;
  state.teams.forEach(function (t) { t.fouls = 0; });
  render();
});
$('btnReset').addEventListener('click', resetAll);
document.querySelectorAll('[data-adj]').forEach(function (b) {
  b.addEventListener('click', function () {
    state.clockMs = Math.max(0, state.clockMs + Number(b.dataset.adj)); render();
  });
});
document.querySelectorAll('[data-shotadj]').forEach(function (b) {
  b.addEventListener('click', function () { adjustShot(Number(b.dataset.shotadj)); });
});
/* ゲームクロック表示タップで「分:秒」を直接訂正（例 4:18。秒だけの入力も可） */
els.clock.addEventListener('click', function () {
  var en = settings.lang === 'en';
  var cur = Math.ceil(state.clockMs / 1000);
  var curStr = Math.floor(cur / 60) + ':' + ('0' + (cur % 60)).slice(-2);
  var v = prompt(en ? 'Game clock (min:sec)' : 'ゲームクロック（分:秒）', curStr);
  if (v === null) return;
  var m = String(v).trim().match(/^(?:(\d+)[:：])?(\d{1,2}(?:\.\d+)?)$/);
  if (!m) return;
  var sec = (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2]);
  state.clockMs = Math.min(3600000, Math.max(0, sec * 1000)); render();
});
/* ショット表示タップで秒数を直接訂正 */
els.shotWrap.addEventListener('click', function () {
  if (!state.shotVisible) return;
  var en = settings.lang === 'en';
  var v = prompt(en ? 'Shot clock (seconds)' : 'ショットクロック（秒）', String(Math.ceil(state.shotMs / 1000)));
  if (v === null) return;
  var sec = parseFloat(v);
  if (isFinite(sec)) { state.shotMs = Math.min(60000, Math.max(0, sec * 1000)); render(); }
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
        var name = prompt(tr('teamNamePrompt'), t.name);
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
/* 広告は設定画面の下部だけ。表示判定は JS が行い、ネイティブ側の
   バナー枠へ window.AndroidAd.setBannerVisible で通知する（既存アプリと同じ方式）。
   メインのタイマー画面では決して出さない。 */
function setAdVisible(visible) {
  if (window.AndroidAd && AndroidAd.setBannerVisible) {
    try { AndroidAd.setBannerVisible(visible); } catch (e) { /* 広告なしでも動く */ }
  }
}
function syncSettingsUi() {
  var cfg = modeCfg();
  els.optShot.checked = cfg.shotEnabled;
  els.optSound.checked = settings.sound;
  els.optVibrate.checked = settings.vibrate;
  els.optPeriodMin.value = cfg.periodSec / 60;
  els.optShotSec.value = cfg.shotSec;
  els.optShotResetSec.value = cfg.shotResetSec;
  els.optTimeoutSec.value = settings.timeoutSec;
  els.optDispScore.checked = settings.display.score;
  els.optDispFoul.checked = settings.display.foul;
  els.optDispPossession.checked = settings.display.possession;
  els.optDispPeriod.checked = settings.display.period;
  els.optLang.value = settings.lang;
}
function openSettings() { syncSettingsUi(); els.settings.hidden = false; setAdVisible(true); }
function closeSettings() { els.settings.hidden = true; setAdVisible(false); }
$('btnSettings').addEventListener('click', openSettings);
$('btnSettingsClose').addEventListener('click', closeSettings);
els.optShot.addEventListener('change', function () {
  modeCfg().shotEnabled = els.optShot.checked;
  state.shotVisible = els.optShot.checked;
  if (state.shotVisible) state.shotMs = modeCfg().shotSec * 1000;
  saveSettings(); render();
});
els.optSound.addEventListener('change', function () { settings.sound = els.optSound.checked; saveSettings(); });
els.optVibrate.addEventListener('change', function () { settings.vibrate = els.optVibrate.checked; saveSettings(); });
els.optPeriodMin.addEventListener('change', function () {
  modeCfg().periodSec = Number(els.optPeriodMin.value) * 60;
  saveSettings(); syncSettingsUi();
  if (!state.running) { state.clockMs = modeCfg().periodSec * 1000; render(); }
});
els.optShotSec.addEventListener('change', function () {
  modeCfg().shotSec = Number(els.optShotSec.value);
  saveSettings(); syncSettingsUi();
  els.shotResetLabel.textContent = modeCfg().shotSec + tr('sec');
  if (!state.running) { state.shotMs = modeCfg().shotSec * 1000; render(); }
});
els.optShotResetSec.addEventListener('change', function () {
  modeCfg().shotResetSec = Number(els.optShotResetSec.value);
  saveSettings(); syncSettingsUi();
  els.shot14Label.textContent = modeCfg().shotResetSec + tr('sec');
});
els.optTimeoutSec.addEventListener('change', function () {
  settings.timeoutSec = Number(els.optTimeoutSec.value);
  saveSettings(); syncSettingsUi();
});
[['optDispScore', 'score'], ['optDispFoul', 'foul'],
 ['optDispPossession', 'possession'], ['optDispPeriod', 'period']].forEach(function (pair) {
  els[pair[0]].addEventListener('change', function () {
    settings.display[pair[1]] = els[pair[0]].checked;
    saveSettings(); render();
  });
});
els.optLang.addEventListener('change', function () {
  settings.lang = els.optLang.value;
  // 既定のチーム名は言語に合わせる（変更済みの名前はそのまま）
  state.teams.forEach(function (tm, i) {
    if (tm.name === 'チームA' || tm.name === 'Team A') tm.name = tr('teamA');
    if (tm.name === 'チームB' || tm.name === 'Team B') tm.name = tr('teamB');
  });
  saveSettings(); applyLang();
});
$('btnTimerOnly').addEventListener('click', function () {
  settings.display = { score: false, foul: false, possession: false, period: false };
  Object.keys(settings.modes).forEach(function (k) { settings.modes[k].shotEnabled = false; });
  state.shotVisible = false;
  saveSettings(); syncSettingsUi(); render();
});
$('btnShowAll').addEventListener('click', function () {
  settings.display = { score: true, foul: true, possession: true, period: true };
  var def = L.defaultSettings();
  Object.keys(settings.modes).forEach(function (k) {
    settings.modes[k].shotEnabled = def.modes[k].shotEnabled;
  });
  state.shotVisible = modeCfg().shotEnabled;
  saveSettings(); syncSettingsUi(); render();
});
$('btnSettingsReset').addEventListener('click', function () {
  if (!confirm(tr('settingsResetConfirm'))) return;
  settings = L.defaultSettings(); saveSettings();
  setMode(state.mode); syncSettingsUi();
});
$('settingsVersion').textContent = APP_VERSION;
function openExternal(url) {
  if (window.AndroidLink && AndroidLink.open) AndroidLink.open(url);
  else window.open(url, '_blank');
}
[['linkHelp', 'https://k3286.github.io/to-timer/help.html'],
 ['linkPrivacy', 'https://k3286.github.io/to-timer/privacy-policy.html'],
 ['linkFeedback', 'https://docs.google.com/forms/d/e/1FAIpQLSdjpb5M2tBvlSvaW4_9JNNCQXbIRAhSEvvzs9u5tfqqeKmGqQ/viewform']
].forEach(function (pair) {
  $(pair[0]).addEventListener('click', function () { openExternal(pair[1]); });
});
window.__handleBack = function () {
  if (!els.settings.hidden) { closeSettings(); return true; }
  if (state.timeout.active) { endTimeout(); return true; }
  return false;
};
document.addEventListener('keydown', function (e) {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.code === 'Space') { e.preventDefault(); state.running ? stopClock() : startClock(); }
  else if ((e.key === 'r' || e.key === 'R') && state.shotVisible) resetShot(modeCfg().shotSec);
  else if ((e.key === 'f' || e.key === 'F') && state.shotVisible) resetShot(modeCfg().shotResetSec);
});
window.__toTimer = { state: state, setMode: setMode, startClock: startClock, stopClock: stopClock, startTimeout: startTimeout,
                     getSettings: function () { return settings; }, adjustShot: adjustShot };
setMode('general');
applyLang();

/* 更新確認（既存アプリと同じ方式。version.json は公開後に上げる） */
var updateChecking = false;
function checkForUpdate(manual) {
  if (updateChecking) return;
  updateChecking = true;
  var en = settings.lang === 'en';
  function status(msg) { if (manual) $('updateCheckStatus').textContent = msg; }
  if (manual) status(en ? 'Checking…' : '確認しています…');
  fetch('https://k3286.github.io/to-timer/version.json?t=' + Date.now(), { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (v) {
      updateChecking = false;
      if (!v || typeof v.versionCode !== 'number') { status(en ? 'Could not check for updates.' : '更新を確認できませんでした。'); return; }
      if (v.versionCode <= APP_VERSION_CODE) {
        status(en ? 'You have the latest version (version ' + APP_VERSION + ').' : '最新版です（バージョン ' + APP_VERSION + '）。');
        return;
      }
      status(en ? 'Version ' + (v.versionName || '') + ' is available.' : '新しい版 ' + (v.versionName || '') + ' があります。');
      if (confirm(en ? 'Version ' + v.versionName + ' is available. Update on Google Play?'
                     : '新しい版 ' + v.versionName + ' があります。Playで更新しますか？')) {
        openExternal('https://play.google.com/store/apps/details?id=jp.k3286.totimer');
      }
    })
    .catch(function () {
      updateChecking = false;
      status(en ? 'Could not check for updates. Check your connection.' : '更新を確認できませんでした。通信環境をご確認ください。');
    });
}
$('btnCheckUpdate').addEventListener('click', function () { checkForUpdate(true); });
checkForUpdate(false);
