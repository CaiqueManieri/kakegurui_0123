/*
 * Interface do 0123: desenha a mesa a partir do estado do motor e conduz a
 * partida (apostas, jogadas dos bots, resumo das rodadas).
 */
(function () {
  'use strict';

  const CONFIG = Engine.CONFIG;
  const ME = 0;

  // Ordem dos assentos em sentido horário: você, esquerda, topo, direita.
  const ROSTER = [
    { name: 'Você', isHuman: true, initial: 'V', color: '#e6bd55' },
    {
      name: 'Yumeko',
      initial: 'Y',
      color: '#e8475f',
      persona: { raiseEdge: 0.1, bluff: 0.22, stubborn: 0.14, slowplay: 0.1, maxRaises: 2 },
      lines: {
        raise: ['Vamos deixar isso mais emocionante!', 'Assim não tem graça. Eu aumento!', 'Quanto maior o risco, melhor!'],
        call: ['Eu pago, claro!', 'Aceito com prazer.'],
        check: ['Por enquanto, fica assim.', 'Podem seguir.'],
        fold: ['Que pena… desta vez eu saio.', 'Vou só assistir.'],
        bust: ['Ahh… que derrota deliciosa!', 'Perdi! Que emoção!'],
      },
    },
    {
      name: 'Mary',
      initial: 'M',
      color: '#f2cf6b',
      persona: { raiseEdge: 0.14, bluff: 0.07, stubborn: 0.06, slowplay: 0.15, maxRaises: 1 },
      lines: {
        raise: ['Hmpf. Aumento.', 'Vai encarar? Eu aumento.'],
        call: ['Tá, eu pago.', 'Pago. E daí?'],
        check: ['Mantenho.', 'Segue o jogo.'],
        fold: ['Tsc… tô fora.', 'Não vou cair nessa.'],
        bust: ['O quê?! Não acredito!', 'Droga!'],
      },
    },
    {
      name: 'Kirari',
      initial: 'K',
      color: '#9cc4f0',
      persona: { raiseEdge: 0.12, bluff: 0.14, stubborn: 0.09, slowplay: 0.45, maxRaises: 2 },
      lines: {
        raise: ['Que tal subir o valor?', 'Vejamos até onde vocês vão.'],
        call: ['Interessante. Eu pago.', 'Muito bem.'],
        check: ['Mantenho.', 'Continuem.'],
        fold: ['Esta rodada não me interessa.', 'Eu me retiro.'],
        bust: ['Ora… que resultado curioso.', 'Imprevisível. Gostei.'],
      },
    },
  ];

  const $ = (selector) => document.querySelector(selector);
  const fmt = (n) => n.toLocaleString('pt-BR');
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n));
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const nameOf = (id) => ROSTER[id].name;

  // Lançado dentro do fluxo quando a partida é reiniciada no meio.
  const CANCEL = { cancelled: true };

  let game = null;
  let runId = 0;
  let view = freshView();

  function freshView() {
    return {
      say: {}, // fala atual de cada bot
      tag: {}, // última ação de aposta de cada jogador
      pending: null, // o que estamos esperando do jogador humano
      reveal: false, // mostrar as mãos dos bots (fim da rodada)
      log: [],
      // Marcadores válidos só para o próximo render (disparam animações).
      justSaid: -1,
      justPlayed: false,
      // Distribuição em andamento: as mãos ficam escondidas até as cartas chegarem.
      // Fichas: `hold` segura o pagamento da rodada (id → fichas) até as fichas
      // chegarem; `potShown` e `bankAway` controlam o que a mesa mostra.
      hold: null,
      potShown: null,
      bankAway: false,
      sig: {}, // último valor desenhado de cada pilha (para animar quando muda)
      dealing: false,
      undealt: 0, // cartas que ainda estão no monte "visual", mas já saíram do motor
    };
  }

  /* ---------- fluxo da partida ---------- */

  function pause(ms) {
    const id = runId;
    const watching = game && game.phase === 'playing' && game.players[ME].folded;
    return new Promise((resolve, reject) => {
      setTimeout(() => (id === runId ? resolve() : reject(CANCEL)), watching ? ms * 0.6 : ms);
    });
  }

  function ask(type) {
    return new Promise((resolve, reject) => {
      view.pending = { type: type, resolve: resolve, reject: reject };
      render();
    });
  }

  function answer(value) {
    const pending = view.pending;
    if (!pending) return;
    view.pending = null;
    pending.resolve(value);
  }

  function newGame() {
    runId++;
    if (view.pending) view.pending.reject(CANCEL);
    game = Engine.createGame(ROSTER);
    view = freshView();
    $('#overlay').hidden = true;
    playGame().catch((err) => {
      if (err !== CANCEL) throw err;
    });
  }

  async function playGame() {
    for (let r = 0; r < CONFIG.rounds; r++) {
      await playRound();
      await showRoundResult();
    }
    showFinal();
  }

  async function playRound() {
    Engine.startRound(game);
    view.say = {};
    view.tag = {};
    view.reveal = false;
    view.hold = null;
    view.potShown = null;
    view.bankAway = false;
    view.sig.stake = -1; // a aposta inicial cai na mesa a cada rodada
    view.sig.pot = -1;
    log('Rodada ' + game.round, 'head');
    log(nameOf(game.starter) + ' começa. Aposta inicial: ' + fmt(game.stake) + '. Distribuindo as cartas…');
    await dealHands(700);
    await pause(300);

    while (game.phase === 'betting') {
      const id = game.turn;
      let action;
      if (id === ME) {
        action = await ask('bet');
      } else {
        render();
        await pause(900 + Math.random() * 700);
        action = AI.decideBet(game, id);
      }
      const ev = Engine.applyBet(game, id, action);
      reportBet(ev);
      if (game.phase === 'roundEnd') holdPayout();
      if (ev.type === 'fold') view.potShown = game.pot - ev.fee;
      render();
      if (ev.type === 'fold') {
        await flyChips(anchorOf(ev.player), $('#bank-pot .stacks'), ev.fee);
        view.potShown = null;
        render();
      }
      await pause(700);
    }

    if (game.phase === 'playing') {
      view.say = {};
      game.players.forEach((p) => (view.tag[p.id] = p.folded ? 'Desistiu' : ''));
      log('Apostas fechadas em ' + fmt(game.stake) + '.');
      render();
      await pause(400);
    }

    while (game.phase === 'playing') {
      const id = game.turn;
      let index;
      if (id === ME) {
        index = await ask('card');
      } else {
        render();
        await pause(800 + Math.random() * 600);
        index = AI.chooseCard(game, id);
      }
      const ev = Engine.playCard(game, id, index);
      view.justPlayed = true;
      if (ev.bust) {
        holdPayout();
        log(nameOf(id) + ' jogou ' + ev.value + ' e estourou: soma ' + ev.sum + '.', 'bad');
        if (id !== ME) {
          view.say[id] = pick(ROSTER[id].lines.bust);
          view.justSaid = id;
        }
      } else {
        log(nameOf(id) + ' jogou ' + ev.value + ' → soma ' + ev.sum + '.');
      }
      if (ev.redeal) {
        log('As mãos acabaram com soma ' + ev.sum + '. Novas cartas, a soma continua.', 'good');
        await dealHands(600);
        await pause(300);
      } else {
        render();
        await pause(ev.bust ? 1500 : 450);
      }
    }
  }

  /* ---------- fichas ---------- */

  // Fichas que o jogador mostra agora (descontando o pagamento ainda a caminho).
  const shown = (p) => p.chips - ((view.hold && view.hold[p.id]) || 0);

  function anchorOf(id) {
    return id === ME ? $('#seat-0 .my-chips') : $('#seat-' + id + ' .chips');
  }

  // Segura o pagamento da rodada: as fichas só mudam de dono quando chegam.
  function holdPayout() {
    const res = game.result;
    view.hold = {};
    if (!res) return;
    for (const id in res.gains) view.hold[id] = res.gains[id];
    if (res.type === 'bust') view.hold[res.loser] = -res.pay;
  }

  function flyChips(fromEl, toEl, amount) {
    if (!fromEl || !toEl || amount <= 0 || reducedMotion()) return Promise.resolve();
    const a = fromEl.getBoundingClientRect();
    const b = toEl.getBoundingClientRect();
    const ax = a.left + a.width / 2;
    const ay = a.top + a.height / 2;
    const jobs = Chips.sample(amount, 8).map((value, i) => {
      const dx = b.left + b.width / 2 - ax + (Math.random() - 0.5) * 16;
      const dy = b.top + b.height / 2 - ay + (Math.random() - 0.5) * 8;
      const el = document.createElement('i');
      el.className = 'chip fly c' + value;
      el.style.left = ax - 18 + 'px';
      el.style.top = ay - 7 + 'px';
      document.body.appendChild(el);
      const anim = el.animate(
        [
          { transform: 'translate(0px, 0px)' },
          { offset: 0.5, transform: 'translate(' + dx / 2 + 'px, ' + (dy / 2 - 34) + 'px) scale(1.15)' },
          { transform: 'translate(' + dx + 'px, ' + dy + 'px)' },
        ],
        { duration: 540, delay: i * 70, easing: 'ease-in-out', fill: 'both' }
      );
      return anim.finished.then(() => el.remove(), () => el.remove());
    });
    return Promise.all(jobs);
  }

  // Quem estourou paga na mesa; depois as fichas vão para quem ficou.
  async function payoutAnimation() {
    const res = game.result;
    if (!res || !view.hold) return;
    if (res.type === 'bust') {
      delete view.hold[res.loser];
      render();
      await flyChips(anchorOf(res.loser), $('#bank-stake .stacks'), res.pay);
      await pause(200);
    }
    view.bankAway = true;
    render();
    const winners = Object.keys(res.gains).map(Number);
    await Promise.all(winners.map((w) => flyChips($('#bank'), anchorOf(w), res.gains[w])));
    view.hold = null;
    render();
    await pause(500);
  }

  /* ---------- distribuição das cartas ---------- */

  const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // As cartas já estão nas mãos do motor; aqui só mostramos elas saindo do
  // monte, uma por vez e em volta da mesa, até o lugar de cada jogador.
  async function dealHands(lead) {
    const ids = Engine.activeFrom(game, game.starter);
    const flights = [];
    for (let k = 0; k < CONFIG.handSize; k++) {
      for (const pid of ids) flights.push({ pid: pid, slot: k });
    }

    view.dealing = true;
    view.undealt = flights.length;
    render();

    const airborne = [];
    try {
      await pause(lead);
      const fast = reducedMotion();
      const landings = [];
      for (const f of flights) {
        const done = launchCard(f, fast, airborne);
        if (done) landings.push(done);
        await pause(fast ? 0 : 130);
      }
      await Promise.all(landings);
    } finally {
      // Também roda se a partida for reiniciada no meio da distribuição.
      airborne.forEach((el) => el.remove());
      view.dealing = false;
      view.undealt = 0;
    }
    render();
  }

  function launchCard(flight, fast, airborne) {
    const slot = $('#seat-' + flight.pid + ' [data-slot="' + flight.slot + '"]');
    const source = document.querySelector('#deck .deck-card:last-child') || document.querySelector('#deck .deck-stack');
    // Mede antes de redesenhar o monte, que troca o elemento.
    const from = source ? source.getBoundingClientRect() : null;
    view.undealt -= 1;
    renderDeck();
    if (!slot) return null;

    const land = () => {
      slot.classList.remove('pre');
      if (flight.pid === ME) slot.classList.add('flip');
    };
    if (!from || fast) {
      land();
      return null;
    }

    const to = slot.getBoundingClientRect();
    const dx = to.left - from.left;
    const dy = to.top - from.top;
    const scale = to.width / from.width;
    const tilt = (flight.pid === ME ? 0 : flight.pid === 2 ? 0 : flight.pid === 1 ? -1 : 1) * 14;

    const el = document.createElement('div');
    el.className = 'flying';
    el.style.left = from.left + 'px';
    el.style.top = from.top + 'px';
    el.style.width = from.width + 'px';
    el.innerHTML = Cards.back();
    document.body.appendChild(el);
    airborne.push(el);

    const anim = el.animate(
      [
        { transform: 'translate(0px, 0px) scale(1) rotate(0deg)' },
        {
          offset: 0.55,
          transform: 'translate(' + dx * 0.55 + 'px, ' + (dy * 0.55 - 26) + 'px) scale(' + (1 + (scale - 1) * 0.55) + ') rotate(' + tilt + 'deg)',
        },
        { transform: 'translate(' + dx + 'px, ' + dy + 'px) scale(' + scale + ') rotate(0deg)' },
      ],
      { duration: 460, easing: 'cubic-bezier(0.25, 0.7, 0.3, 1)', fill: 'forwards' }
    );
    return anim.finished.then(
      () => {
        el.remove();
        land();
      },
      () => el.remove()
    );
  }

  function reportBet(ev) {
    const who = nameOf(ev.player);
    let tag;
    if (ev.type === 'raise') {
      tag = 'Aumentou para ' + fmt(ev.stake);
      log(who + ' aumentou a aposta para ' + fmt(ev.stake) + '.', 'good');
    } else if (ev.type === 'call') {
      tag = 'Pagou ' + fmt(ev.stake);
      log(who + ' pagou ' + fmt(ev.stake) + '.');
    } else if (ev.type === 'check') {
      tag = 'Manteve';
      log(who + ' manteve a aposta.');
    } else {
      tag = 'Desistiu';
      log(who + ' desistiu e deixou ' + fmt(ev.fee) + ' no pote.', 'bad');
    }
    view.tag[ev.player] = tag;
    if (ev.player !== ME) {
      view.say[ev.player] = pick(ROSTER[ev.player].lines[ev.type]);
      view.justSaid = ev.player;
    }
  }

  function log(text, kind) {
    view.log.push({ text: text, kind: kind || '' });
    if (view.log.length > 120) view.log.shift();
  }

  /* ---------- desenho ---------- */

  function render() {
    if (!game) return;
    renderTop();
    for (const p of game.players) {
      $('#seat-' + p.id).innerHTML = p.id === ME ? meHTML(p) : botHTML(p);
    }
    renderCenter();
    renderSidebar();
    view.justSaid = -1;
    view.justPlayed = false;
  }

  function renderTop() {
    $('#stat-round').textContent = game.round ? game.round + ' / ' + CONFIG.rounds : '–';
    $('#stat-stake').textContent = game.round ? fmt(game.stake) : '–';
    $('#stat-pot-wrap').hidden = game.pot === 0;
    $('#stat-pot').textContent = fmt(game.pot);
  }

  function whoHTML(p) {
    const meta = ROSTER[p.id];
    const starts = game.phase !== 'idle' && game.starter === p.id;
    return (
      '<div class="who">' +
      '<span class="avatar">' + meta.initial + '</span>' +
      '<div><div class="name">' + meta.name + (starts ? '<span class="badge">começa</span>' : '') + '</div>' +
      '<div class="chips">' + fmt(shown(p)) + ' fichas</div></div>' +
      '</div>'
    );
  }

  function botHTML(p) {
    const meta = ROSTER[p.id];
    const turn = game.turn === p.id && !view.dealing;
    const cards = p.hand
      .map(
        (v, i) =>
          '<span class="mini' + (view.dealing ? ' pre' : '') + '" data-slot="' + i + '">' +
          (view.reveal ? Cards.face(v) : Cards.back()) + '</span>'
      )
      .join('');
    const bubble = view.say[p.id]
      ? '<div class="bubble' + (view.justSaid === p.id ? ' pop' : '') + '">' + view.say[p.id] + '</div>'
      : '';
    const tag = turn ? '<span class="dots">Pensando</span>' : view.tag[p.id] || '';
    return (
      '<div class="bot' + (turn ? ' is-turn' : '') + (p.folded ? ' is-folded' : '') + '" style="--pc:' + meta.color + '">' +
      bubble +
      whoHTML(p) +
      '<div class="minis">' + cards + '</div>' +
      '<div class="tag">' + tag + '</div>' +
      '</div>'
    );
  }

  function meHTML(p) {
    const choosing = !!view.pending && view.pending.type === 'card';
    const turn = game.turn === ME && !view.dealing;
    const cards = p.hand
      .map((v, i) => {
        const danger = game.phase === 'playing' && !p.folded && game.sum + v >= CONFIG.limit;
        const classes = 'card' + (choosing ? ' playable' : '') + (danger ? ' danger' : '') + (view.dealing ? ' pre' : '');
        return (
          '<button type="button" class="' + classes + '" data-card="' + i + '" data-slot="' + i + '" style="--i:' + i + '"' +
          (choosing ? '' : ' disabled') + ' aria-label="Jogar carta ' + v + '">' +
          Cards.face(v) +
          (danger ? '<span class="warn">estoura</span>' : '') +
          '</button>'
        );
      })
      .join('');
    return (
      '<div class="me' + (turn ? ' is-turn' : '') + (p.folded ? ' is-folded' : '') + '" style="--pc:' + ROSTER[ME].color + '">' +
      '<div class="me-info">' + whoHTML(p) + '<div class="tag">' + (view.tag[ME] || '') + '</div>' +
      '<div class="my-chips">' + stacksHTML('me', shown(p)) + '</div></div>' +
      '<div class="hand">' + cards + '</div>' +
      '<div class="actions">' + actionsHTML(p) + '</div>' +
      '</div>'
    );
  }

  function actionsHTML(p) {
    if (view.pending && view.pending.type === 'bet') {
      const o = Engine.betOptions(game);
      const raises = o.raiseTargets
        .map((t) => '<button type="button" class="btn gold" data-bet="raise" data-to="' + t + '">' + fmt(t) + '</button>')
        .join('');
      return (
        '<button type="button" class="btn primary" data-bet="call">' +
        (o.facing ? 'Pagar ' : 'Manter em ') + fmt(o.stake) + '</button>' +
        (raises ? '<div class="raise-row"><span>Aumentar para</span>' + raises + '</div>' : '') +
        '<button type="button" class="btn ghost" data-bet="fold">Desistir (−' + fmt(o.foldCost) + ')</button>'
      );
    }
    return '<p class="hint">' + hintText(p) + '</p>';
  }

  function hintText(p) {
    if (view.dealing) return 'Distribuindo as cartas…';
    if (game.phase === 'betting') {
      return p.folded ? 'Você desistiu desta rodada.' : 'Apostas: aguardando ' + nameOf(game.turn) + '…';
    }
    if (game.phase === 'playing') {
      if (p.folded) return 'Você desistiu desta rodada. Acompanhe a mesa.';
      if (view.pending && view.pending.type === 'card') {
        const safe = p.hand.some((v) => game.sum + v < CONFIG.limit);
        return safe ? '<strong>Sua vez.</strong> Escolha uma carta.' : '<strong>Sem saída.</strong> Qualquer carta estoura.';
      }
      return 'Vez de ' + nameOf(game.turn) + '…';
    }
    return '';
  }

  // Pilhas de fichas; só anima quando o valor mudou desde o último desenho.
  function stacksHTML(key, amount) {
    const fresh = view.sig[key] !== amount;
    view.sig[key] = amount;
    return '<div class="stacks' + (fresh ? ' fresh' : '') + (amount ? '' : ' empty') + '">' + Chips.pile(amount) + '</div>';
  }

  function renderBank() {
    const stake = game.round ? game.stake : 0;
    const pot = view.potShown !== null ? view.potShown : game.pot;
    const pile = (key, amount, label) =>
      '<div class="bank-pile" id="bank-' + key + '">' + stacksHTML(key, amount) +
      '<div class="bank-label">' + label + '<b>' + fmt(amount) + '</b></div></div>';
    $('#bank').className = 'bank' + (view.bankAway ? ' away' : '');
    $('#bank').innerHTML = pile('stake', stake, 'Aposta') + pile('pot', pot, 'Pote');
  }

  function renderDeck() {
    const count = game.deck.length + view.undealt;
    const layers = Math.min(5, Math.ceil(count / 8));
    let stack = '';
    for (let i = 0; i < layers; i++) stack += '<span class="deck-card" style="--n:' + i + '">' + Cards.back() + '</span>';
    $('#deck').className = 'deck' + (view.dealing ? ' dealing' : '');
    $('#deck').innerHTML =
      '<div class="deck-stack' + (layers ? '' : ' empty') + '">' + stack + '</div>' +
      '<div class="deck-count"><b>' + count + '</b>no monte</div>';
  }

  function renderCenter() {
    renderDeck();
    renderBank();
    let banner = '';
    if (view.dealing) banner = 'Distribuindo as cartas';
    else if (game.phase === 'betting') banner = 'Apostas · ' + (game.turn === ME ? 'sua vez' : 'vez de ' + nameOf(game.turn));
    else if (game.phase === 'playing') banner = game.turn === ME ? 'Sua vez' : 'Vez de ' + nameOf(game.turn);
    else if (game.result && game.result.type === 'bust') banner = nameOf(game.result.loser) + ' estourou';
    else if (game.result) banner = 'Todos desistiram';
    $('#banner').textContent = banner;

    const level = game.sum >= CONFIG.limit ? 'bust' : game.sum >= 8 ? 'hot' : game.sum >= 6 ? 'warm' : '';
    $('#sum-box').className = 'sum-box ' + level;
    $('#sum-value').textContent = game.sum;
    let pips = '';
    for (let i = 0; i < CONFIG.limit; i++) pips += '<i class="' + (i < game.sum ? 'on' : '') + '"></i>';
    $('#pips').innerHTML = pips;

    const last = game.table.length - 1;
    $('#pile').innerHTML = game.table.length
      ? game.table
          .map((t, i) => {
            const meta = ROSTER[t.player];
            return (
              '<div class="played' + (i === last && view.justPlayed ? ' enter' : '') + '" style="--pc:' + meta.color + '" title="' + meta.name + ' jogou ' + t.value + '">' +
              Cards.face(t.value) +
              '<span class="owner">' + meta.initial + '</span></div>'
            );
          })
          .join('')
      : '<span class="pile-empty">Nenhuma carta na mesa</span>';
  }

  function renderSidebar() {
    $('#counter').innerHTML = CONFIG.values
      .slice()
      .reverse()
      .map((v) => {
        const played = game.table.filter((t) => t.value === v).length;
        const mine = view.dealing ? 0 : game.players[ME].hand.filter((x) => x === v).length;
        return (
          '<div class="count"><span class="mini-card">' + Cards.face(v) + '</span>' +
          '<b>' + (CONFIG.copies - played - mine) + '</b><span>não vistas</span>' +
          '<em>' + played + ' na mesa</em></div>'
        );
      })
      .join('');

    const list = $('#log');
    list.innerHTML = view.log.map((entry) => '<li class="' + entry.kind + '">' + entry.text + '</li>').join('');
    list.scrollTop = list.scrollHeight;
  }

  /* ---------- telas ---------- */

  function openOverlay(html) {
    const overlay = $('#overlay');
    overlay.innerHTML = html;
    overlay.hidden = false;
    const button = overlay.querySelector('.btn.primary');
    if (button) button.focus();
  }

  function scoreRow(p, note, amount) {
    const cls = amount > 0 ? 'plus' : amount < 0 ? 'minus' : 'zero';
    return (
      '<tr style="--pc:' + ROSTER[p.id].color + '">' +
      '<td><span class="avatar small">' + ROSTER[p.id].initial + '</span>' + p.name + '</td>' +
      '<td class="note">' + note + '</td>' +
      '<td class="num ' + cls + '">' + signed(amount) + '</td>' +
      '<td class="num">' + fmt(p.chips) + '</td></tr>'
    );
  }

  async function showRoundResult() {
    const res = game.result;
    view.reveal = true;
    render();
    await payoutAnimation();

    let title;
    let sub;
    if (res.type === 'bust') {
      const lost = res.loser === ME;
      title = lost ? 'Você estourou!' : nameOf(res.loser) + ' estourou!';
      sub =
        'A soma chegou a ' + game.sum + '. ' + (lost ? 'Você pagou ' : nameOf(res.loser) + ' pagou ') + fmt(res.pay) + ' fichas' +
        (res.pot ? ', e o pote de ' + fmt(res.pot) + ' também foi dividido' : '') + ' entre quem ficou na rodada.';
      log((lost ? 'Você pagou ' : nameOf(res.loser) + ' pagou ') + fmt(res.pay) + ' fichas.', 'bad');
    } else {
      title = 'Todos desistiram';
      sub = (res.winner === ME ? 'Você levou' : nameOf(res.winner) + ' levou') + ' o pote de ' + fmt(res.pot) + ' fichas sem jogar.';
      log(sub, 'good');
    }

    const rows = game.players
      .map((p) => scoreRow(p, p.id === res.loser ? 'estourou' : p.folded ? 'desistiu' : '', game.roundDelta[p.id]))
      .join('');
    openOverlay(
      '<div class="modal">' +
      '<div class="kicker">Rodada ' + game.round + ' de ' + CONFIG.rounds + '</div>' +
      '<h2>' + title + '</h2><p class="sub">' + sub + '</p>' +
      '<table class="score"><thead><tr><th>Jogador</th><th></th><th class="num">Rodada</th><th class="num">Fichas</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table>' +
      '<button type="button" class="btn primary" data-action="next">' +
      (Engine.isLastRound(game) ? 'Ver resultado final' : 'Próxima rodada') + '</button>' +
      '</div>'
    );
    await ask('next');
    $('#overlay').hidden = true;
  }

  function showFinal() {
    const ranking = game.players.slice().sort((a, b) => b.chips - a.chips || a.id - b.id);
    const leaders = ranking.filter((p) => p.chips === ranking[0].chips);
    let title;
    if (leaders.length > 1) title = 'Empate na liderança';
    else if (leaders[0].id === ME) title = 'Você venceu a partida!';
    else title = leaders[0].name + ' venceu a partida';

    const me = game.players[ME];
    const net = me.chips - CONFIG.startChips;
    const sub = net === 0
      ? 'Você terminou como começou: ' + fmt(me.chips) + ' fichas.'
      : 'Você terminou com ' + fmt(me.chips) + ' fichas (' + signed(net) + ').';
    const rows = ranking
      .map((p, i) => scoreRow(p, i + 1 + 'º lugar', p.chips - CONFIG.startChips))
      .join('');
    log(title + '.', 'head');
    render();
    openOverlay(
      '<div class="modal">' +
      '<div class="kicker">Fim de jogo</div>' +
      '<h2>' + title + '</h2><p class="sub">' + sub + '</p>' +
      '<table class="score"><thead><tr><th>Jogador</th><th></th><th class="num">Saldo</th><th class="num">Fichas</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table>' +
      '<button type="button" class="btn primary" data-action="start">Jogar de novo</button>' +
      '</div>'
    );
  }

  function showIntro() {
    const fan = [3, 2, 1, 0].map((v) => '<span>' + Cards.face(v) + '</span>').join('');
    openOverlay(
      '<div class="modal intro">' +
      '<div class="fan">' + fan + '</div>' +
      '<div class="kicker">Kakegurui · Nim Zero</div>' +
      '<h1>0123</h1>' +
      '<p class="sub">Jogue suas cartas, some os valores e não seja você a chegar ao 10. ' +
      'Três rodadas contra Yumeko, Mary e Kirari.</p>' +
      '<div class="intro-actions">' +
      '<button type="button" class="btn primary" data-action="start">Começar partida</button>' +
      '<button type="button" class="btn" data-action="rules">Como jogar</button>' +
      '</div></div>'
    );
  }

  function showRules() {
    const rules = $('#rules');
    rules.innerHTML =
      '<div class="modal rules">' +
      '<div class="kicker">Regras</div><h2>Como jogar</h2>' +
      '<ul>' +
      '<li>O baralho tem 40 cartas: dez de cada número (0, 1, 2 e 3). Cada jogador recebe 4.</li>' +
      '<li>Na sua vez, jogue uma carta. O valor dela entra na soma da mesa.</li>' +
      '<li>O 0 não muda a soma, mas conta como jogada: o problema passa para o próximo.</li>' +
      '<li><strong>Quem fizer a soma chegar a ' + CONFIG.limit + ' ou mais perde a rodada.</strong></li>' +
      '<li>Se todas as mãos acabarem antes disso, cada um recebe mais 4 cartas e a soma continua.</li>' +
      '<li>São ' + CONFIG.rounds + ' rodadas. Vence quem terminar com mais fichas.</li>' +
      '</ul>' +
      '<h3>Apostas</h3>' +
      '<ul>' +
      '<li>Todos começam com ' + fmt(CONFIG.startChips) + ' fichas, e cada rodada começa valendo ' + fmt(CONFIG.baseStake) + '.</li>' +
      '<li>Depois de ver a mão, cada jogador pode manter, aumentar (até ' + fmt(CONFIG.maxStake) + ') ou desistir. ' +
      'Se alguém aumenta, os outros precisam pagar, aumentar de novo ou desistir.</li>' +
      '<li>Quem desiste sai da rodada e deixa no pote metade da última aposta que tinha aceitado.</li>' +
      '<li>Quem estoura paga a aposta. Esse valor e o pote são divididos entre quem continuou na rodada.</li>' +
      '<li>Se só sobrar um jogador, ele leva o pote sem jogar.</li>' +
      '</ul>' +
      '<button type="button" class="btn primary" data-action="close">Entendi</button>' +
      '</div>';
    rules.hidden = false;
    rules.querySelector('.btn').focus();
  }

  /* ---------- eventos ---------- */

  $('#seat-0').addEventListener('click', (e) => {
    if (!view.pending) return;
    const card = e.target.closest('[data-card]');
    if (card && view.pending.type === 'card') {
      answer(Number(card.dataset.card));
      return;
    }
    const bet = e.target.closest('[data-bet]');
    if (bet && view.pending.type === 'bet') {
      const type = bet.dataset.bet;
      answer(type === 'raise' ? { type: type, to: Number(bet.dataset.to) } : { type: type });
    }
  });

  $('#overlay').addEventListener('click', (e) => {
    const button = e.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'start') newGame();
    else if (action === 'rules') showRules();
    else if (action === 'next' && view.pending && view.pending.type === 'next') answer();
  });

  $('#rules').addEventListener('click', (e) => {
    if (e.target === e.currentTarget || e.target.closest('[data-action="close"]')) $('#rules').hidden = true;
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $('#rules').hidden = true;
  });

  $('#btn-rules').addEventListener('click', showRules);
  $('#btn-restart').addEventListener('click', newGame);

  showIntro();
})();
