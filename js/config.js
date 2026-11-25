// Every number and name you might want to tune, in one place.

// ---- players ----
export const MAX_PLAYERS = 24;
export const NAME_MAX = 20;              // characters
export const MIN_SECONDS = 1;
export const MAX_SECONDS = 1800;
export const DEFAULT_SECONDS = 60;
export const DEFAULT_PLAYER_COUNT = 4;   // "Player 1" … "Player 4" on a new game
export const MAX_ADJUST_SECONDS = 600;   // most time "Add time" can add or remove in one go

// ---- the clock ----
export const TICK_MS = 100;
export const LOW_MS = 30000;             // the big clock starts to pulse
export const CRITICAL_MS = 15000;        // clocks turn red
export const COUNTDOWN = ['3', '2', '1', 'GO!'];
export const COUNTDOWN_STEP_MS = 700;
export const COUNTDOWN_END_MS = 650;     // how long "GO!" stays up

// ---- presses ----
export const REPEAT_GUARD_MS = 500;      // the phone and the big screen ignore the same button pressed twice this quickly

// ---- questions (phone reader) ----
export const QUESTIONS_FILE = 'questions.json';
export const QUESTION_FILE_MAX_BYTES = 1000000;
export const MAX_QUESTIONS = 2000;

// ---- the link between the phone and the big screen ----
// relay.js, display-remote.js and remote-link.js use these.
// Free public MQTT relays. All are used at once; any one being up is enough.
export const RELAYS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081',
];
export const APP_ID = 'btc';             // names this app's topics, connections and windows
export const PROTOCOL_VERSION = 4;       // bump this when messages change shape (the topics change with it)
export const TOPIC_ROOT = `${APP_ID}/${PROTOCOL_VERSION}/`;
export const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0 or 1
export const ROOM_CODE_LENGTH = 6;
export const HEARTBEAT_MS = 8000;        // the big screen re-announces itself this often
export const MAX_ACKS = 8;               // the big screen confirms the latest command from this many phones
// A tap the big screen has not confirmed is sent again every RESEND_MS, at most RESEND_TRIES times, and
// reported if it is still not confirmed after CONFIRM_TIMEOUT_MS.
export const RESEND_MS = 1000;
export const RESEND_TRIES = 3;
export const CONFIRM_TIMEOUT_MS = 6000;
// The phone checks the big screen is still there: after PING_AFTER_MS without hearing from it, the phone
// asks (a 'hello', which the big screen always answers), and if no answer comes within GONE_AFTER_MS it
// treats the big screen as gone. This catches a page that closed without saying goodbye.
export const PING_AFTER_MS = 10000;
export const GONE_AFTER_MS = 4000;
export const NO_CONNECTION_MS = 8000;    // the phone's "Connecting…" turns into "No connection" after this

// ---- saved on the device (localStorage) ----
// Keep these names: they carry the room code and the host's settings over from earlier versions.
// displayCode, paired and remoteCode belong to the link (display-remote.js and remote-link.js).
export const STORAGE = {
  displayCode: 'btc_display_code',       // display: its room code
  paired: 'btc_paired_code',             // display: the room code a phone last connected to
  remoteOn: 'btc_remote_on',             // display: remote switched on
  remoteCode: 'btc_remote_code',         // phone: the room it last joined
  players: 'btc_remote_players',         // phone: the players list
  newPlayerSeconds: 'btc_remote_time',   // phone: seconds for a newly added player
  autoAdvance: 'btc_q_adv',              // phone: next question after Correct
  advanceAfterOut: 'btc_q_adv_out',      // phone: next question after a clock runs out (on Continue)
  questionIndex: 'btc_q_idx',            // phone: where you are in the questions
  questionSig: 'btc_q_sig',              // phone: which question list that place belongs to
  customQuestions: 'btc_q_custom',       // phone: a questions file the host picked
};

// "Reset all settings" on the phone clears exactly these. The room code is not here on purpose,
// so a reset never disconnects the phone. Add any new phone setting to this list.
export const PHONE_SETTINGS_KEYS = [
  STORAGE.players, STORAGE.newPlayerSeconds, STORAGE.autoAdvance, STORAGE.advanceAfterOut,
  STORAGE.questionIndex, STORAGE.questionSig, STORAGE.customQuestions,
];
