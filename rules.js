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
  const outcomeSign = { win: 1, draw: 0, lose: -1 };
  const roundLimit = 4;
  // How many times each player may play a custom hand (their own or the rival's) in one match.
  const customLimit = 2;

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
    if (!name || name.length > 16) throw new Error('名前を1〜16文字で入力してください。');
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

  // A custom hand loses to at least one standard hand and never wins more often than it loses.
  function makeEffect(input) {
    const table = {};
    for (const id of standardIds) {
      if (!Object.hasOwn(outcomes, input?.table?.[id])) throw new Error('グー・チョキ・パーそれぞれの結果を選んでください。');
      table[id] = input.table[id];
    }
    const count = result => standardIds.filter(id => table[id] === result).length;
    if (count('lose') === 0) throw new Error('グー・チョキ・パーのどれか1つには負けるようにしてください。');
    if (count('win') > count('lose')) throw new Error('勝ちの数は負けの数以下にしてください。');
    if (!standardIds.includes(input.as)) throw new Error('独自手どうしのときの扱いを選んでください。');
    return { table, as: input.as };
  }

  function ownerOf(id) {
    return customIds.indexOf(id);
  }

  function customUses(history, side) {
    return history.filter(({ hands }) => ownerOf(hands[side]) >= 0).length;
  }

  function canPlay(history, side, id) {
    return ownerOf(id) < 0 || customUses(history, side) < customLimit;
  }

  // What the owner declares for their custom hand in this matchup, or null when it is not in play:
  // an outcome against a standard hand, or the standard hand it counts as against the other custom hand.
  function claimFor(owner, effect, hands) {
    const side = hands.indexOf(customIds[owner]);
    if (side < 0 || hands[0] === hands[1]) return null;
    const other = hands[1 - side];
    return ownerOf(other) >= 0 ? effect.as : effect.table[other];
  }

  function claimValid(owner, hands, claim) {
    if (hands[0] === hands[1] || !hands.includes(customIds[owner])) return claim === null;
    return hands.every(id => ownerOf(id) >= 0) ? standardIds.includes(claim) : Object.hasOwn(outcomes, claim);
  }

  // Returns the winning player (0 or 1), or null for a draw.
  function resolve(hands, claims) {
    const [a, b] = hands;
    if (a === b) return { winner: null };
    const [ownerA, ownerB] = [ownerOf(a), ownerOf(b)];
    // Custom hands stand in for the standard hand their owner declared.
    const [asA, asB] = [ownerA < 0 ? a : claims[ownerA], ownerB < 0 ? b : claims[ownerB]];
    if (ownerA >= 0 && ownerB >= 0) return { winner: asA === asB ? null : beats[asA] === asB ? 0 : 1 };
    if (ownerA < 0 && ownerB < 0) return { winner: beats[a] === b ? 0 : 1 };
    const side = ownerA >= 0 ? 0 : 1;
    const sign = outcomeSign[side === 0 ? asA : asB];
    return { winner: sign === 0 ? null : sign > 0 ? side : 1 - side };
  }

  function judge(hands, effects) {
    const claims = [0, 1].map(owner => claimFor(owner, effects[owner], hands));
    return { hands, claims, ...resolve(hands, claims) };
  }

  function winsOf(history) {
    return [0, 1].map(side => history.filter(({ winner }) => winner === side).length);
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
    const pick = list => list[Math.floor(random() * list.length)];
    for (;;) {
      const table = Object.fromEntries(standardIds.map(id => [id, pick(Object.keys(outcomes))]));
      try {
        return { hand: { ...pick(options) }, effect: makeEffect({ table, as: pick(standardIds) }) };
      } catch {
        // Draw again until the effect is allowed.
      }
    }
  }

  function cpuMove(history, random = Math.random) {
    const options = handIds.filter(id => canPlay(history, 1, id));
    return options[Math.floor(random() * options.length)];
  }

  globalThis.TefudaRules = {
    beats, standardIds, standardHands, customIds, handIds, outcomes, outcomeSign, roundLimit, customLimit, cpuDesigns,
    makeHand, checkDistinct, makeEffect, ownerOf, customUses, canPlay, claimFor, claimValid, resolve, judge, winsOf,
    cpuDesign, cpuMove,
  };
})();
