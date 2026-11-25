// The big-screen display: setup, the game and the results.
//
// How it fits together:
//  - All game rules are in rules.js. This file holds the screen state (`ui`), runs actions and draws.
//  - Every action, whoever asks for it (a button, a key, or the phone), goes through perform(),
//    which brings the clock up to the moment, checks rules.allowedActions(), runs it, then calls render().
//  - render() works out everything on screen from `ui`; it also runs on every clock tick.
import {
  MAX_PLAYERS, MIN_SECONDS, MAX_SECONDS, MAX_ADJUST_SECONDS, LOW_MS, CRITICAL_MS,
  TICK_MS, COUNTDOWN, COUNTDOWN_STEP_MS, COUNTDOWN_END_MS, REPEAT_GUARD_MS, STORAGE,
} from './config.js';
import { $, store, ordinal, plural, setText, setVisible, restartAnimation, fitStage } from './util.js';
import * as rules from './rules.js';
import { PHASE, fmtTime, cleanName, clampSeconds, sanitizePlayers, defaultPlayers } from './rules.js';
import * as sound from './sound.js';
import * as effects from './effects.js';
import { renderPlayerList, wireAddPlayer, applyInputLimits } from './player-list.js';
import { initDisplayRemote } from './display-remote.js';

const ui = {
  screen: 'setup',                 // 'setup' | 'game' | 'result'
  setupPlayers: defaultPlayers(),  // [{name, seconds}] in play order
  game: null,                      // see rules.newGame()
  gameId: 0,                       // changes with every game, so the phone can tell games apart
  adminOpen: false,                // the host-controls panel between turns
};

// True while the splash asks whether this device is the big screen or the remote (index.html's first script).
const choosing = () => document.documentElement.classList.contains('choosing');

// ================================================================ actions

const allowedNow = () => rules.allowedActions(ui.screen, ui.game, ui.setupPlayers.length >= 2);

// Each returns false if it did nothing after all, so the phone can say so (anything else counts as done).
const ACTIONS = {
  'start-game': startGame,
  'set-players': (arg) => {            // from the phone: replace the setup list, and maybe start
    const players = sanitizePlayers(arg?.players);
    if(!players.length) return false;
    ui.setupPlayers = players;
    renderSetupList();
    if(arg.start === true && players.length >= 2) startGame();
    return true;
  },
  'start-clock': () => {
    if(!rules.startClock(ui.game)) return false;
    runCountdown();
    return true;
  },
  'correct': answerCorrect,
  'undo': () => {
    if(!rules.undoCorrect(ui.game)) return false;
    sound.play('undo');
    return true;
  },
  'pause': () => rules.togglePause(ui.game),
  'continue': () => {
    if(ui.game.phase === PHASE.OVER){ showResult(); return true; }
    if(!rules.continueGame(ui.game)) return false;
    runCountdown();
    return true;
  },
  // A number out of range does nothing, and the button says what is allowed.
  'add-time': (arg) => {
    const s = Math.round(Number(arg));
    const done = rules.addTimeToAll(ui.game, s);
    flashLabel($('bonusTimeBtn'), done ? `${s > 0 ? '+' : ''}${s}s ✓` : `±1–${MAX_ADJUST_SECONDS}s`);
    return done;
  },
  'set-time': (arg) => {
    const done = rules.setAllClocks(ui.game, Math.round(Number(arg)));
    flashLabel($('setTimeBtn'), done ? 'Set ✓' : `${MIN_SECONDS}–${MAX_SECONDS}s`);
    return done;
  },
  'new-game': newGame,
};

// -> true if the action was allowed and did something
function perform(action, arg){
  const clockMoved = advanceClock();   // first bring the clock up to this very moment
  const allowed = allowedNow().has(action);
  const done = allowed && ACTIONS[action](arg) !== false;
  if(allowed || clockMoved) render();
  return done;
}

function startGame(){
  const players = ui.setupPlayers.map((p, i) => ({ name: cleanName(p.name) || `Player ${i + 1}`, seconds: clampSeconds(p.seconds) }));
  ui.game = rules.newGame(players);
  ui.gameId = Date.now();
  ui.adminOpen = false;
  ui.screen = 'game';
  $('leaderboard').replaceChildren();
  sound.unlock();
}

function newGame(){
  $('confirmModal').hidden = true;
  ui.game = null;
  ui.adminOpen = false;
  ui.setupPlayers = defaultPlayers();
  ui.screen = 'setup';
  renderSetupList();
}

