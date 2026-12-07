/*
 * Bots do 0123. Usam só informação pública (cartas na mesa, tamanho das mãos)
 * mais a própria mão, e decidem simulando o resto da rodada várias vezes.
 */
(function (root, factory) {
  var isNode = typeof module === 'object' && module.exports;
  var api = factory(isNode ? require('./engine.js') : root.Engine);
  if (isNode) module.exports = api;
  else root.AI = api;
})(typeof self !== 'undefined' ? self : this, function (Engine) {
  'use strict';

  const CONFIG = Engine.CONFIG;

  // raiseEdge: vantagem mínima para aumentar; bluff: chance de aumentar com mão
  // ruim; stubborn: quanto insiste antes de desistir; slowplay: chance de
  // esconder uma mão boa.
  const DEFAULT_PERSONA = { raiseEdge: 0.13, bluff: 0.1, stubborn: 0.08, slowplay: 0.2, maxRaises: 1 };

  // Cartas que o jogador `id` ainda não viu: mãos alheias, desistentes e baralho.
  function unseenPool(state, id) {
    const counts = CONFIG.values.map(() => CONFIG.copies);
    for (const v of state.players[id].hand) counts[v]--;
    for (const t of state.table) counts[t.value]--;
    const pool = [];
    counts.forEach((count, v) => {
      for (let k = 0; k < count; k++) pool.push(v);
    });
    return pool;
  }

  function shuffle(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
  }

  // Jogada "padrão" usada nas simulações: quase sempre a maior carta segura,
  // guardando zeros e cartas baixas para o fim.
  function rolloutPick(hand, sum, rng) {
    let best = -1;
    let safe = 0;
    for (let i = 0; i < hand.length; i++) {
      if (sum + hand[i] < CONFIG.limit) {
        safe++;
        if (best === -1 || hand[i] > hand[best]) best = i;
      }
    }
    if (safe === 0) return 0;
    if (rng() < 0.8) return best;
    let k = Math.floor(rng() * safe);
    for (let i = 0; i < hand.length; i++) {
      if (sum + hand[i] < CONFIG.limit && k-- === 0) return i;
    }
    return best;
  }

  // Devolve o índice (em `hands`) de quem estoura, ou -1 se as cartas acabarem.
  function rollout(hands, sum, idx, deck, rng) {
    const n = hands.length;
    for (let guard = 0; guard < 400; guard++) {
      if (hands[idx].length === 0) {
        if (deck.length < n * CONFIG.handSize) return -1;
        for (let k = 0; k < n; k++) hands[k] = deck.splice(0, CONFIG.handSize);
      }
      const hand = hands[idx];
      const value = hand.splice(rolloutPick(hand, sum, rng), 1)[0];
      sum += value;
      if (sum >= CONFIG.limit) return idx;
      idx = (idx + 1) % n;
    }
    return -1;
  }

  // Sorteia mãos plausíveis para os adversários. `myHand` substitui a mão real
  // do jogador `id` (usado para testar "e se eu jogar esta carta?").
  function sampleDeal(state, id, order, pool, myHand, rng) {
    shuffle(pool, rng);
    let k = 0;
    const hands = order.map((pid) => {
      if (pid === id) return myHand.slice();
      const size = state.players[pid].hand.length;
      const hand = pool.slice(k, k + size);
      k += size;
      return hand;
    });
    const foldedCards = state.players.filter((p) => p.folded).length * CONFIG.handSize;
    return { hands: hands, deck: pool.slice(k + foldedCards) };
  }

  // Chance de o jogador `id` perder a rodada, estimada antes da primeira carta.
  function estimateRoundLoss(state, id, rng, sims) {
    rng = rng || Math.random;
    sims = sims || 500;
    const order = Engine.activeFrom(state, state.starter);
    const me = order.indexOf(id);
    const pool = unseenPool(state, id);
    let losses = 0;
    for (let s = 0; s < sims; s++) {
      const deal = sampleDeal(state, id, order, pool, state.players[id].hand, rng);
      if (rollout(deal.hands, state.sum, 0, deal.deck, rng) === me) losses++;
    }
    return losses / sims;
  }

  // Escolhe a carta com menor chance de derrota; no empate, descarta a maior.
  function chooseCard(state, id, rng, sims) {
    rng = rng || Math.random;
    sims = sims || 400;
    const hand = state.players[id].hand;
    const order = Engine.activeFrom(state, id);
    const pool = unseenPool(state, id);
    const tried = {};
    let best = null;

    hand.forEach((value, index) => {
      if (tried[value]) return;
      tried[value] = true;
      let risk = 1;
      if (state.sum + value < CONFIG.limit) {
        const rest = hand.slice();
        rest.splice(index, 1);
        let losses = 0;
        for (let s = 0; s < sims; s++) {
          const deal = sampleDeal(state, id, order, pool, rest, rng);
          if (rollout(deal.hands, state.sum + value, 1 % order.length, deal.deck, rng) === 0) losses++;
        }
        risk = losses / sims;
      }
      const tie = best && Math.abs(risk - best.risk) <= 0.015;
      if (!best || (tie ? value > best.value : risk < best.risk)) {
        best = { index: index, value: value, risk: risk };
      }
    });
    return best.index;
  }

  function decideBet(state, id, rng) {
    rng = rng || Math.random;
    const p = state.players[id];
    const persona = p.persona || DEFAULT_PERSONA;
    const opts = Engine.betOptions(state);
    const n = Engine.activeFrom(state, state.starter).length;

    // Aumentos dos outros sugerem mãos fortes do lado de lá.
    const pressure = 0.03 * (state.raiseCount - p.raises);
    const pLose = Math.min(0.95, estimateRoundLoss(state, id, rng) + pressure);
    const edge = 1 / n - pLose;
    const stayValue = (-pLose + (1 - pLose) / (n - 1)) * state.stake;

    if (stayValue < -opts.foldCost - persona.stubborn * state.stake) return { type: 'fold' };

    const targets = opts.raiseTargets;
    if (targets.length > 0 && p.raises < persona.maxRaises) {
      // Tamanho do aumento: `weights` é a chance acumulada de cada degrau.
      const sized = (weights) => {
        const r = rng();
        const step = r < weights[0] ? 0 : r < weights[1] ? 1 : 2;
        return targets[Math.min(step, targets.length - 1)];
      };
      const value = () => sized(edge > 0.18 ? [0.3, 0.75] : [0.7, 1]);
      if (opts.facing) {
        if (edge > persona.raiseEdge + 0.08 && rng() < 0.35) return { type: 'raise', to: value() };
      } else {
        if (edge > persona.raiseEdge && rng() > persona.slowplay) return { type: 'raise', to: value() };
        if (edge < 0 && rng() < persona.bluff) return { type: 'raise', to: sized([0.5, 0.85]), bluff: true };
      }
    }
    return { type: 'call' };
  }

  return {
    chooseCard: chooseCard,
    decideBet: decideBet,
    estimateRoundLoss: estimateRoundLoss,
  };
});
