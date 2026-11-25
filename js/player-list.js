// The players editor used by the display's setup screen and the phone's Players sheet: an editable list
// (name, seconds, move up, move down, remove) and the "new player" row under it.
import { MIN_SECONDS, MAX_SECONDS, MAX_PLAYERS, NAME_MAX } from './config.js';
import { cleanName, clampSeconds } from './rules.js';

// Name and seconds boxes take their limits from config.js, so each limit is written down only once.
// The boxes in the page markup say which they are (data-limit="name" or "seconds") and each page calls
// applyInputLimits() as it starts; renderPlayerList() calls limitInput() for the rows it makes.
function limitInput(input, kind){
  if(kind === 'name') input.maxLength = NAME_MAX;
  else if(kind === 'seconds'){ input.min = MIN_SECONDS; input.max = MAX_SECONDS; }
}
export function applyInputLimits(){
  for(const input of document.querySelectorAll('input[data-limit]')) limitInput(input, input.dataset.limit);
}

// The seconds box for a new player: it empties when tapped, so a number can be typed straight in. The old
// number stays as a faint placeholder and comes back if nothing is typed. -> value(): what to use now
// (some phones run a button's tap before the box loses focus, so read it through this, not input.value).
function clearOnFocus(input){
  const typed = () => input.value.trim() !== '';
  input.addEventListener('focus', () => { if(typed()){ input.placeholder = input.value; input.value = ''; } });
  input.addEventListener('blur', () => { if(!typed()) input.value = input.placeholder; });
  return () => (typed() ? input.value : input.placeholder);
}

// The "new player" row: a name box, a seconds box and an Add button (Enter in the name box adds too).
// getPlayers() returns the list to add to. onAdd({name, seconds}) runs after a player is added, so the page
// can redraw and save; onFull() runs instead if the list already has MAX_PLAYERS.
export function wireAddPlayer({ nameInput, secondsInput, addBtn, getPlayers, onAdd, onFull = () => {} }){
  const seconds = clearOnFocus(secondsInput);
  function add(){
    const players = getPlayers(), name = cleanName(nameInput.value);
    if(!name){ nameInput.focus(); return; }
    if(players.length >= MAX_PLAYERS){ onFull(); return; }
    const player = { name, seconds: clampSeconds(seconds()) };
    players.push(player);
    nameInput.value = '';
    onAdd(player);
    nameInput.focus();
  }
  addBtn.addEventListener('click', add);
  nameInput.addEventListener('keydown', (e) => { if(e.key === 'Enter'){ e.preventDefault(); add(); } });
}

// The list itself. `players` ([{name, seconds}]) is edited in place. onChange() runs after every edit;
// the list redraws itself when rows are moved or removed.
export function renderPlayerList(container, players, { onChange = () => {}, emptyText = '' } = {}){
  const redraw = () => { renderPlayerList(container, players, { onChange, emptyText }); onChange(); };
  const scrollTop = container.scrollTop;
  container.replaceChildren();

  if(!players.length && emptyText){
    const empty = document.createElement('div');
    empty.className = 'plist-empty';
    empty.textContent = emptyText;
    container.append(empty);
  }

  players.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'plist-row';

    const name = document.createElement('input');
    name.type = 'text';
    name.className = 'plist-name';
    limitInput(name, 'name');
    name.value = p.name;
    name.autocomplete = 'off';
    name.setAttribute('aria-label', `Player ${i + 1} name`);
    name.addEventListener('input', () => { p.name = name.value; onChange(); });

    const secs = document.createElement('input');
    secs.type = 'number';
    secs.className = 'plist-secs';
    limitInput(secs, 'seconds');
    secs.step = '1';
    secs.inputMode = 'numeric';
    secs.value = p.seconds;
    secs.setAttribute('aria-label', `Player ${i + 1} seconds`);
    secs.addEventListener('input', () => {   // a box being emptied or mid-edit keeps the last good value
      if(Math.round(parseFloat(secs.value)) >= MIN_SECONDS){ p.seconds = clampSeconds(secs.value); onChange(); }
    });
    secs.addEventListener('blur', () => { secs.value = p.seconds; }); // show what is actually used
    const secsBox = document.createElement('span');                    // adds the "sec" label (css)
    secsBox.className = 'secs-box';
    secsBox.append(secs);

    const button = (text, label, disabled, action, extraClass = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `plist-btn ${extraClass}`.trim();
      b.textContent = text;
      b.disabled = disabled;
      b.setAttribute('aria-label', label);
      b.addEventListener('click', () => { action(); redraw(); });
      return b;
    };
    const swap = (a, b) => { [players[a], players[b]] = [players[b], players[a]]; };

    row.append(
      name, secsBox,
      button('↑', `Move player ${i + 1} up`, i === 0, () => swap(i, i - 1)),
      button('↓', `Move player ${i + 1} down`, i === players.length - 1, () => swap(i, i + 1)),
      button('×', `Remove player ${i + 1}`, false, () => players.splice(i, 1), 'remove'),
    );
    container.append(row);
  });

  container.scrollTop = scrollTop;
}
