// The rules of Beat the Clock. Plain data in, plain data out: no DOM, no sound, no network,
// so it can be tested on its own.
//
// Each player has a clock. Only the player "on the clock" loses time. A correct answer passes play to
// the next player who still has time. A player whose clock reaches zero is out; the last one left wins.
//
// The game object holds only what cannot be worked out from the rest. Who is up between turns, the winner and
// the last two are questions asked of it (below), so they can never disagree with the clocks.
//
// This is also where a player is defined: every name and time on its way into a game, from either page, from
// storage or from the network, goes through cleanName / clampSeconds / sanitizePlayers.
import {
  MAX_ADJUST_SECONDS, MIN_SECONDS, MAX_SECONDS, NAME_MAX, MAX_PLAYERS, DEFAULT_SECONDS, DEFAULT_PLAYER_COUNT,
} from './config.js';
import { clamp, plural, cleanText } from './util.js';

export const PHASE = Object.freeze({
  READY: 'ready',          // players are set, waiting for "Start clock"
  COUNTDOWN: 'countdown',  // 3-2-1-GO on screen
  RUNNING: 'running',      // the active player's clock is ticking
  PAUSED: 'paused',
  TIME_UP: 'timeUp',       // a clock just hit zero; waiting for "Continue"
  OVER: 'over',            // one player left: the winner
});

const MIN_MS = MIN_SECONDS * 1000, MAX_MS = MAX_SECONDS * 1000;

// ---------------------------------------------------------------- players and clocks

export const cleanName = (name) => cleanText(String(name ?? ''), NAME_MAX);
export function clampSeconds(value){
  const n = Math.round(parseFloat(value));
  return Number.isFinite(n) ? clamp(n, MIN_SECONDS, MAX_SECONDS) : DEFAULT_SECONDS;
}
// Any list of players (from the phone, from storage, from the network) -> [{name, seconds}] that is
// safe to use: names cleaned, blank names dropped, times clamped, at most MAX_PLAYERS.
// Accepts the older {name, time} shape too.
export function sanitizePlayers(list){
  if(!Array.isArray(list)) return [];
  const out = [];
  for(const item of list){
    if(out.length >= MAX_PLAYERS) break;
    const name = cleanName(item?.name);
    if(name) out.push({ name, seconds: clampSeconds(item.seconds ?? item.time) });
  }
  return out;
}
// "Player 1" … "Player 4", each with the default time: a fresh setup list on either page.
export const defaultPlayers = () => Array.from({ length: DEFAULT_PLAYER_COUNT }, (_, i) => ({ name: `Player ${i + 1}`, seconds: DEFAULT_SECONDS }));

