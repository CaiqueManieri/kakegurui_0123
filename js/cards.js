/*
 * Desenho das cartas em SVG: fundo colorido, naipe preto grande e o número
 * com contorno branco, como no baralho do anime.
 */
(function (root) {
  'use strict';

  const INK = '#151214';

  const THEME = {
    0: { bg: '#b8233c' },
    1: { bg: '#3567c2' },
    2: { bg: '#2b9a4d' },
    3: { bg: '#f1c12d' },
  };

  const SUITS = {
    // paus
    0:
      '<circle cx="100" cy="84" r="50"/><circle cx="58" cy="162" r="50"/><circle cx="142" cy="162" r="50"/>' +
      '<circle cx="100" cy="136" r="30"/>' +
      '<path d="M100 150 C98 214 88 246 72 270 L128 270 C112 246 102 214 100 150 Z"/>',
    // ouros
    1: '<path d="M100 16 L186 140 L100 264 L14 140 Z"/>',
    // copas
    2:
      '<path d="M100 268 C52 216 6 160 6 92 C6 40 36 6 66 6 C86 6 100 24 100 44 ' +
      'C100 24 114 6 134 6 C164 6 194 40 194 92 C194 160 148 216 100 268 Z"/>',
    // espadas
    3:
      '<path d="M100 22 C70 62 18 112 18 162 C18 204 62 220 92 194 C90 226 80 250 66 270 ' +
      'L134 270 C120 250 110 226 108 194 C138 220 182 204 182 162 C182 112 130 62 100 22 Z"/>',
  };

  // Cada número é uma linha central; o contorno vem de traços sobrepostos.
  const DIGITS = {
    0: (attrs) => '<ellipse cx="100" cy="140" rx="36" ry="64" ' + attrs + '/>',
    1: (attrs) => '<path d="M78 98 L104 76 L104 204" ' + attrs + '/>',
    2: (attrs) => '<path d="M64 106 C64 62 136 62 136 106 C136 138 92 160 64 204 L138 204" ' + attrs + '/>',
    3: (attrs) =>
      '<path d="M66 98 C72 64 134 64 134 102 C134 126 114 138 94 138 ' +
      'C118 138 140 152 140 178 C140 218 70 220 62 184" ' + attrs + '/>',
  };

  function stroke(value, color, width) {
    return DIGITS[value](
      'fill="none" stroke="' + color + '" stroke-width="' + width + '" stroke-linecap="round" stroke-linejoin="round"'
    );
  }

  const FRAME = '<rect x="1" y="1" width="198" height="278" rx="16" fill="#f7f4ef" stroke="#cfc8bd" stroke-width="2"/>';

  function face(value) {
    const bg = THEME[value].bg;
    return (
      '<svg class="card-svg" viewBox="0 0 200 280" role="img" aria-label="Carta ' + value + '">' +
      FRAME +
      '<svg x="10" y="10" width="180" height="260" viewBox="10 10 180 260">' +
      '<rect x="10" y="10" width="180" height="260" rx="6" fill="' + bg + '"/>' +
      '<g fill="' + INK + '">' + SUITS[value] + '</g>' +
      '</svg>' +
      stroke(value, INK, 44) +
      stroke(value, '#ffffff', 38) +
      stroke(value, INK, 25) +
      stroke(value, bg, 19) +
      '</svg>'
    );
  }

  function back() {
    return (
      '<svg class="card-svg" viewBox="0 0 200 280" role="img" aria-label="Carta virada">' +
      FRAME +
      '<rect x="10" y="10" width="180" height="260" rx="6" fill="#1b0c11"/>' +
      '<rect x="20" y="20" width="160" height="240" rx="4" fill="none" stroke="#c9a24a" stroke-width="2" opacity=".7"/>' +
      '<path d="M100 36 L168 140 L100 244 L32 140 Z" fill="none" stroke="#b8233c" stroke-width="5"/>' +
      '<path d="M100 76 L142 140 L100 204 L58 140 Z" fill="#b8233c"/>' +
      '<circle cx="100" cy="140" r="14" fill="#1b0c11"/>' +
      '</svg>'
    );
  }

  root.Cards = { face: face, back: back, color: (value) => THEME[value].bg };
})(typeof self !== 'undefined' ? self : this);
