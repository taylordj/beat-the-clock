// The phone remote: the host runs the game from here. It sends button presses to the display and
// shows what the display reports back: who is being asked and their clock, which buttons make sense
// right now, and when a clock runs out. The link itself (the room code, sending, confirming) is
// remote-link.js.
//
// The question reader follows the display, not the buttons: it moves on when the display has counted a
// Correct (or handed play on after a clock ran out), and goes back on Undo. So a Correct that arrives
// after the clock has already run out does not move the questions on.
import {
  STORAGE, PHONE_SETTINGS_KEYS, MAX_PLAYERS, NAME_MAX, DEFAULT_SECONDS, REPEAT_GUARD_MS, CRITICAL_MS,
} from './config.js';
import { $, store, plural, ordinal, setText, restartAnimation, armConfirm } from './util.js';
import {
  validAddTime, validSetTime, fmtTime, cleanName, clampSeconds, sanitizePlayers, defaultPlayers,
} from './rules.js';
import { initRemoteLink } from './remote-link.js';
import { renderPlayerList, wireAddPlayer, applyInputLimits } from './player-list.js';
import { initQuestions } from './questions.js';

const NOTE_MS = 3500;             // how long "Sent: …" or "⏱ … is out" stays before its line goes back to the hint
const EARLY_NEXT_MS = 1800;       // after a Correct, the longest the pill shows the next player before the display confirms

const lastSentAt = {};            // per action, for the double-tap guard
let note = { text: '', kind: '', until: 0 };   // what just happened, for the line under the pad and the host sheet's
let seen = null;                  // the last display report acted on (see followDisplay)
let undoPlace = null;             // where the reader was before it last moved on after a Correct

// The link to the display. Its waiting commands are this phone's presses the display has not confirmed yet,
// oldest first: { seq, at, action, label, next }. After a Correct, `next` is the player it passes to, which
// the pill shows at once ({player, secs}, or null).
const link = initRemoteLink({
  onChange: render,
  onSettle: settled,
  onNewRoom: () => { seen = null; undoPlace = null; },
  onPairing: () => { $('rmSheet').hidden = true; $('rmPlayersSheet').hidden = true; },
});
const questions = initQuestions();
const autoAdvance = savedToggle('rmQAdv', STORAGE.autoAdvance);            // next question after Correct
const advanceAfterOut = savedToggle('rmQAdvOut', STORAGE.advanceAfterOut); // …and after a clock runs out

// An on/off setting (on unless switched off) and its checkbox in the host sheet. -> () => is it on
function savedToggle(id, key){
  const box = $(id);
  box.checked = store.get(key) !== '0';
  box.addEventListener('change', () => store.set(key, box.checked ? '1' : '0'));
  return () => box.checked;
}

// ================================================================ sending

// The display is sent the press, which waits until the display confirms it, and is sent again until then
// (remote-link.js). -> 1 if it went out, 0 if not (not connected), or -1 if ignored as a double tap
function send(action, arg, label, btn){
  const now = Date.now();
  if(now - (lastSentAt[action] || 0) < REPEAT_GUARD_MS) return -1;
  lastSentAt[action] = now;
  const next = action === 'correct' ? nextAfterCorrect() : null;
  const sent = !!link.send(action, arg, { label, next });
  if(btn) restartAnimation(btn, 'pop');
  if(sent){ showNote(`Sent: ${label} ✓`); navigator.vibrate?.(15); }
  else { showNote('Not connected, so that was not sent', 'bad'); navigator.vibrate?.([40, 40, 40]); }
  if(next) setTimeout(render, EARLY_NEXT_MS + 20);   // by then the pill goes back to the display's report
  render();
  return sent ? 1 : 0;
}

// The display has dealt with presses: say so if it did nothing with one, or never confirmed it.
// (A clock running out, just after, says so in its own words: see followDisplay.)
function settled({ refused, late }){
  if(refused) showNote(`No change on the display: ${refused.label}`, 'bad');
  if(late.length) showNote(`Not confirmed: ${late.at(-1).label}. Check the display.`, 'bad');
}

// The player a Correct passes to, as the display last reported it. While an earlier Correct is still
// unconfirmed the pill already shows that one's next player, and keeps it.
function nextAfterCorrect(){
  const s = link.status();
  return earlyNext() ?? (s?.phase === 'running' && s.next ? { player: s.next, secs: s.nextSecs } : null);
}

// After a Correct, the player it passes to, until the display confirms it (for at most EARLY_NEXT_MS).
function earlyNext(){
  const c = link.waiting().findLast((x) => x.next);
  return c && Date.now() - c.at < EARLY_NEXT_MS ? c.next : null;
}