function answerCorrect(){
  const burstFrom = activeClockElement();
  if(!rules.markCorrect(ui.game)) return false;
  sound.play('correct');
  restartAnimation(burstFrom, 'correct-flash');
  restartAnimation($('correctBtn'), 'pop');
  effects.sparkBurst(burstFrom, stageFit.scale());
  return true;
}

// The clock of the player on the clock: the big one, or their side of the final.
function activeClockElement(){
  const pair = rules.duelPair(ui.game);
  if(!pair) return $('clockWrap');
  return pair[0] === ui.game.activeIndex ? $('duelClockA') : $('duelClockB');
}

function showResult(){
  ui.screen = 'result';
  renderResult();
  effects.confetti();
  sound.play('fanfare');
}

// 3-2-1-GO on top of everything, then the clock runs. (Nothing is allowed during the countdown, so nothing
// can change the game under it.) If Back brought the splash up meanwhile, the clock starts paused, as it
// would have been paused had it been running.
function runCountdown(){
  const g = ui.game, overlay = $('countdownOverlay'), num = $('countdownNum');
  const last = COUNTDOWN.length - 1;
  overlay.hidden = false;
  COUNTDOWN.forEach((label, i) => setTimeout(() => {
    num.textContent = label;
    num.classList.toggle('go', i === last);
    restartAnimation(num, 'tick');
    sound.play(i === last ? 'go' : 'countdown');
  }, i * COUNTDOWN_STEP_MS));
  setTimeout(() => {
    overlay.hidden = true;
    advanceClock();   // so the clock starts from GO, not from the last tick
    if(ui.game === g && rules.finishCountdown(g)){
      if(choosing()) rules.togglePause(g);
      else sound.play('whoosh');
    }
    render();
  }, last * COUNTDOWN_STEP_MS + COUNTDOWN_END_MS);
}

// Show a short confirmation on a button ("+10s ✓"), then put its label back.
const labelTimers = new Map();
function flashLabel(btn, text){
  if(!labelTimers.has(btn)) btn.dataset.label = btn.textContent;
  clearTimeout(labelTimers.get(btn));
  btn.textContent = text;
  labelTimers.set(btn, setTimeout(() => { btn.textContent = btn.dataset.label; labelTimers.delete(btn); }, 1100));
}

// ================================================================ the clock

// Takes the time since the last call off the running clock. It runs every TICK_MS, and also just before every
// action (perform) and when a countdown ends, so each player is charged exactly the time they were on the clock
// (which the Fastest Answer, Fastest Average and Closest Shave cards depend on), and a Correct pressed after a
// clock has really run out is refused.
// Date.now() on purpose: if the device sleeps mid-turn, that time still counts.
// -> true if a clock moved
let lastTick = Date.now();
function advanceClock(){
  const now = Date.now(), elapsed = now - lastTick;
  lastTick = now;
  if(ui.screen !== 'game' || !ui.game) return false;
  const result = rules.tick(ui.game, elapsed);
  if(!result) return false;
  if(result.secondChanged){
    sound.playSecond(result.secondsLeft);
    if(result.secondsLeft === 0){ effects.screenFlash(); effects.shake($('app')); }
    else if(result.secondsLeft <= 10) effects.screenFlash();
  }
  if(result.depleted){
    ui.adminOpen = false;
    sound.play('eliminated');
    restartAnimation($('timeUpBanner'), 'flash');
  }
  return true;
}
setInterval(() => { if(advanceClock()) render(); }, TICK_MS);

// ================================================================ drawing

function render(){
  for(const name of ['setup', 'game', 'result']) $(`screen-${name}`).hidden = ui.screen !== name;
  $('hero').hidden = ui.screen === 'result';
  $('heroTagline').hidden = ui.screen !== 'game';
  setText($('muteBtn'), sound.isMuted() ? '🔇' : '🔊');

  const allowed = allowedNow();
  for(const btn of document.querySelectorAll('#stage [data-action]')) btn.disabled = !allowed.has(btn.dataset.action);

  if(ui.screen === 'setup') renderSetupSummary();
  if(ui.screen === 'game') renderGame();
  remote.publishStatus();
}

// ---- setup ----

