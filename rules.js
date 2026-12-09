(function () {
  'use strict';

  const types = {
    rock: { label: 'グー', beats: 'scissors' },
    scissors: { label: 'チョキ', beats: 'paper' },
    paper: { label: 'パー', beats: 'rock' },
  };
  const typeIds = Object.keys(types);
  const previousTypes = { fire: 'rock', leaf: 'scissors', water: 'paper' };
  const { presets, normalizePose } = TefudaHandPose;
  const defaultCards = [
    { id: 'rock', name: 'グー', gesture: '', primary: 'rock', alternate: 'paper', pose: presets.fist },
    { id: 'scissors', name: 'チョキ', gesture: '', primary: 'scissors', alternate: 'rock', pose: presets.peace },
    { id: 'paper', name: 'パー', gesture: '', primary: 'paper', alternate: 'scissors', pose: presets.open },
  ];
  const cardLimit = 12;
  const winScore = 3;

  function normalizeText(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function makeCard(input, cards) {
    const name = normalizeText(input.name);
    const gesture = normalizeText(input.gesture);
    if (!name || name.length > 16) throw new Error('手の名前を1〜16文字で入力してください。');
    if (gesture.length > 60) throw new Error('手のメモは60文字以内で入力してください。');
    if (cards.some(card => card.name.normalize('NFKC').toLowerCase() === name.normalize('NFKC').toLowerCase())) {
      throw new Error('同じ名前の手があるので、別の名前をつけてください。');
    }
    if (!typeIds.includes(input.primary) || !typeIds.includes(input.alternate) || input.primary === input.alternate) {
      throw new Error('通常と変化後の判定には、別々の手を選んでください。');
    }
    return { id: input.id, name, gesture, primary: input.primary, alternate: input.alternate, pose: normalizePose(input.pose) };
  }

  function readCards(json) {
    const rows = JSON.parse(json);
    const cards = [];
    if (!Array.isArray(rows)) return cards;
    for (const row of rows) {
      if (cards.length >= cardLimit) break;
      if (!row || typeof row.id !== 'string' || !/^custom-[a-z0-9-]+$/.test(row.id)) continue;
      if (cards.some(card => card.id === row.id)) continue;
      try {
        const primary = previousTypes[row.primary] ?? row.primary;
        const alternate = previousTypes[row.alternate] ?? row.alternate;
        cards.push(makeCard({ ...row, primary, alternate }, cards));
      } catch {
        continue;
      }
    }
    return cards;
  }

  function chooseCpu(canChange, scores, random = Math.random) {
    const card = defaultCards[Math.floor(random() * defaultCards.length)];
    const decisive = scores.some(score => score === winScore - 1);
    return { card, change: canChange && random() < (decisive ? 0.60 : 0.24) };
  }

  function resolve(choices) {
    const effective = choices.map(({ card, change }) => change ? card.alternate : card.primary);
    const [left, right] = effective;
    const winner = left === right ? null : Number(types[left].beats !== right);
    return { choices, effective, winner };
  }

  globalThis.TefudaRules = { types, typeIds, defaultCards, cardLimit, winScore, makeCard, readCards, chooseCpu, resolve };
})();