function showNote(text, kind = ''){
  note = { text, kind, until: Date.now() + NOTE_MS };
  setTimeout(render, NOTE_MS + 20);   // then the lines go back to their hints
}

// ================================================================ following the display

const outText = (s) => `${s.out} is out${s.place ? ` – ${ordinal(s.place)} place` : ''}`;

// Acts once on each new report from the display: moves the reader on (or back, after an Undo) to match
// what the display has counted, and tells the host when a clock runs out.
function followDisplay(){
  const s = link.status();
  if(!s || (seen && s.at <= seen.at)) return;   // nothing new, or an older report from a slower relay
  const before = seen;
  seen = s;
  if(!before || !s.game || s.game !== before.game) return;   // first report, or a new game: nothing to catch up on

  if(s.correct > before.correct){               // a Correct counted (or more, if a report went missing)
    undoPlace = null;
    if(autoAdvance()) for(let n = before.correct; n < s.correct; n++){ undoPlace = questions.place(); questions.next(); }
  } else if(s.correct < before.correct && undoPlace !== null){   // Undo: back to the question being answered
    questions.goTo(undoPlace);
    undoPlace = null;
  }
  if(advanceAfterOut()) for(let n = before.handover; n < s.handover; n++) questions.next();

  if(s.out && s.place !== before.place){         // a clock has run out (each one finishes in a new place)
    showNote(`⏱ ${outText(s)}`, 'bad');
    navigator.vibrate?.([250, 120, 250]);
  }
}

// ================================================================ drawing

function render(){
  followDisplay();
  renderConnection();
  renderTurn();
  renderButtons();
}

// For each state of the link (remote-link.js): the dot, the text in the header pill, and the hint that
// says why the buttons are greyed out.
const LINK_STATES = {
  none: { kind: 'warn', text: 'Enter a room code', hint: '' },
  ok: { kind: 'ok', text: 'Display connected', hint: '' },
  failed: { kind: 'bad', text: 'Could not load the connection library', hint: 'Could not load the connection library. Reload this page.' },
  offline: { kind: 'bad', text: 'No connection', hint: 'No connection. Check this phone’s internet.' },
  connecting: { kind: 'warn', text: 'Connecting…', hint: 'Connecting…' },
  waiting: { kind: 'warn', text: 'Waiting for the display…', hint: 'Waiting for the display…' },
};

function renderConnection(){
  const { kind, text } = LINK_STATES[link.state()];
  $('rmDot').className = `dot ${kind}`;
  setText($('rmStatusText'), text);
}

const TURN_TITLES = { running: 'On the clock', paused: 'Paused', timeUp: 'Up next' };

// The pill above the question: who the host is asking, and their clock. Straight after a Correct it shows
// the next player until the display's report catches up.
function renderTurn(){
  const status = link.status();
  const early = earlyNext();
  const turn = early ? { ...early, phase: 'running' } : status?.player ? status : null;
  const pill = $('rmQPlayer'), clock = $('rmQClock');
  const secs = turn?.secs ?? null;
  pill.classList.toggle('invisible', !turn);
  setText($('rmQPlayerName'), turn ? turn.player : '');
  setText(clock, secs === null ? '' : fmtTime(secs * 1000));
  clock.classList.toggle('critical', secs !== null && secs > 0 && secs * 1000 <= CRITICAL_MS);
  pill.dataset.phase = turn ? turn.phase : '';
  pill.title = turn ? TURN_TITLES[turn.phase] || 'Current player' : '';
}

// The host sheet's two number boxes, as whole seconds.
const bonusValue = () => Math.round(parseFloat($('rmBonus').value));
const setValue = () => Math.round(parseFloat($('rmSet').value));

function setButtonText(btn, text, label){
  setText(btn, text);
  btn.dataset.label = label;                      // used in "Sent: …"
}

