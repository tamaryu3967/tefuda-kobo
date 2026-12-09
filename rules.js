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
  const outcomes = { win: '勝ち', lose: '負け', draw: 'あいこ', win2: '2勝分の勝ち', lose2: '2勝分の負け' };
  const outcomeSign = { win: 1, win2: 1, draw: 0, lose: -1, lose2: -1 };
  // What a custom hand's effect is declared against; rival is the opponent's custom hand.
  const targets = [...standardIds, 'rival'];
  const winScore = 4;
  const ruleLimit = 4;
  const roundLimit = 30;

  // Conditions of a special rule. Every condition set to "any" always matches.
  const conditions = {
    against: { label: '相手の手', options: { any: '指定なし', rock: 'グー', scissors: 'チョキ', paper: 'パー', rival: '相手の独自手' } },
    player: { label: '出した人', options: { any: '指定なし', owner: '持ち主', rival: '持ち主の相手' } },
    round: { label: 'ラウンド', options: { any: '指定なし', from: '第n回以降', until: '第n回まで' } },
    standing: { label: '出した人の得点', options: { any: '指定なし', ahead: 'リードしている', behind: '負けている', tied: '同点' } },
    uses: { label: 'この独自手', options: { any: '指定なし', first: '初めて出されたとき', again: '2回目以降' } },
    repeat: { label: '連続', options: { any: '指定なし', same: '出した人が前回も同じ手' } },
  };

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

  function makeRule(input) {
    const rule = {};
    for (const [key, { options }] of Object.entries(conditions)) {
      if (!Object.hasOwn(options, input?.[key])) throw new Error('特殊ルールの条件を選び直してください。');
      rule[key] = input[key];
    }
    rule.roundNumber = rule.round === 'any' ? 1 : Number(input.roundNumber);
    if (!Number.isInteger(rule.roundNumber) || rule.roundNumber < 1 || rule.roundNumber > roundLimit) {
      throw new Error(`特殊ルールのラウンドは1〜${roundLimit}で指定してください。`);
    }
    if (!Object.hasOwn(outcomes, input.result)) throw new Error('特殊ルールの結果を選んでください。');
    rule.result = input.result;
    return rule;
  }

  function makeEffect(input) {
    if (!standardIds.includes(input?.weakness)) throw new Error('必ず負ける手（弱点）をグー・チョキ・パーから選んでください。');
    const table = {};
    for (const target of targets) {
      const value = target === input.weakness ? 'lose' : input.table?.[target];
      if (!Object.hasOwn(outcomes, value)) throw new Error('すべての相手について結果を選んでください。');
      table[target] = value;
    }
    const rules = Array.isArray(input.rules) ? input.rules : [];
    if (rules.length > ruleLimit) throw new Error(`特殊ルールは${ruleLimit}つまでです。`);
    return { weakness: input.weakness, table, rules: rules.map(makeRule) };
  }

  function ownerOf(id) {
    return customIds.indexOf(id);
  }

  function score(outcome) {
    return outcome === 'win2' || outcome === 'lose2' ? 2 : 1;
  }

  // The public state before a round: its number, the scores, and earlier results.
  function contextOf(history) {
    const scores = [0, 0];
    for (const { winner, points } of history) if (winner !== null) scores[winner] += points;
    return { round: history.length + 1, scores, history };
  }

  function ruleMatches(rule, { against, side, owner, id, context }) {
    const lead = context.scores[side] - context.scores[1 - side];
    const uses = context.history.filter(({ hands }) => hands.includes(id)).length;
    const previous = context.history.at(-1);
    return (rule.against === 'any' || rule.against === against)
      && (rule.player === 'any' || (rule.player === 'owner') === (side === owner))
      && (rule.round === 'any' || (rule.round === 'from' ? context.round >= rule.roundNumber : context.round <= rule.roundNumber))
      && (rule.standing === 'any' || rule.standing === (lead > 0 ? 'ahead' : lead < 0 ? 'behind' : 'tied'))
      && (rule.uses === 'any' || (rule.uses === 'first') === (uses === 0))
      && (rule.repeat === 'any' || previous?.hands[side] === id);
  }

  // The outcome the owner declares for their custom hand in this matchup, or null when it is not in play.
  function claimFor(owner, effect, hands, context) {
    const id = customIds[owner];
    const side = hands.indexOf(id);
    if (side < 0 || hands[0] === hands[1]) return null;
    const other = hands[1 - side];
    const against = ownerOf(other) >= 0 ? 'rival' : other;
    if (against === effect.weakness) return 'lose';
    const rule = effect.rules.find(item => ruleMatches(item, { against, side, owner, id, context }));
    return rule ? rule.result : effect.table[against];
  }

  function claimNeeded(owner, hands) {
    return hands[0] !== hands[1] && hands.includes(customIds[owner]);
  }

  // Returns the winning player (0 or 1, or null for a draw) and how many wins they earn.
  function resolve(hands, claims) {
    const [a, b] = hands;
    const draw = { winner: null, points: 0 };
    if (a === b) return draw;
    const [ownerA, ownerB] = [ownerOf(a), ownerOf(b)];
    if (ownerA < 0 && ownerB < 0) return { winner: beats[a] === b ? 0 : 1, points: 1 };
    if (ownerA >= 0 && ownerB >= 0) {
      // Two custom hands only decide a winner when both effects agree.
      const [claimA, claimB] = [claims[ownerA], claims[ownerB]];
      const points = Math.max(score(claimA), score(claimB));
      if (outcomeSign[claimA] > 0 && outcomeSign[claimB] < 0) return { winner: 0, points };
      if (outcomeSign[claimA] < 0 && outcomeSign[claimB] > 0) return { winner: 1, points };
      return draw;
    }
    const side = ownerA >= 0 ? 0 : 1;
    const claim = claims[Math.max(ownerA, ownerB)];
    if (outcomeSign[claim] === 0) return draw;
    return { winner: outcomeSign[claim] > 0 ? side : 1 - side, points: score(claim) };
  }

  function judge(hands, effects, history) {
    const context = contextOf(history);
    const claims = [0, 1].map(owner => claimFor(owner, effects[owner], hands, context));
    return { hands, claims, ...resolve(hands, claims) };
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
    const results = ['win', 'win', 'lose', 'draw', 'win2', 'lose2'];
    const table = Object.fromEntries(targets.map(target => [target, pick(results)]));
    const rules = Array.from({ length: Math.floor(random() * 3) }, () => {
      const rule = Object.fromEntries(Object.entries(conditions).map(([key, { options }]) => [key, random() < 0.6 ? 'any' : pick(Object.keys(options))]));
      return { ...rule, roundNumber: 2 + Math.floor(random() * 4), result: pick(results) };
    });
    return { hand: { ...pick(options) }, effect: makeEffect({ weakness: pick(standardIds), table, rules }) };
  }

  function cpuMove(random = Math.random) {
    return handIds[Math.floor(random() * handIds.length)];
  }

  function describeRule(rule) {
    const parts = [];
    for (const [key, { label, options }] of Object.entries(conditions)) {
      if (rule[key] === 'any') continue;
      const text = options[rule[key]].replace('n', rule.roundNumber);
      parts.push(key === 'round' || key === 'repeat' ? text : key === 'standing' ? `出した人が${text}` : `${label}が${text}`);
    }
    return `${parts.length ? parts.join('、') : 'いつでも'} → ${outcomes[rule.result]}`;
  }

  globalThis.TefudaRules = {
    beats, standardIds, standardHands, customIds, handIds, outcomes, outcomeSign, targets, winScore, ruleLimit, roundLimit,
    conditions, cpuDesigns, makeHand, checkDistinct, makeEffect, ownerOf, contextOf, claimFor, claimNeeded, resolve, judge,
    cpuDesign, cpuMove, describeRule,
  };
})();