// Redraws the editable rows; only needed when rows are added, removed or reordered.
function renderSetupList(){
  renderPlayerList($('setupList'), ui.setupPlayers, { onChange: render });
  updateSetupFade();
}
function renderSetupSummary(){
  const n = ui.setupPlayers.length;
  setText($('countNote'), `${plural(n, 'player')} added`);
  $('addPlayerBtn').disabled = n >= MAX_PLAYERS;
}
// Fade the bottom of the list while there are more players to scroll to.
function updateSetupFade(){
  const list = $('setupList');
  list.classList.toggle('more', list.scrollHeight > list.clientHeight + 2 && list.scrollTop + list.clientHeight < list.scrollHeight - 2);
}

// ---- game ----

function renderGame(){
  const g = ui.game, phase = g.phase;
  const live = phase === PHASE.RUNNING || phase === PHASE.PAUSED;
  const betweenTurns = phase === PHASE.TIME_UP, over = phase === PHASE.OVER;

  const pair = rules.duelPair(g);
  $('stageHeadSolo').hidden = !!pair;
  $('duelHead').hidden = !pair;
  if(pair) renderDuel(g, pair); else renderSolo(g);
  renderLeaderboard(g);

  // The controls share one fixed-size zone and are hidden with visibility, so nothing moves.
  // (During a countdown the overlay covers them.)
  setVisible($('startBtn'), phase === PHASE.READY);
  setVisible($('pauseBtn'), live);
  setText($('pauseBtn'), phase === PHASE.PAUSED ? 'Resume' : 'Pause Game');
  setVisible($('answerRow'), live);
  setVisible($('gameHint'), live || phase === PHASE.READY);
  setVisible($('timeUpBanner'), betweenTurns || over);
  if(betweenTurns || over){
    const out = rules.lastOut(g);
    setText($('timeUpBanner'), `${out.name}'s clock is depleted - they finish the quiz in ${ordinal(out.place)} place!`);
  }
  setVisible($('adminWrap'), betweenTurns);
  setVisible($('adjustPanel'), betweenTurns && ui.adminOpen);
  $('adminToggle').classList.toggle('open', ui.adminOpen);
  $('adminToggle').setAttribute('aria-expanded', String(ui.adminOpen));
  setVisible($('continueRow'), betweenTurns || over);
  const cont = $('continueBtn');
  setText(cont, over ? 'See result →' : 'Continue →');
  cont.classList.toggle('btn-gold', over);
  cont.classList.toggle('btn-red', !over);
}

function setClockLevel(el, ms){
  el.classList.toggle('low', ms <= LOW_MS && ms > 0);
  el.classList.toggle('critical', ms <= CRITICAL_MS && ms > 0);
}

// Between turns the header shows who is coming up, not the player who just ran out.
function renderSolo(g){
  const paused = g.phase === PHASE.PAUSED;
  const p = g.players[rules.turnIndex(g)];
  setText($('soloEyebrow'), g.phase === PHASE.TIME_UP ? 'Up next' : paused ? '⏸ Paused' : 'On the clock');
  setText($('activeName'), p.name);
  setText($('activeClock'), fmtTime(p.timeLeftMs));
  setClockLevel($('activeClock'), p.timeLeftMs);
  $('activeClock').classList.toggle('paused', paused);
}

// The lit side is the player on the clock; between turns nobody's, and once it is over the winner's.
function renderDuel(g, pair){
  const paused = g.phase === PHASE.PAUSED;
  const lit = g.phase === PHASE.OVER ? rules.winnerIndex(g) : g.phase === PHASE.TIME_UP ? null : g.activeIndex;
  setText($('duelTitle'), paused ? '⏸ Paused' : 'The Final');
  pair.forEach((index, side) => {
    const p = g.players[index], key = side === 0 ? 'A' : 'B', clock = $(`duelClock${key}`);
    $(`duelSide${key}`).classList.toggle('active', index === lit);
    $(`duelSide${key}`).classList.toggle('out', p.timeLeftMs <= 0);
    setText($(`duelName${key}`), p.name);
    setText(clock, fmtTime(p.timeLeftMs));
    setClockLevel(clock, p.timeLeftMs);
    clock.classList.toggle('paused', paused && index === lit);
  });
}

const TURN_TAGS = { 0: ['NOW', 'now'], 1: ['NEXT', 'next'] };

