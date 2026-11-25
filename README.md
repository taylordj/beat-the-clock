# Dan's Beat the Clock

A quiz game for a big screen, run from your phone. Each player has a clock that only runs on their turn.
A correct answer passes play on. When a clock reaches zero, that player is out. The last clock ticking wins.

**Play it:** <https://taylordj.github.io/beat-the-clock/>

![A game in progress: the big screen shows the player on the clock and the leaderboard, and the phone remote shows the question, its answer and the Correct button](docs/screenshot.png)

## Quick start

1. Open the site on the big screen (a laptop or tablet, turned sideways). Choose **The big screen**, then tap **📡**.
2. Scan the QR code with your phone. (Or open the site on the phone, choose **The remote** and type the code.)
   The QR code closes by itself once the phone has connected.
3. On the phone, set the players in **👥 Players** and tap **Send & start game**.
4. Tap **▶ Start clock**. Read out each question and tap **✓ CORRECT** when it is answered.
5. When a clock runs out, the phone says who is out. Tap **Continue →**.

To run it from your own computer instead: the pages use JavaScript modules, which browsers will not load straight
from a file, so serve the folder:

```
python -m http.server 8000
```

Then open <http://localhost:8000/>. A phone still needs the internet to link up, because it goes through the public
relays; a remote in another window on the same computer does not.

## Usage

Tapped Correct by mistake? Tap **↶ Undo** straight away: it takes back the last Correct, and the next player gets back
the time they have used. **⚙ Host** has the rest: adding time, questions and settings.
On a PC you can also press **C** for Correct and **P** for Pause.

Pressed Back on the big screen? The first page comes back and the clock waits, even if it was counting down 3-2-1.
Choose **The big screen** to return to the game; if the clock was running or counting down, tap **▶ Resume** on the phone.

**Open the remote on this device** in the 📡 box puts the remote in a small window beside the big screen. It talks
to the big screen directly, so it keeps working if the internet drops.

## Data file

Put a file like this on the phone and pick it in **⚙ Host → Choose file…**. Keep the questions short.

```json
{
  "questions": [
    { "question": "What is the capital city of Australia?", "answer": "Canberra" },
    { "question": "How many sides does a hexagon have?", "answer": "Six" }
  ]
}
```

The default questions are in `questions.json`, in the same format.

## Configuration

There is nothing to set when it runs: every limit, timing and name is in `js/config.js`.

## How it works

There is no build step, no framework and no server of its own: just HTML, CSS and JavaScript modules, served by
GitHub Pages.

The phone and the big screen talk through three free public MQTT relays at once, so any one of them being up is
enough, and a remote in another window on the same computer links to the big screen directly, with no internet. Every
press carries a sequence number. The big screen ignores repeats (a press arrives once through each relay) and reports
back, for each phone, which press it handled last and whether it did anything. The phone sends a press again, up to
three times, until that report confirms it, and says so if the big screen did nothing with it or never confirmed it.
The relays keep the big screen's latest report, so a phone that joins late is up to date at once. If the big screen
goes away the relays say so, and if it just goes quiet the phone notices by itself. Anything can be sent to a public
relay, so every message is checked before it is used.

All the rules are in `js/rules.js`, which has no DOM, sound or network code in it. On the big screen, every button, key
and phone press goes through one function: it brings the clock up to the moment, checks that the move is allowed,
makes it and redraws the screen. So each player is charged exactly the time they spent on the clock, and a Correct
pressed after a clock has run out is refused.

The big screen is laid out at a fixed size and scaled to fit, so it works on any landscape screen without scrollbars,
and controls that come and go keep their space, so nothing moves. The sounds are made in the browser with the Web Audio
API. The phone's question reader picks one text size for each set of questions, so none of them needs scrolling. Both
devices stay awake while they are linked, and reconnect by themselves after a device sleeps.

## Project structure

| File | What it is |
|---|---|
| `index.html`, `remote.html` | The big screen and the phone remote |
| `js/rules.js` | The game rules, and what a player is |
| `js/display.js` | The big screen |
| `js/remote.js`, `js/questions.js` | The phone remote, and its question reader |
| `js/protocol.js` | What the phone and the big screen say to each other in this game |
| `js/relay.js` | The link through the relays (and between windows on one computer), and the checks on every message |
| `js/display-remote.js` | The big screen's side of the link: the pairing dialog, and confirming each phone's presses |
| `js/remote-link.js` | The phone's side of the link: the room code, sending, confirming and sending again |
| `js/config.js` | Every limit, timing and name in one place |
| `js/player-list.js`, `js/sound.js`, `js/effects.js` | The players editor, the sounds and the effects |
| `js/util.js` | Small helpers, cleaning text, the winner's confetti, and fitting the big screen to any screen |
| `css/base.css` | The basic styles both pages use, coloured by `css/app.css` |
| `css/app.css` | This game's colours and fonts, and the styles both pages share |
| `css/display.css`, `css/remote.css` | One stylesheet for each page |
| `questions.json` | The default questions |
| `vendor/` | MQTT.js and qrcode-generator, pinned |
| `docs/screenshot.png` | The screenshot in this README |

## Security

Anyone with the six-letter code can control the game, so keep it to yourselves. **New code** in the 📡 box (tap it
twice) makes a fresh one.

## Acknowledgements

Built with [MQTT.js](https://github.com/mqttjs/MQTT.js) and
[qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (both MIT licence), and fonts from Google Fonts.
