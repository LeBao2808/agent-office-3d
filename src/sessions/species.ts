/**
 * Chibi characters that stand in for Claude Code sessions. The bridge picks the id
 * (bridge/mail.mjs, SPECIES); this file owns names and artwork. Art is inline SVG on a
 * 120×120 canvas, feet at y≈110, facing the viewer.
 */
export interface Species {
  id: string;
  name: string;
  emoji: string;
  /** Accent for name tags and message trails. */
  color: string;
  svg: string;
}

const eyes = (lx: number, rx: number, y: number, r = 5.5): string =>
  [lx, rx]
    .map(
      (x) =>
        `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 1.15}" fill="#1d1b26"/><circle cx="${x + r * 0.35}" cy="${y - r * 0.45}" r="${r * 0.38}" fill="#fff"/>`,
    )
    .join('');
const blush = (lx: number, rx: number, y: number): string =>
  `<ellipse cx="${lx}" cy="${y}" rx="6" ry="3.6" fill="#ff7a90" opacity=".45"/><ellipse cx="${rx}" cy="${y}" rx="6" ry="3.6" fill="#ff7a90" opacity=".45"/>`;
const smile = (x: number, y: number, w = 6): string =>
  `<path d="M${x - w} ${y} q${w} ${w * 0.9} ${w * 2} 0" fill="none" stroke="#1d1b26" stroke-width="2.4" stroke-linecap="round"/>`;
const feet = (fill: string, y = 108): string =>
  `<ellipse cx="45" cy="${y}" rx="10" ry="5.5" fill="${fill}"/><ellipse cx="75" cy="${y}" rx="10" ry="5.5" fill="${fill}"/>`;
const svg = (body: string): string =>
  `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><ellipse class="shadow" cx="60" cy="113" rx="30" ry="5" fill="#000" opacity=".18"/>${body}</svg>`;