// Rows slide to their new place (CSS transition on --rank) as the standings change.
function renderLeaderboard(g){
  const board = $('leaderboard');
  const order = rules.standings(g), turns = rules.turnOrder(g);
  board.style.setProperty('--rows', order.length);
  order.forEach((index, rank) => {
    const p = g.players[index];
    let row = board.querySelector(`[data-player="${index}"]`);
    if(!row){
      row = document.createElement('div');
      row.dataset.player = index;
      row.innerHTML = '<div class="lb-rank"></div><div class="lb-name"></div><div class="lb-tag"></div><div class="lb-correct"></div><div class="lb-time"></div>';
      row.style.setProperty('--rank', rank);   // before it is added, so it starts in place
      board.append(row);
    }
    const turnsAway = turns.get(index);
    const [tagText, tagClass] = TURN_TAGS[turnsAway] || (turnsAway > 1 ? [`+${turnsAway}`, 'upcoming'] : ['', '']);
    row.className = `lb-row${turnsAway === 0 ? ' active' : ''}${p.timeLeftMs <= 0 ? ' out' : ''}`;
    row.style.setProperty('--rank', rank);
    setText(row.querySelector('.lb-rank'), `#${rank + 1}`);
    setText(row.querySelector('.lb-name'), p.name);
    setText(row.querySelector('.lb-correct'), `${p.correct} ✓`);
    const tag = row.querySelector('.lb-tag');
    setText(tag, tagText);
    tag.className = `lb-tag ${tagClass}`.trim();
    const time = row.querySelector('.lb-time');
    setText(time, fmtTime(p.timeLeftMs));
    time.classList.toggle('critical', p.timeLeftMs <= CRITICAL_MS && p.timeLeftMs > 0);
  });
}

// ---- result (drawn once, when the game ends) ----

function renderResult(){
  const g = ui.game, winner = rules.winnerIndex(g);
  setText($('resultTitle'), `🏆 ${g.players[winner].name.toUpperCase()} WINS! 🏆`);
  $('statsGrid').replaceChildren(...rules.stats(g).map(statCard));
  $('rankList').replaceChildren(...rules.standings(g).map((index, i) => rankRow(g.players[index], i, index === winner)));
}

function div(className, text = ''){
  const el = document.createElement('div');
  el.className = className;
  el.textContent = text;
  return el;
}
function statCard({ icon, label, value, detail }){
  const card = div('stat-card');
  card.append(div('stat-icon', icon), div('stat-label', label), div('stat-value', value), div('stat-detail', detail));
  return card;
}
function rankRow(p, i, won){
  const row = div(`rank-row${p.timeLeftMs <= 0 ? ' out' : ''}`);
  row.append(
    div('rank-place', `#${i + 1}`),
    div('rank-name', p.name),
    div(`rank-tag${won ? ' winner' : ''}`, won ? 'WINNER' : p.timeLeftMs <= 0 ? 'OUT OF TIME' : ''),
    div('rank-time', fmtTime(p.timeLeftMs)),
    div('rank-correct', `${p.correct} correct`),
  );
  return row;
}

// ================================================================ wiring

applyInputLimits();   // the name and seconds boxes get their limits from config.js

// The splash: choosing the big screen moves to ?display, so the browser's Back button brings the splash back.
// It is also a tap, so it lets the browser play sound.
$('splashGame').addEventListener('click', () => {
  history.pushState(null, '', '?display' + location.hash);
  document.documentElement.classList.remove('choosing');
});
$('splashRemote').addEventListener('click', () => { location.href = 'remote.html'; });
addEventListener('popstate', () => {
  document.documentElement.classList.toggle('choosing', !new URLSearchParams(location.search).has('display'));
  // Nobody can see the clock behind the splash, so a running clock is paused.
  if(choosing() && ui.game?.phase === PHASE.RUNNING) perform('pause');
});

// A button or key on this screen. The same one pressed twice within REPEAT_GUARD_MS counts once, as on the phone,
// so a double-click on Correct cannot pass play on twice (and win Fastest Answer with a 0.1 s "answer"),
// and a double-click on Add time cannot add it twice. -> true if the action ran
const lastPressAt = {};
function press(action, arg){
  const now = Date.now();
  if(now - (lastPressAt[action] || 0) < REPEAT_GUARD_MS) return false;
  lastPressAt[action] = now;
  return perform(action, arg);
}

// Buttons with data-action run that action. Add/Set time read their number box.
const ACTION_ARGS = { 'add-time': () => $('bonusTimeInput').value, 'set-time': () => $('setTimeInput').value };
$('stage').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if(btn && !btn.disabled) press(btn.dataset.action, ACTION_ARGS[btn.dataset.action]?.());
});

