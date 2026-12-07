/*
 * Fichas: transforma um valor em pilhas de fichas (HTML) e sorteia quais
 * fichas voam nas animações de pagamento.
 */
(function (root) {
  'use strict';

  // Do maior para o menor. Dividir o pote entre dois jogadores pode dar
  // múltiplos de 5, por isso existe a ficha de 5.
  const DENOMS = [200, 100, 50, 10, 5];
  const MAX_SHOWN = 14; // fichas desenhadas por pilha; o resto fica no "×N"

  function breakdown(amount) {
    const out = [];
    let rest = Math.max(0, Math.round(amount));
    for (const value of DENOMS) {
      const count = Math.floor(rest / value);
      rest -= count * value;
      if (count > 0) out.push({ value: value, count: count });
    }
    return out;
  }

  function stack(part) {
    const shown = Math.min(part.count, MAX_SHOWN);
    let chips = '';
    for (let k = 0; k < shown; k++) chips += '<i class="chip c' + part.value + '" style="--k:' + k + '"></i>';
    return (
      '<div class="stack" title="' + part.count + ' × ' + part.value + '">' +
      '<div class="stack-chips" style="--n:' + shown + '">' + chips + '</div>' +
      '<span class="stack-label">' + part.value + (part.count > 1 ? ' <b>×' + part.count + '</b>' : '') + '</span>' +
      '</div>'
    );
  }

  function pile(amount) {
    return breakdown(amount).map(stack).join('');
  }

  // No máximo `max` valores de ficha para animar, espalhados entre as pilhas.
  function sample(amount, max) {
    const flat = [];
    for (const part of breakdown(amount)) {
      for (let k = 0; k < part.count; k++) flat.push(part.value);
    }
    if (flat.length <= max) return flat;
    const out = [];
    for (let i = 0; i < max; i++) out.push(flat[Math.floor((i * flat.length) / max)]);
    return out;
  }

  root.Chips = { DENOMS: DENOMS, breakdown: breakdown, pile: pile, sample: sample };
})(typeof self !== 'undefined' ? self : this);