// 75500 -> "01:16" (rounds up, so a clock only shows 00:00 once it has really run out)
export function fmtTime(ms){
  const total = Math.ceil(Math.max(0, ms) / 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

// ---------------------------------------------------------------- a new game

// players: [{name, seconds}] in play order (which is also the setup order "Biggest Climber" counts from),
// already cleaned (see sanitizePlayers)
export function newGame(players){
  return {
    phase: PHASE.READY,
    players: players.map((p) => ({
      name: p.name,
      timeLeftMs: p.seconds * 1000,
      correct: 0,
      answeredMs: 0,        // clock time of the turns that ended in a correct answer, for "Fastest Average"
      fastestMs: null,      // quickest single turn that ended in a correct answer
      closestShaveMs: null, // least time left on their clock when they answered correctly
    })),
    activeIndex: 0,         // who is on the clock (between turns: the player who just ran out)
    eliminated: [],         // player indices in the order they ran out
    turnMs: 0,              // clock time used so far in the current turn
    handovers: 0,           // how many times "Continue" has handed play on after a clock ran out
    undo: null,             // what the last Correct changed, so it can be taken back (see undoCorrect)
  };
}

// ---------------------------------------------------------------- actions
// Each returns true if it did anything.

export function startClock(g){
  if(g.phase !== PHASE.READY) return false;
  g.phase = PHASE.COUNTDOWN;
  return true;
}

export function finishCountdown(g){
  if(g.phase !== PHASE.COUNTDOWN) return false;
  g.phase = PHASE.RUNNING;
  g.turnMs = 0;
  return true;
}

export function togglePause(g){
  if(g.phase === PHASE.RUNNING) g.phase = PHASE.PAUSED;
  else if(g.phase === PHASE.PAUSED) g.phase = PHASE.RUNNING;
  else return false;
  return true;
}

// The active player answered correctly: record it and pass play on.
export function markCorrect(g){
  if(g.phase !== PHASE.RUNNING) return false;
  const from = g.activeIndex, p = g.players[from];
  g.undo = { from, turnMs: g.turnMs, fastestMs: p.fastestMs, closestShaveMs: p.closestShaveMs };
  p.correct += 1;
  p.answeredMs += g.turnMs;
  if(p.closestShaveMs === null || p.timeLeftMs < p.closestShaveMs) p.closestShaveMs = p.timeLeftMs;
  if(g.turnMs > 0 && (p.fastestMs === null || g.turnMs < p.fastestMs)) p.fastestMs = g.turnMs;
  g.activeIndex = nextLiveIndex(g, from);
  g.turnMs = 0;
  return true;
}

// Take back the last Correct (one step only), while the player it passed to is still on the clock (running or
// paused). Only a Correct sets g.undo, and a clock running out clears it, so while it is set that player is the
// active one. They get back the time they have used since (their turn so far, but never above MAX_SECONDS), and
// the one who "answered" carries on with their clock and turn exactly as they were.
const canUndo = (g) => g.undo !== null;

export function undoCorrect(g){
  if(!canUndo(g)) return false;
  const u = g.undo, answered = g.players[u.from], passedTo = g.players[g.activeIndex];
  passedTo.timeLeftMs = Math.min(MAX_MS, passedTo.timeLeftMs + g.turnMs);
  answered.correct -= 1;
  answered.answeredMs -= u.turnMs;
  answered.fastestMs = u.fastestMs;
  answered.closestShaveMs = u.closestShaveMs;
  g.activeIndex = u.from;
  g.turnMs = u.turnMs;
  g.undo = null;
  return true;
}

// After a TIME_UP, hand over to the next player (with a countdown first).
export function continueGame(g){
  if(g.phase !== PHASE.TIME_UP) return false;
  g.activeIndex = nextLiveIndex(g, g.activeIndex);
  g.phase = PHASE.COUNTDOWN;
  g.handovers += 1;
  return true;
}

const canAdjust = (g) => g.phase === PHASE.RUNNING || g.phase === PHASE.PAUSED || g.phase === PHASE.TIME_UP;

// The numbers the host's two adjustments accept (the phone greys out its buttons with these too).
export const validAddTime = (seconds) => Number.isInteger(seconds) && seconds !== 0 && Math.abs(seconds) <= MAX_ADJUST_SECONDS;
export const validSetTime = (seconds) => Number.isInteger(seconds) && seconds >= MIN_SECONDS && seconds <= MAX_SECONDS;

// Add (or, if negative, remove) time for everyone still in. Nobody still in can drop below MIN_SECONDS
// (which is also why a game can never end without a winner) or go above MAX_SECONDS.
export function addTimeToAll(g, seconds){
  if(!canAdjust(g) || !validAddTime(seconds)) return false;
  for(const p of g.players){
    if(p.timeLeftMs > 0) p.timeLeftMs = clamp(p.timeLeftMs + seconds * 1000, MIN_MS, MAX_MS);
  }
  return true;
}

export function setAllClocks(g, seconds){
  if(!canAdjust(g) || !validSetTime(seconds)) return false;
  for(const p of g.players){
    if(p.timeLeftMs > 0) p.timeLeftMs = seconds * 1000;
  }
  return true;
}

// Run the active player's clock down by `ms`. -> {secondsLeft, secondChanged, depleted} or null
export function tick(g, ms){
  if(g.phase !== PHASE.RUNNING || !(ms > 0)) return null;
  const p = g.players[g.activeIndex];
  const before = p.timeLeftMs;
  const used = Math.min(ms, before);
  p.timeLeftMs = before - used;
  g.turnMs += used;
  const secondsLeft = Math.ceil(p.timeLeftMs / 1000);
  const secondChanged = secondsLeft !== Math.ceil(before / 1000);
  const depleted = p.timeLeftMs <= 0;
  if(depleted){
    g.eliminated.push(g.activeIndex);
    g.undo = null;
    g.phase = liveIndices(g).length > 1 ? PHASE.TIME_UP : PHASE.OVER;
  }
  return { secondsLeft, secondChanged, depleted };
}

// ---------------------------------------------------------------- questions about the game

const liveIndices = (g) => g.players.flatMap((p, i) => (p.timeLeftMs > 0 ? [i] : []));

// The next player after `from` (in play order) who still has time. While a game is on there are always
// at least two players in, so there always is one.
function nextLiveIndex(g, from){
  const n = g.players.length;
  for(let step = 1; step <= n; step++){
    const i = (from + step) % n;
    if(g.players[i].timeLeftMs > 0) return i;
  }
  return -1;
}

// Whose turn it is: the player on the clock or, between turns, the one coming up next. null once it is over.
export function turnIndex(g){
  if(g.phase === PHASE.OVER) return null;
  return g.phase === PHASE.TIME_UP ? nextLiveIndex(g, g.activeIndex) : g.activeIndex;
}

// The last player with time left, once the game is over; otherwise null.
export const winnerIndex = (g) => (g.phase === PHASE.OVER ? liveIndices(g)[0] : null);

// Leaderboard order: players still in (most time first), then those who are out (last out first).
export function standings(g){
  const live = liveIndices(g).sort((a, b) => g.players[b].timeLeftMs - g.players[a].timeLeftMs);
  return live.concat(g.eliminated.slice().reverse());
}

// How many turns away each player still in is: 0 = on the clock, 1 = next, …
// Between turns (TIME_UP) the player coming up next is 1 and nobody is 0. Empty once the game is over.
export function turnOrder(g){
  const order = new Map();
  let index = turnIndex(g);
  if(index === null) return order;
  let turns = g.phase === PHASE.TIME_UP ? 1 : 0;
  for(let n = liveIndices(g).length; n > 0; n--){
    order.set(index, turns++);
    index = nextLiveIndex(g, index);
  }
  return order;
}

// When exactly two players are left, the screen shows them side by side, and once it is over the last two
// stay there. -> [indexA, indexB] in play order, or null
export function duelPair(g){
  const live = liveIndices(g);
  if(g.phase === PHASE.OVER) return [live[0], g.eliminated[g.eliminated.length - 1]].sort((a, b) => a - b);
  return live.length === 2 ? live : null;
}

// Who the host is asking right now, for the phone. -> {player, ms, next, nextMs}, or null once it is over.
// Between turns that is the player coming up; `next` (who a correct answer passes to) is only set while running.
// ms / nextMs: the time left on that player's clock.
export function currentTurn(g){
  const index = turnIndex(g);
  if(index === null) return null;
  const p = g.players[index];
  const n = g.phase === PHASE.RUNNING ? g.players[nextLiveIndex(g, index)] : null;
  return { player: p.name, ms: p.timeLeftMs, next: n ? n.name : '', nextMs: n ? n.timeLeftMs : null };
}

// The player who most recently ran out, and the place they finish in. -> {name, place}, or null if nobody has.
export function lastOut(g){
  if(!g.eliminated.length) return null;
  return { name: g.players[g.eliminated[g.eliminated.length - 1]].name, place: liveIndices(g).length + 1 };
}

// Correct answers counted so far (an undo takes one off).
export const correctCount = (g) => g.players.reduce((n, p) => n + p.correct, 0);

// Which actions make sense right now (see ACTIONS in protocol.js). The display greys out its buttons with
// this, ignores anything else that arrives from the phone, and sends the list to the phone.
export function allowedActions(screen, g, enoughPlayers){
  const allowed = new Set();
  if(screen === 'setup'){
    allowed.add('set-players');
    if(enoughPlayers) allowed.add('start-game');
  } else if(screen === 'result'){
    allowed.add('new-game');
  } else if(screen === 'game' && g){
    const phase = g.phase;
    if(phase === PHASE.READY) allowed.add('start-clock');
    if(phase === PHASE.RUNNING) allowed.add('correct');
    if(canUndo(g)) allowed.add('undo');
    if(phase === PHASE.RUNNING || phase === PHASE.PAUSED) allowed.add('pause');
    if(phase === PHASE.TIME_UP || phase === PHASE.OVER) allowed.add('continue');
    if(canAdjust(g)){ allowed.add('add-time'); allowed.add('set-time'); }
    if(phase !== PHASE.COUNTDOWN) allowed.add('new-game');
  }
  return allowed;
}

// The four award cards on the results screen. -> [{icon, label, value, detail}]
export function stats(g){
  const finalRank = new Map(standings(g).map((index, rank) => [index, rank]));
  // first player wins ties throughout
  const best = (score) => {
    let top = null;
    g.players.forEach((p, i) => {
      const s = score(p, i);
      if(s !== null && (top === null || s < top.score)) top = { p, score: s };
    });
    return top;
  };
  // tenths of a second; a sliver under 0.05 s shows as "<0.1" rather than "0.0"
  const secs = (ms) => (ms > 0 && ms < 50 ? '<0.1' : (ms / 1000).toFixed(1));
  const card = (icon, label, top, detail, none) =>
    (top ? { icon, label, value: top.p.name, detail: detail(top.score) } : { icon, label, value: '—', detail: none });

  // Places climbed from the setup order (= play order) to the final standings. Someone always climbs or holds.
  const climber = best((p, i) => finalRank.get(i) - i);
  // The average of the turns that ended in a correct answer. The turn a player ran out on is not an answer,
  // so it does not count (otherwise whoever went out on a hard question would rarely win this).
  const average = best((p) => (p.correct > 0 ? p.answeredMs / p.correct : null));

  return [
    card('📈', 'Biggest Climber', climber, (s) => (s < 0 ? `climbed ${plural(-s, 'place')}` : 'held their position')),
    card('⚡', 'Fastest Answer', best((p) => p.fastestMs), (s) => `${secs(s)}s`, 'no answers timed'),
    card('🎯', 'Fastest Average', average, (s) => `${secs(s)}s avg`, 'no answers'),
    card('😅', 'Closest Shave', best((p) => p.closestShaveMs), (s) => `answered with ${secs(s)}s left`, 'no answers'),
  ];
}