// Every control follows what the display says can be done right now.
function renderButtons(){
  const status = link.status();
  const can = (action) => !!status && status.allowed.includes(action);
  const enoughPlayers = sanitizePlayers(players).length >= 2;
  const screen = status?.screen || 'setup', phase = status?.phase ?? '';

  for(const btn of document.querySelectorAll('#rmPad [data-action]')) btn.disabled = !can(btn.dataset.action);
  // The first button of the bottom row depends on the display's screen. Start game sends this phone's players.
  $('rmStartGame').hidden = screen !== 'setup';
  $('rmUndo').hidden = screen !== 'game';
  $('rmPadNewGame').hidden = screen !== 'result';
  if(!enoughPlayers) $('rmStartGame').disabled = true;
  if(screen !== 'result' || !can('new-game')) padNewGameConfirm.disarm();
  // Pause and Continue say what they will do next.
  const paused = phase === 'paused', over = phase === 'over';
  setButtonText($('rmPause'), paused ? '▶ Resume' : '⏸ Pause', paused ? 'Resume' : 'Pause');
  $('rmPause').classList.toggle('rm-gold', paused);
  setButtonText($('rmContinue'), over ? 'See result →' : 'Continue →', over ? 'See result' : 'Continue');

  $('rmBonusBtn').disabled = !(can('add-time') && validAddTime(bonusValue()));
  $('rmSetBtn').disabled = !(can('set-time') && validSetTime(setValue()));
  $('rmNewGame').disabled = !can('new-game');
  if(!can('new-game')) newGameConfirm.disarm();
  $('rmSendPlayers').disabled = $('rmSendStart').disabled = !(can('set-players') && enoughPlayers);
  $('rmSortBtn').disabled = players.length < 2;
  $('rmAddBtn').disabled = !(cleanName($('rmAddName').value) && players.length < MAX_PLAYERS);

  renderLines(status, enoughPlayers);
  renderPlayersNote(enoughPlayers);
}

// What to do next (or why buttons are greyed out), by the display's phase during a game.
const PAD_HINTS = {
  ready: () => 'Tap ▶ Start clock when you are ready.',
  paused: () => '⏸ Paused. Tap Resume to start the clock again.',
  timeUp: (s) => `${outText(s)}. Tap Continue.`,
  over: (s) => (s.winner ? `${s.winner} wins! Tap See result.` : 'Tap See result.'),
};
const SHEET_HINTS = { ready: 'Available once the clock starts.', countdown: 'Available after the countdown.', over: 'The game is over.' };

// -> [the hint under the pad, the hint in the host sheet]
function hints(status, enoughPlayers){
  if(!status){ const { hint } = LINK_STATES[link.state()]; return [hint, hint]; }
  if(status.screen === 'result') return ['Game over. Tap New game for the next one.', 'Available during a game.'];
  if(status.screen !== 'game') return [enoughPlayers ? '' : 'Add at least 2 players in 👥 Players to start.', 'Start a game to use these.'];
  return [PAD_HINTS[status.phase]?.(status) ?? '', SHEET_HINTS[status.phase] ?? ''];
}

// The line under the pad and the one in the host sheet: a fresh note for NOTE_MS, otherwise the hint.
function renderLines(status, enoughPlayers){
  const fresh = Date.now() < note.until;
  const [padHint, sheetHint] = hints(status, enoughPlayers);
  for(const [el, hint] of [[$('rmLast'), padHint], [$('rmSheetLast'), sheetHint]]){
    const { text, kind } = fresh ? note : { text: hint, kind: 'hint' };
    setText(el, text);
    el.className = `rm-last ${kind}`.trim();
  }
}

// ================================================================ players sheet

// The saved list keeps rows whose name is still blank (they may be half-typed); sending drops them.
function loadPlayers(){
  const saved = store.getJSON(STORAGE.players);
  if(!Array.isArray(saved)) return defaultPlayers();
  return saved.slice(0, MAX_PLAYERS).map((p) => ({ name: String(p?.name ?? '').slice(0, NAME_MAX), seconds: clampSeconds(p?.seconds ?? p?.time) }));
}
const players = loadPlayers();
const savePlayers = () => store.setJSON(STORAGE.players, players);

// The message line: what the last action said, or (once the list is edited again) what to do next.
let playersNote = null;           // { text, kind }
function setPlayersMessage(text, kind = ''){
  playersNote = { text, kind };
  renderButtons();
}
function renderPlayersNote(enoughPlayers){
  const { text, kind } = playersNote ?? {
    text: enoughPlayers ? 'Names and seconds per player. Applies while the display is on its setup screen.'
      : 'Add at least 2 players with names to send.',
    kind: '',
  };
  setText($('rmPmsg'), text);
  $('rmPmsg').className = `rm-pmsg ${kind}`.trim();
}

function renderPlayers(){
  renderPlayerList($('rmPlist'), players, {
    emptyText: 'No players yet. Add at least two below.',
    onChange: () => { playersNote = null; savePlayers(); renderButtons(); },
  });
}