wireAddPlayer({
  nameInput: $('playerNameInput'), secondsInput: $('playerTimeInput'), addBtn: $('addPlayerBtn'),
  getPlayers: () => ui.setupPlayers,
  onAdd: () => {
    renderSetupList();
    $('setupList').scrollTop = $('setupList').scrollHeight;   // show the player just added (the scroll redoes the fade)
    render();
  },
});
$('autoSortBtn').addEventListener('click', () => {
  ui.setupPlayers.sort((a, b) => b.seconds - a.seconds);
  renderSetupList();
  render();
});
$('setupList').addEventListener('scroll', updateSetupFade);

$('adminToggle').addEventListener('click', () => { ui.adminOpen = !ui.adminOpen; render(); });
$('muteBtn').addEventListener('click', () => { sound.setMuted(!sound.isMuted()); render(); });

$('newGameBtn').addEventListener('click', () => { $('confirmModal').hidden = false; });
$('confirmCancelBtn').addEventListener('click', () => { $('confirmModal').hidden = true; });
$('confirmModal').addEventListener('click', (e) => { if(e.target.id === 'confirmModal') $('confirmModal').hidden = true; });
$('confirmYesBtn').addEventListener('click', () => perform('new-game'));

// Keyboard, on a PC only (a mouse or trackpad): C = correct, P = pause/resume. Esc closes a dialog anywhere
// (the pairing dialog closes itself: display-remote.js). Ignored while typing in a box or while the splash
// or a dialog is up, and a held key does not repeat, so holding C cannot pass play round the table.
const onPc = () => matchMedia('(hover: hover) and (pointer: fine)').matches;
document.addEventListener('keydown', (e) => {
  if(e.key === 'Escape'){ $('confirmModal').hidden = true; return; }
  const covered = choosing() || !!document.querySelector('.modal-overlay:not([hidden])');   // the splash or a dialog is up
  if(!onPc() || covered || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select')) return;
  const key = e.key.toLowerCase();
  if((key === 'c' && press('correct')) || (key === 'p' && press('pause'))) e.preventDefault();
});

// Browsers only allow sound after a tap or key press on the page.
for(const type of ['pointerdown', 'touchend', 'keydown', 'click']) document.addEventListener(type, sound.unlock, { passive: true });

// What the phone needs to know. Clocks are sent in whole seconds, so while a clock runs this changes
// (and is sent) once a second.
function statusForPhone(){
  const g = ui.game, playing = ui.screen === 'game' ? g : null;
  const turn = playing ? rules.currentTurn(playing) : null;
  const out = playing && (g.phase === PHASE.TIME_UP || g.phase === PHASE.OVER) ? rules.lastOut(g) : null;
  const winner = playing ? rules.winnerIndex(g) : null;
  const secs = (ms) => (ms === null || ms === undefined ? null : Math.ceil(ms / 1000));
  return {
    screen: ui.screen,
    phase: playing ? g.phase : '',
    player: turn?.player ?? '',
    secs: secs(turn?.ms),
    next: turn?.next ?? '',
    nextSecs: secs(turn?.nextMs),
    out: out?.name ?? '',
    place: out?.place ?? null,
    winner: winner === null ? '' : g.players[winner].name,
    game: g ? ui.gameId : 0,
    correct: g ? rules.correctCount(g) : 0,
    handover: g ? g.handovers : 0,
    allowed: [...allowedNow()],
  };
}

// The phone remote (display-remote.js). The game can be played without a phone, so the remote stays off
// until 📡 is tapped, and this screen remembers that it is on.
const remote = initDisplayRemote({ perform, getStatus: statusForPhone });
function remoteOn(){ store.set(STORAGE.remoteOn, '1'); remote.start(); }
$('remoteBtn').addEventListener('click', () => { if(!remote.isOn()) remoteOn(); remote.openDialog(); });
$('rcOff').addEventListener('click', () => { store.remove(STORAGE.remoteOn); remote.stop(true); });
// The chip and the dialog say when the browser is holding the sound back (it needs one tap on this screen).
function renderSoundLock(){
  const locked = sound.isLocked();
  $('rcMuted').hidden = !locked;
  $('rcAudioNote').hidden = !locked;
}
sound.onLockChange(renderSoundLock);
renderSoundLock();
if(store.get(STORAGE.remoteOn) === '1') remoteOn();

renderSetupList();
render();
// The stage is laid out 1100px wide and scaled to fit the screen (util.js), so the whole game is always in view
// with no scrollbars. After the first drawing, so the first fit is the right one.
const stageFit = fitStage($('app'), $('stage'), 28);
