// What the phone and the display say to each other in Beat the Clock. relay.js carries it, and checks the
// parts that belong to the link itself (the version, who sent a command, the confirmations); this file has
// the rest.
//   commands  phone -> display:  one of ACTIONS (rules.allowedActions() says when each is allowed)
//   status    display -> phone:  { screen, phase, player, secs, next, nextSecs, out, place, winner, game,
//                                  correct, handover, allowed } (see statusForPhone in display.js)

// Everything the phone can ask the display to do.
export const ACTIONS = [
  'start-game', 'set-players', 'start-clock', 'correct', 'undo', 'pause',
  'continue', 'add-time', 'set-time', 'new-game',
];

const SCREENS = ['setup', 'game', 'result'];
const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
const whole = (value, fallback) => (Number.isInteger(value) && value >= 0 && value <= 1e6 ? value : fallback);

// Beat the Clock's part of a status from the display, cleaned.
export function readStatus(o){
  return {
    screen: SCREENS.includes(o.screen) ? o.screen : '',
    phase: text(o.phase, 16),
    player: text(o.player, 40),
    secs: whole(o.secs, null),
    next: text(o.next, 40),
    nextSecs: whole(o.nextSecs, null),
    out: text(o.out, 40),
    place: whole(o.place, null),
    winner: text(o.winner, 40),
    game: Number.isFinite(o.game) ? o.game : 0,
    correct: whole(o.correct, 0),
    handover: whole(o.handover, 0),
    allowed: Array.isArray(o.allowed) ? o.allowed.filter((a) => ACTIONS.includes(a)) : [],
  };
}
