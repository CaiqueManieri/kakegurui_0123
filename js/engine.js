/*
 * Motor de regras do 0123 (Nim Zero). Não toca no DOM: só recebe ações e
 * atualiza o estado, para poder ser testado fora do navegador.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Todas as apostas são múltiplos de 60, então a divisão entre 1, 2 ou 3
  // ganhadores e a taxa de desistência (metade) sempre dão valores inteiros.
  // O teto de 360 garante que ninguém zera as fichas em 3 rodadas.
  const CONFIG = Object.freeze({
    values: [0, 1, 2, 3],
    copies: 10,
    handSize: 4,
    limit: 10,
    rounds: 3,
    startChips: 1200,
    baseStake: 60,
    maxStake: 360,
    raiseSteps: [60, 120, 240],
  });

  function shuffle(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function buildDeck() {
    const deck = [];
    for (const v of CONFIG.values) {
      for (let k = 0; k < CONFIG.copies; k++) deck.push(v);
    }
    return deck;
  }

  function createGame(playerDefs, rng) {
    rng = rng || Math.random;
    return {
      rng: rng,
      players: playerDefs.map((def, id) => ({
        id: id,
        name: def.name,
        isHuman: !!def.isHuman,
        persona: def.persona || null,
        chips: CONFIG.startChips,
        hand: [],
        folded: false,
        accepted: 0,
        raises: 0,
      })),
      round: 0,
      firstStarter: Math.floor(rng() * playerDefs.length),
      starter: 0,
      phase: 'idle', // idle | betting | playing | roundEnd
      deck: [],
      table: [],
      sum: 0,
      stake: 0,
      pot: 0,
      deals: 0,
      raiseCount: 0,
      turn: -1,
      toAct: [],
      roundDelta: playerDefs.map(() => 0),
      result: null,
    };
  }

  // Jogadores ainda na rodada, em ordem de mesa, começando por `start`.
  function activeFrom(state, start) {
    const n = state.players.length;
    const out = [];
    for (let k = 0; k < n; k++) {
      const p = state.players[(start + k) % n];
      if (!p.folded) out.push(p.id);
    }
    return out;
  }

  function nextActive(state, id) {
    return activeFrom(state, (id + 1) % state.players.length)[0];
  }

  function move(state, id, amount) {
    state.players[id].chips += amount;
    state.roundDelta[id] += amount;
  }

  function split(total, ids) {
    const gains = {};
    const base = Math.floor(total / ids.length);
    let rest = total - base * ids.length;
    for (const id of ids) {
      gains[id] = base + (rest > 0 ? 1 : 0);
      if (rest > 0) rest--;
    }
    return gains;
  }

  function deal(state) {
    const ids = activeFrom(state, state.starter);
    const needed = ids.length * CONFIG.handSize;
    if (state.deck.length < needed) {
      // Não acontece com 40 cartas (a soma passa de 10 antes), mas evita travar.
      state.deck = state.deck.concat(shuffle(state.table.map((t) => t.value), state.rng));
    }
    state.deals += 1;
    for (const id of ids) {
      state.players[id].hand = state.deck.splice(0, CONFIG.handSize).sort((a, b) => a - b);
    }
  }

  function startRound(state) {
    const n = state.players.length;
    state.round += 1;
    state.starter = (state.firstStarter + state.round - 1) % n;
    state.deck = shuffle(buildDeck(), state.rng);
    state.table = [];
    state.sum = 0;
    state.stake = CONFIG.baseStake;
    state.pot = 0;
    state.deals = 0;
    state.raiseCount = 0;
    state.result = null;
    state.roundDelta = state.players.map(() => 0);
    for (const p of state.players) {
      p.folded = false;
      p.accepted = CONFIG.baseStake;
      p.raises = 0;
      p.hand = [];
    }
    deal(state);
    state.phase = 'betting';
    state.toAct = activeFrom(state, state.starter);
    state.turn = state.toAct[0];
  }

  function betOptions(state) {
    const p = state.players[state.turn];
    return {
      player: p.id,
      stake: state.stake,
      accepted: p.accepted,
      facing: state.stake > p.accepted,
      raiseTargets: CONFIG.raiseSteps
        .map((step) => state.stake + step)
        .filter((target) => target <= CONFIG.maxStake),
      foldCost: p.accepted / 2,
    };
  }

  // action: { type: 'call' } | { type: 'raise', to } | { type: 'fold' }
  function applyBet(state, id, action) {
    if (state.phase !== 'betting' || state.turn !== id) throw new Error('Aposta fora de hora');
    const p = state.players[id];
    const opts = betOptions(state);
    const event = { player: id, type: action.type, stake: state.stake, fee: 0 };

    if (action.type === 'call') {
      event.type = opts.facing ? 'call' : 'check';
      p.accepted = state.stake;
      state.toAct = state.toAct.filter((x) => x !== id);
    } else if (action.type === 'raise') {
      if (opts.raiseTargets.indexOf(action.to) === -1) throw new Error('Aumento inválido');
      state.stake = action.to;
      p.accepted = action.to;
      p.raises += 1;
      state.raiseCount += 1;
      event.stake = action.to;
      state.toAct = activeFrom(state, id).filter((x) => x !== id);
    } else if (action.type === 'fold') {
      event.fee = opts.foldCost;
      move(state, id, -event.fee);
      state.pot += event.fee;
      p.folded = true;
      state.toAct = state.toAct.filter((x) => x !== id);
    } else {
      throw new Error('Ação desconhecida: ' + action.type);
    }

    const active = activeFrom(state, state.starter);
    if (active.length === 1) {
      const winner = active[0];
      const gains = {};
      gains[winner] = state.pot;
      move(state, winner, state.pot);
      state.result = { type: 'walkover', winner: winner, loser: -1, pay: 0, pot: state.pot, gains: gains };
      state.phase = 'roundEnd';
      state.turn = -1;
    } else if (state.toAct.length === 0) {
      state.phase = 'playing';
      state.turn = active[0];
    } else {
      state.turn = state.toAct[0];
    }
    return event;
  }

  function playCard(state, id, handIndex) {
    if (state.phase !== 'playing' || state.turn !== id) throw new Error('Jogada fora de hora');
    const p = state.players[id];
    if (handIndex < 0 || handIndex >= p.hand.length) throw new Error('Carta inválida');

    const value = p.hand.splice(handIndex, 1)[0];
    state.sum += value;
    state.table.push({ player: id, value: value, sum: state.sum });
    const event = { player: id, value: value, sum: state.sum, bust: false, redeal: false };

    if (state.sum >= CONFIG.limit) {
      const pay = Math.min(state.stake, p.chips);
      const winners = activeFrom(state, id).filter((x) => x !== id);
      const gains = split(pay + state.pot, winners);
      move(state, id, -pay);
      for (const w of winners) move(state, w, gains[w]);
      state.result = { type: 'bust', loser: id, winner: -1, pay: pay, pot: state.pot, gains: gains };
      state.phase = 'roundEnd';
      state.turn = -1;
      event.bust = true;
      return event;
    }

    state.turn = nextActive(state, id);
    // Todos jogam uma carta por volta, então as mãos acabam juntas. Se a soma
    // ainda não chegou ao limite, distribui de novo e a soma continua.
    if (activeFrom(state, state.starter).every((x) => state.players[x].hand.length === 0)) {
      deal(state);
      event.redeal = true;
    }
    return event;
  }

  function isLastRound(state) {
    return state.round >= CONFIG.rounds;
  }

  return {
    CONFIG: CONFIG,
    createGame: createGame,
    startRound: startRound,
    betOptions: betOptions,
    applyBet: applyBet,
    playCard: playCard,
    activeFrom: activeFrom,
    isLastRound: isLastRound,
  };
});
