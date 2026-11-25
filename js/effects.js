// Visual flourishes on the display. The animations themselves are CSS keyframes in display.css (the
// confetti's are in base.css); these functions only create the pieces. All of them do nothing when the
// device asks for reduced motion.
import { $, restartAnimation, confetti as confettiBurst } from './util.js';

const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const CONFETTI_COLOURS = ['#e7b740', '#3ec6e0', '#d8434b', '#f3f1ea', '#8b5cf6', '#4ade80'];
const SPARK_COLOURS = ['#3ec6e0', '#e7b740'];

const rand = (lo, hi) => lo + Math.random() * (hi - lo);

function piece(className, styles){
  const el = document.createElement('div');
  el.className = className;
  for(const [prop, value] of Object.entries(styles)) el.style.setProperty(prop, value);
  return el;
}

// The winner celebration: the confetti from util.js, in this game's colours, and a few emoji.
export const confetti = () => confettiBurst($('confettiLayer'), CONFETTI_COLOURS, ['🎉', '✨', '🎊']);

// A burst of sparks from the middle of `originEl` (a correct answer). `scale` is the screen's fit scale.
export function sparkBurst(originEl, scale = 1){
  if(prefersReducedMotion() || !originEl) return;
  const rect = originEl.getBoundingClientRect();
  if(!rect.width && !rect.height) return;
  const layer = piece('spark-layer', {});
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  for(let i = 0; i < 16; i++){
    const angle = rand(0, Math.PI * 2), distance = rand(36, 90) * scale, size = rand(4, 8) * scale;
    layer.append(piece('spark', {
      left: `${x}px`, top: `${y}px`, width: `${size}px`, height: `${size}px`, background: SPARK_COLOURS[i % 2],
      '--sx': `${Math.cos(angle) * distance}px`, '--sy': `${Math.sin(angle) * distance}px`,
    }));
  }
  document.body.append(layer);
  setTimeout(() => layer.remove(), 650);
}

// A red pulse over the whole screen (last 10 seconds), and a shake when a clock hits zero.
export function screenFlash(){ if(!prefersReducedMotion()) restartAnimation($('criticalFlash'), 'pulse'); }
export function shake(el){ if(!prefersReducedMotion()) restartAnimation(el, 'shake'); }