// One message carries the list and whether to start, so the two can never arrive out of order.
function sendPlayers(start, btn){
  const list = sanitizePlayers(players);
  if(list.length < 2){ setPlayersMessage('Add at least 2 players with names first.', 'bad'); return; }
  const label = start ? `Start game (${plural(list.length, 'player')})` : `players (${list.length})`;
  const sent = send('set-players', { players: list, start }, label, btn);
  if(sent === -1) return;
  if(sent === 0){ setPlayersMessage('Not connected, so that was not sent.', 'bad'); return; }
  if(start){
    setPlayersMessage(`Sent ${plural(list.length, 'player')} ✓ starting the game…`, 'ok');
    $('rmPlayersSheet').hidden = true;            // back to the buttons, ready for Start clock
  } else {
    setPlayersMessage(`Sent ${plural(list.length, 'player')} ✓ They appear on the display’s setup screen.`, 'ok');
  }
}

// ================================================================ wiring

applyInputLimits();   // the name and seconds boxes get their limits from config.js

// Pad buttons that simply send their action. Start game and New game (just below) do a little more.
for(const btn of document.querySelectorAll('#rmPad [data-action]')){
  if(btn.id === 'rmStartGame' || btn.id === 'rmPadNewGame') continue;
  btn.addEventListener('click', () => send(btn.dataset.action, undefined, btn.dataset.label, btn));
}
$('rmStartGame').addEventListener('click', () => sendPlayers(true, $('rmStartGame')));   // this phone's players
const padNewGameConfirm = armConfirm($('rmPadNewGame'), 'Tap again', () => {
  send('new-game', undefined, 'New game', $('rmPadNewGame'));
});

// (the room code box, Change code, and keeping the link healthy are remote-link.js)

// A sheet opens from its button, and closes from its close button or a tap on the dimmed background.
function wireSheet(sheetId, openBtnId, closeBtnId, beforeOpen = () => {}){
  const sheet = $(sheetId);
  $(openBtnId).addEventListener('click', () => { beforeOpen(); renderButtons(); sheet.hidden = false; });
  $(closeBtnId).addEventListener('click', () => { sheet.hidden = true; });
  sheet.addEventListener('click', (e) => { if(e.target === sheet) sheet.hidden = true; });
}

// host sheet
wireSheet('rmSheet', 'rmMoreBtn', 'rmSheetClose');
$('rmBonusBtn').addEventListener('click', () => {
  const v = bonusValue();
  if(validAddTime(v)) send('add-time', v, `${v > 0 ? '+' : ''}${v}s for everyone`, $('rmBonusBtn'));
});
$('rmBonusSign').addEventListener('click', () => {   // phone number pads have no minus key
  const v = parseFloat($('rmBonus').value);
  $('rmBonus').value = !v ? '-10' : String(-Math.round(v));
  renderButtons();
});
$('rmSetBtn').addEventListener('click', () => {
  const v = setValue();
  if(validSetTime(v)) send('set-time', v, `all clocks set to ${v}s`, $('rmSetBtn'));
});
$('rmBonus').addEventListener('input', renderButtons);
$('rmSet').addEventListener('input', renderButtons);
const newGameConfirm = armConfirm($('rmNewGame'), 'Tap again to confirm', () => {
  send('new-game', undefined, 'new game', $('rmNewGame'));
  $('rmSheet').hidden = true;
});
armConfirm($('rmReset'), 'Tap again to reset all settings', () => {
  for(const key of PHONE_SETTINGS_KEYS) store.remove(key);
  location.reload();                              // every setting and box starts again from its default
});

// players sheet
wireSheet('rmPlayersSheet', 'rmPlayersBtn', 'rmPlayersClose', () => { playersNote = null; renderPlayers(); });
$('rmSortBtn').addEventListener('click', () => {
  players.sort((a, b) => b.seconds - a.seconds);
  savePlayers();
  renderPlayers();
  setPlayersMessage('Sorted by time, most first. Tap Send to display to apply it.');
});
$('rmAddTime').value = String(clampSeconds(store.get(STORAGE.newPlayerSeconds) ?? DEFAULT_SECONDS));
wireAddPlayer({
  nameInput: $('rmAddName'), secondsInput: $('rmAddTime'), addBtn: $('rmAddBtn'),
  getPlayers: () => players,
  onAdd: ({ name, seconds }) => {
    store.set(STORAGE.newPlayerSeconds, String(seconds));
    savePlayers();
    renderPlayers();
    $('rmPlist').scrollTop = $('rmPlist').scrollHeight;
    setPlayersMessage(`Added ${name}. Tap Send to display when you are ready.`);
  },
  onFull: () => setPlayersMessage(`That is the maximum of ${MAX_PLAYERS} players.`, 'bad'),
});
$('rmAddName').addEventListener('input', renderButtons);
$('rmSendPlayers').addEventListener('click', () => sendPlayers(false, $('rmSendPlayers')));
$('rmSendStart').addEventListener('click', () => sendPlayers(true, $('rmSendStart')));

// start: the room in the address, or the one this phone joined last time
link.start();
