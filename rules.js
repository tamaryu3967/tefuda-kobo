(function () {
  'use strict';

  const { presets, normalizePose } = TefudaHandPose;
  const beats = { rock: 'scissors', scissors: 'paper', paper: 'rock' };
  const standardIds = Object.keys(beats);
  const standardHands = {
    rock: { name: 'グー', pose: presets.fist },
    scissors: { name: 'チョキ', pose: presets.peace },
    paper: { name: 'パー', pose: presets.open },
  };
  // custom0 belongs to player 1 (or the online host), custom1 to player 2.
  const customIds = ['custom0', 'custom1'];
  const handIds = [...standardIds, ...customIds];
  const outcomes = { win: '勝ち', lose: '負け', draw: 'あいこ' };
  // What a custom hand's effect is declared against; rival is the opponent's custom hand.
  const targets = [...standardIds, 'rival'];
  const winScore = 4;

  // Finger masks (thumb → little finger) for the CPU's custom hands.
  const cpuDesigns = [
    ['いいね', [1, 0, 0, 0, 0]],
    ['ピストル', [1, 1, 0, 0, 0]],
    ['キツネ', [0, 1, 0, 0, 1]],
    ['三本指', [0, 1, 1, 1, 0]],
    ['アロハ', [1, 0, 0, 0, 1]],
    ['ひとさし', [0, 1, 0, 0, 0]],
  ].map(([name, mask]) => ({ name, pose: mask.map((up, finger) => (up ? presets.open : presets.fist)[finger]) }));

  function normalizeText(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function sameName(a, b) {
    return a.normalize('NFKC').toLowerCase() === b.normalize('NFKC').toLowerCase();
  }

  function similarPose(a, b) {
    let distance = 0;
    a.forEach((finger, index) => finger.forEach((angle, axis) => { distance += Math.abs(angle - b[index][axis]); }));
    return distance < 60;
  }

  function makeHand(input) {
    const name = normalizeText(input?.name);
    if (!name || name.length > 16) throw new Error('独自手の名前を1〜16文字で入力してください。');
    return { name, pose: normalizePose(input.pose) };
  }

  // Throws when the hand could be mistaken for a standard hand or the opponent's hand.
  function checkDistinct(hand, rival) {
    for (const id of standardIds) {
      if (sameName(hand.name, standardHands[id].name)) throw new Error('グー・チョキ・パーとは別の名前をつけてください。');
      if (similarPose(hand.pose, standardHands[id].pose)) {
        throw new Error(`${standardHands[id].name}と見分けがつかない形です。指の形を変えてください。`);
      }
    }
    if (rival && sameName(hand.name, rival.name)) throw new Error('相手の独自手とは別の名前をつけてください。');
    if (rival && similarPose(hand.pose, rival.pose)) throw new Error('相手の独自手と見分けがつかない形です。指の形を変えてください。');
  }

  function makeEffect(input) {
    const effect = {};
    for (const target of targets) {
      if (!Object.hasOwn(outcomes, input?.[target])) throw new Error('すべての相手について、勝ち・負け・あいこを選んでください。');
      effect[target] = input[target];
    }
    if (!standardIds.some(id => effect[id] === 'lose')) {
      throw new Error('独自手は、グー・チョキ・パーの少なくとも1つに負けるようにしてください。');
    }
    return effect;
  }

  function ownerOf(id) {
    return customIds.indexOf(id);
  }

  // The outcome the owner declares for their custom hand in this matchup, or null when it is not in play.
  function claimFor(owner, effect, hands) {
    const [a, b] = hands;
    if (a === b) return null;
    const id = customIds[owner];
    const other = a === id ? b : b === id ? a : null;
    if (!other) return null;
    return effect[ownerOf(other) >= 0 ? 'rival' : other];
  }

  function claimNeeded(owner, hands) {
    return hands[0] !== hands[1] && hands.includes(customIds[owner]);
  }

  // Returns the winning player (0 or 1), or null for a draw.
  function resolve(hands, claims) {
    const [a, b] = hands;
    if (a === b) return null;
    const [ownerA, ownerB] = [ownerOf(a), ownerOf(b)];
    if (ownerA < 0 && ownerB < 0) return beats[a] === b ? 0 : 1;
    if (ownerA >= 0 && ownerB >= 0) {
      // Two custom hands only decide a winner when both effects agree.
      if (claims[ownerA] === 'win' && claims[ownerB] === 'lose') return 0;
      if (claims[ownerA] === 'lose' && claims[ownerB] === 'win') return 1;
      return null;
    }
    const side = ownerA >= 0 ? 0 : 1;
    const claim = claims[Math.max(ownerA, ownerB)];
    if (claim === 'draw') return null;
    return claim === 'win' ? side : 1 - side;
  }

  function judge(hands, effects) {
    const claims = [0, 1].map(owner => claimFor(owner, effects[owner], hands));
    return { hands, claims, winner: resolve(hands, claims) };
  }

  function cpuDesign(rival, random = Math.random) {
    const options = cpuDesigns.filter(design => {
      try {
        checkDistinct(design, rival);
        return true;
      } catch {
        return false;
      }
    });
    const hand = options[Math.floor(random() * options.length)];
    const keys = Object.keys(outcomes);
    let effect;
    do {
      effect = Object.fromEntries(targets.map(target => [target, keys[Math.floor(random() * keys.length)]]));
    } while (!standardIds.some(id => effect[id] === 'lose'));
    return { hand: { ...hand }, effect };
  }

  function cpuMove(random = Math.random) {
    return handIds[Math.floor(random() * handIds.length)];
  }

  globalThis.TefudaRules = {
    beats, standardIds, standardHands, customIds, handIds, outcomes, targets, winScore, cpuDesigns,
    makeHand, checkDistinct, makeEffect, ownerOf, claimFor, claimNeeded, resolve, judge, cpuDesign, cpuMove,
  };
})();