export const SPECIES: Species[] = [
  {
    id: 'dino',
    name: 'Khủng long',
    emoji: '🦖',
    color: '#5cc46a',
    svg: svg(
      `<path d="M86 88 q26 4 30 -16 q-10 8 -28 4z" fill="#4caf5d"/>` +
        `<path d="M36 30 l7 -13 l7 13z M53 22 l7 -14 l7 14z M70 30 l7 -13 l7 13z" fill="#ffb347"/>` +
        `<ellipse cx="60" cy="70" rx="36" ry="40" fill="#5cc46a"/>` +
        `<ellipse cx="60" cy="88" rx="21" ry="17" fill="#e4f7c0"/>` +
        `<path d="M28 80 q-8 2 -6 8 M92 80 q8 2 6 8" stroke="#4caf5d" stroke-width="6" stroke-linecap="round" fill="none"/>` +
        feet('#3f9a4f') +
        eyes(47, 73, 58) +
        blush(39, 81, 70) +
        `<path d="M51 72 q9 8 18 0" fill="#fff" stroke="#1d1b26" stroke-width="2.2" stroke-linejoin="round"/>`,
    ),
  },
  {
    id: 'chicken',
    name: 'Gà con',
    emoji: '🐔',
    color: '#f2c14e',
    svg: svg(
      `<circle cx="52" cy="30" r="7" fill="#ef4b4b"/><circle cx="61" cy="25" r="8" fill="#ef4b4b"/><circle cx="70" cy="31" r="7" fill="#ef4b4b"/>` +
        `<ellipse cx="60" cy="72" rx="35" ry="38" fill="#fffaf0" stroke="#efdcb8" stroke-width="2"/>` +
        `<ellipse cx="27" cy="78" rx="8" ry="15" fill="#f4e5c6" transform="rotate(20 27 78)"/>` +
        `<ellipse cx="93" cy="78" rx="8" ry="15" fill="#f4e5c6" transform="rotate(-20 93 78)"/>` +
        `<path d="M46 106 v6 M42 112 h8 M74 106 v6 M70 112 h8" stroke="#f59e0b" stroke-width="3" stroke-linecap="round"/>` +
        eyes(48, 72, 60) +
        blush(40, 80, 72) +
        `<path d="M53 69 l7 -4 l7 4 l-7 7z" fill="#f59e0b"/><ellipse cx="60" cy="82" rx="4" ry="5" fill="#ef4b4b"/>`,
    ),
  },
  {
    id: 'fish',
    name: 'Cá',
    emoji: '🐟',
    color: '#4fb3ff',
    svg: svg(
      `<circle cx="96" cy="22" r="4" fill="none" stroke="#9bd6ff" stroke-width="2"/><circle cx="104" cy="10" r="2.6" fill="none" stroke="#9bd6ff" stroke-width="2"/>` +
        `<path d="M88 70 l26 -22 q-6 22 0 44z" fill="#ff9f43"/>` +
        `<path d="M44 40 q16 -22 34 -2z" fill="#ff9f43"/>` +
        `<ellipse cx="56" cy="70" rx="40" ry="32" fill="#4fb3ff"/>` +
        `<path d="M66 44 q8 26 0 52 M78 48 q6 22 0 44" stroke="#3a97e0" stroke-width="4" fill="none" stroke-linecap="round"/>` +
        `<ellipse cx="54" cy="100" rx="10" ry="5" fill="#ff9f43"/>` +
        eyes(36, 56, 64, 6) +
        blush(29, 62, 76) +
        smile(45, 80, 5),
    ),
  },
  {
    id: 'cat',
    name: 'Mèo',
    emoji: '🐱',
    color: '#f6a85b',
    svg: svg(
      `<path d="M92 92 q24 -4 18 -30 q-4 -8 -8 -2 q6 20 -12 24z" fill="#e8913f"/>` +
        `<path d="M30 46 l4 -30 l22 18z M90 46 l-4 -30 l-22 18z" fill="#f6a85b"/>` +
        `<path d="M35 38 l2 -15 l11 9z M85 38 l-2 -15 l-11 9z" fill="#ffc6c6"/>` +
        `<ellipse cx="60" cy="70" rx="36" ry="38" fill="#f6a85b"/>` +
        `<path d="M52 34 q8 6 16 0 M48 40 q12 8 24 0" stroke="#e08a3a" stroke-width="3" fill="none" stroke-linecap="round"/>` +
        `<ellipse cx="60" cy="90" rx="18" ry="15" fill="#fff2e2"/>` +
        feet('#fff2e2') +
        eyes(47, 73, 60) +
        blush(38, 82, 72) +
        `<path d="M57 69 h6 l-3 4z" fill="#ff7a90"/><path d="M54 75 q3 3 6 0 q3 3 6 0" fill="none" stroke="#1d1b26" stroke-width="2" stroke-linecap="round"/>` +
        `<path d="M24 66 h12 M24 73 h12 M84 66 h12 M84 73 h12" stroke="#1d1b26" stroke-width="1.4" opacity=".55"/>`,
    ),
  },
  {
    id: 'frog',
    name: 'Ếch',
    emoji: '🐸',
    color: '#7bd389',
    svg: svg(
      `<circle cx="40" cy="44" r="15" fill="#7bd389"/><circle cx="80" cy="44" r="15" fill="#7bd389"/>` +
        `<ellipse cx="60" cy="76" rx="42" ry="33" fill="#7bd389"/>` +
        `<ellipse cx="60" cy="90" rx="24" ry="16" fill="#e7f9d9"/>` +
        `<circle cx="40" cy="44" r="10" fill="#fff"/><circle cx="80" cy="44" r="10" fill="#fff"/>` +
        eyes(41, 79, 45, 5.5) +
        feet('#5fb86f') +
        blush(32, 88, 66) +
        `<path d="M42 66 q18 14 36 0" fill="none" stroke="#1d1b26" stroke-width="2.6" stroke-linecap="round"/>`,
    ),
  },
  {
    id: 'penguin',
    name: 'Cánh cụt',
    emoji: '🐧',
    color: '#7d8bb0',
    svg: svg(
      `<ellipse cx="60" cy="68" rx="34" ry="42" fill="#2f3646"/>` +
        `<ellipse cx="26" cy="76" rx="7" ry="18" fill="#2f3646" transform="rotate(18 26 76)"/>` +
        `<ellipse cx="94" cy="76" rx="7" ry="18" fill="#2f3646" transform="rotate(-18 94 76)"/>` +
        `<path d="M60 38 c22 0 26 18 24 34 c-2 22 -12 34 -24 34 c-12 0 -22 -12 -24 -34 c-2 -16 2 -34 24 -34z" fill="#fff"/>` +
        feet('#ff9f43') +
        eyes(49, 71, 58) +
        blush(42, 78, 70) +
        `<path d="M54 66 h12 l-6 7z" fill="#ff9f43"/>`,
    ),
  },
  {
    id: 'fox',
    name: 'Cáo',
    emoji: '🦊',
    color: '#ff8a3d',
    svg: svg(
      `<path d="M88 96 q32 -6 24 -40 q-14 6 -14 26 q-2 8 -12 10z" fill="#ff8a3d"/><path d="M108 60 q4 -6 4 4 q-4 4 -6 2z" fill="#fff"/>` +
        `<path d="M28 50 l2 -36 l26 22z M92 50 l-2 -36 l-26 22z" fill="#ff8a3d"/>` +
        `<path d="M32 40 l1 -18 l12 10z M88 40 l-1 -18 l-12 10z" fill="#3b2a22"/>` +
        `<ellipse cx="60" cy="70" rx="36" ry="38" fill="#ff8a3d"/>` +
        `<path d="M30 70 q30 40 60 0 q-10 34 -30 34 q-20 0 -30 -34z" fill="#fff6ee"/>` +
        feet('#3b2a22') +
        eyes(46, 74, 60) +
        blush(37, 83, 72) +
        `<ellipse cx="60" cy="74" rx="4" ry="3" fill="#1d1b26"/>${smile(60, 78, 3.5)}`,
    ),
  },
  {
    id: 'bunny',
    name: 'Thỏ',
    emoji: '🐰',
    color: '#f7a8c4',
    svg: svg(
      `<ellipse cx="45" cy="26" rx="9" ry="24" fill="#fdeef3"/><ellipse cx="75" cy="26" rx="9" ry="24" fill="#fdeef3"/>` +
        `<ellipse cx="45" cy="28" rx="4.5" ry="17" fill="#f7a8c4"/><ellipse cx="75" cy="28" rx="4.5" ry="17" fill="#f7a8c4"/>` +
        `<ellipse cx="60" cy="74" rx="35" ry="36" fill="#fdeef3"/>` +
        feet('#f3d3df') +
        eyes(47, 73, 64) +
        blush(38, 82, 76) +
        `<path d="M57 72 h6 l-3 3z" fill="#f17aa0"/><rect x="56.5" y="78" width="7" height="6" rx="1.5" fill="#fff" stroke="#1d1b26" stroke-width="1.4"/>`,
    ),
  },
  {
    id: 'octopus',
    name: 'Bạch tuộc',
    emoji: '🐙',
    color: '#b07cff',
    svg: svg(
      `<path d="M30 76 q-8 18 -18 22 q12 4 22 -10 M44 82 q-4 18 -12 26 q14 0 18 -20 M76 82 q4 18 12 26 q-14 0 -18 -20 M90 76 q8 18 18 22 q-12 4 -22 -10" fill="#9d66f2"/>` +
        `<path d="M24 64 q0 -50 36 -50 q36 0 36 50 q0 26 -36 26 q-36 0 -36 -26z" fill="#b07cff"/>` +
        `<circle cx="44" cy="30" r="4" fill="#9d66f2"/><circle cx="76" cy="26" r="5" fill="#9d66f2"/><circle cx="62" cy="22" r="3" fill="#9d66f2"/>` +
        eyes(47, 73, 56) +
        blush(38, 82, 68) +
        smile(60, 70, 5),
    ),
  },
  {
    id: 'duck',
    name: 'Vịt',
    emoji: '🦆',
    color: '#ffd84d',
    svg: svg(
      `<path d="M56 32 q-2 -14 8 -16 q-2 8 4 14z" fill="#ffd84d"/>` +
        `<ellipse cx="60" cy="72" rx="35" ry="37" fill="#ffd84d"/>` +
        `<ellipse cx="28" cy="80" rx="8" ry="14" fill="#f5c524" transform="rotate(22 28 80)"/>` +
        `<ellipse cx="92" cy="80" rx="8" ry="14" fill="#f5c524" transform="rotate(-22 92 80)"/>` +
        feet('#ff9f43') +
        eyes(47, 73, 58) +
        blush(38, 82, 70) +
        `<ellipse cx="60" cy="72" rx="13" ry="6" fill="#ff9f43"/><path d="M48 72 h24" stroke="#e07f22" stroke-width="1.6"/>`,
    ),
  },
  {
    id: 'bear',
    name: 'Gấu',
    emoji: '🐻',
    color: '#c08457',
    svg: svg(
      `<circle cx="32" cy="38" r="12" fill="#a8703f"/><circle cx="88" cy="38" r="12" fill="#a8703f"/><circle cx="32" cy="38" r="6" fill="#e9c7a3"/><circle cx="88" cy="38" r="6" fill="#e9c7a3"/>` +
        `<ellipse cx="60" cy="72" rx="37" ry="38" fill="#c08457"/>` +
        `<ellipse cx="60" cy="78" rx="15" ry="11" fill="#f1dcc4"/>` +
        feet('#8d5a30') +
        eyes(46, 74, 60) +
        blush(36, 84, 74) +
        `<ellipse cx="60" cy="73" rx="5" ry="3.6" fill="#1d1b26"/>${smile(60, 79, 4)}`,
    ),
  },
  {
    id: 'owl',
    name: 'Cú',
    emoji: '🦉',
    color: '#a1887f',
    svg: svg(
      `<path d="M30 40 l-4 -20 l18 12z M90 40 l4 -20 l-18 12z" fill="#7b5e52"/>` +
        `<ellipse cx="60" cy="70" rx="35" ry="40" fill="#8d6e63"/>` +
        `<ellipse cx="60" cy="88" rx="20" ry="18" fill="#d7c2b3"/>` +
        `<path d="M52 82 l4 4 l4 -4 l4 4 l4 -4 M52 92 l4 4 l4 -4 l4 4 l4 -4" stroke="#a1887f" stroke-width="1.8" fill="none"/>` +
        `<circle cx="45" cy="56" r="13" fill="#ffe08a"/><circle cx="75" cy="56" r="13" fill="#ffe08a"/>` +
        eyes(45, 75, 56, 6.5) +
        `<path d="M56 66 l4 8 l4 -8z" fill="#ff9f43"/>` +
        feet('#ff9f43', 109),
    ),
  },
];

const BY_ID = new Map(SPECIES.map((s) => [s.id, s]));

/** The character for an id from the bridge; unknown ids (older bridge) fall back by hash. */
export function speciesOf(id: string | undefined, sessionId = ''): Species {
  const known = id ? BY_ID.get(id) : undefined;
  if (known) return known;
  let h = 0;
  for (const ch of sessionId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return SPECIES[h % SPECIES.length];
}
