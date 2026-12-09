(function () {
  'use strict';

  const {
    standardIds, standardHands, customIds, handIds, outcomes, outcomeSign, targets, winScore, ruleLimit, roundLimit,
    conditions, cpuDesigns, makeHand, checkDistinct, makeEffect, ownerOf, contextOf, claimFor, claimNeeded, resolve, judge,
    cpuDesign, cpuMove, describeRule,
  } = TefudaRules;
  const { thumbnail } = TefudaHandModel;
  const designKey = 'tefuda-kobo.design.v2';
  const byId = id => document.getElementById(id);
  const stage = byId('stage');
  const cycle = byId('cycle');
  const dialog = byId('confirm-dialog');
  const modes = [...document.querySelectorAll('[data-mode]')];
  const defaultDesign = {
    name: '',
    pose: cpuDesigns[1].pose,
    effect: { weakness: 'scissors', table: { rock: 'win', scissors: 'lose', paper: 'draw', rival: 'draw' }, rules: [] },
  };
  const blankRule = { ...Object.fromEntries(Object.keys(conditions).map(key => [key, 'any'])), roundNumber: 3, result: 'win' };
  let savedDesign = defaultDesign;
  let confirmAction;
  let match;
  let session;
  let roomCode = TefudaOnline.parseCode(new URLSearchParams(location.search).get('room') || '');
  let onlineMessage = '';

  try {
    const saved = JSON.parse(localStorage.getItem(designKey));
    if (saved) savedDesign = { ...makeHand(saved), effect: makeEffect(saved.effect) };
  } catch {
    // Start from the default design when nothing valid is stored.
  }

  function element(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }

  function button(className, text, action) {
    const node = element('button', className, text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function select(id, text, options, value, onChange) {
    const field = element('div', 'select-field');
    const label = element('label', '', text);
    const input = element('select');
    input.id = label.htmlFor = id;
    for (const [key, optionText] of Object.entries(options)) input.add(new Option(optionText, key));
    input.value = value;
    input.addEventListener('change', () => onChange(input.value));
    field.append(label, input);
    return field;
  }

  function names() {
    if (match.mode === 'online') return match.player === 1 ? ['相手', 'あなた'] : ['あなた', '相手'];
    return match.mode === 'cpu' ? ['あなた', 'CPU'] : ['プレイヤー1', 'プレイヤー2'];
  }

  // The player looking at the screen, or null when two players share it.
  function viewer() {
    if (match.mode === 'online') return match.player;
    return match.mode === 'cpu' ? 0 : null;
  }

  function hand(id) {
    const owner = ownerOf(id);
    if (owner < 0) return { ...standardHands[id], tone: id, owner: '基本の手' };
    return { ...match.hands[owner], tone: 'custom', owner: `${names()[owner]}の独自手` };
  }

  function targetLabel(target, owner) {
    return target === 'rival' ? `${names()[1 - owner]}の独自手` : standardHands[target].name;
  }

  function start(mode, player, game = 1) {
    match = {
      mode, player, game, round: 1, scores: [0, 0], history: [],
      hands: [null, null], effects: [null, null], hashes: [null, null], salt: null, honest: true, over: false,
    };
    if (mode === 'online' && player === undefined) {
      match.phase = 'lobby';
      render();
    } else {
      beginSetup(0);
    }
  }

  function beginSetup(turn, focus = false) {
    const own = viewer();
    match.phase = 'setup';
    match.turn = own ?? turn;
    const base = own === null ? defaultDesign : savedDesign;
    match.draft = { name: base.name, pose: base.pose, effect: structuredClone(base.effect) };
    match.formMessage = '';
    render(focus);
  }

  function progress() {
    return match.history.length > 0 || match.hands.some(Boolean) || Boolean(match.choices?.[0]);
  }

  function confirm(title, description, label, action) {
    byId('dialog-title').textContent = title;
    byId('dialog-description').textContent = description;
    byId('dialog-confirm').textContent = label;
    confirmAction = action;
    dialog.returnValue = 'cancel';
    dialog.showModal();
  }

  function pass(title, hint, next) {
    match.phase = 'pass';
    match.pass = { title, hint, next };
    render(true);
  }

  function wait(title, hint) {
    match.phase = 'waiting';
    match.wait = { title, hint };
    render(true);
  }

  // Runs an online step, ignoring results that arrive after this session has ended.
  function onlineTask(task) {
    const current = session;
    task(async (kind, key, value) => {
      const result = await current[kind](`${key}:${match.game}`, value);
      if (session !== current) throw new Error('Session ended');
      return result;
    }).catch(() => {
      if (session === current) leaveOnline('対戦データを確認できなかったため、接続を終了しました。');
    });
  }

  function submitDesign() {
    const player = match.turn;
    const rival = match.hands[1 - player];
    let design;
    try {
      design = { hand: makeHand(match.draft), effect: makeEffect(match.draft.effect) };
      checkDistinct(design.hand, rival);
    } catch (error) {
      match.formMessage = error.message;
      render();
      byId('design-message').focus();
      return;
    }
    match.hands[player] = design.hand;
    match.effects[player] = design.effect;
    match.draft = null;

    if (viewer() !== null) {
      savedDesign = { ...design.hand, effect: design.effect };
      try {
        localStorage.setItem(designKey, JSON.stringify(savedDesign));
      } catch {
        // The design is only remembered for this page when storage is unavailable.
      }
    }

    if (match.mode === 'cpu') {
      const cpu = cpuDesign(design.hand);
      match.hands[1] = cpu.hand;
      match.effects[1] = cpu.effect;
      match.phase = 'unveil';
      render(true);
    } else if (match.mode === 'local') {
      if (player === 0) pass('プレイヤー2に交代', 'プレイヤー1は独自手を決めました。端末を渡してください。', () => beginSetup(1, true));
      else {
        match.phase = 'unveil';
        render(true);
      }
    } else {
      wait('独自手を決めました', '相手が独自手を決めると、お互いの形を公開します。');
      onlineTask(async exchange => {
        match.salt = TefudaOnline.randomHex();
        match.hashes[player] = await TefudaOnline.digest(JSON.stringify([match.salt, design.effect]));
        const other = await exchange('sealed', 'hand', { hand: design.hand, hash: match.hashes[player] });
        if (typeof other?.hash !== 'string' || !/^[0-9a-f]{64}$/.test(other.hash)) throw new Error('Invalid hand');
        match.hands[1 - player] = makeHand(other.hand);
        match.hashes[1 - player] = other.hash;
        match.phase = 'unveil';
        render(true);
      });
    }
  }

  function prepareRound(focus = true) {
    match.phase = 'select';
    match.turn = viewer() ?? 0;
    match.selected = null;
    match.choices = [null, null];
    render(focus);
  }

  function commit() {
    if (match.phase !== 'select' || !match.selected) return;
    const player = match.turn;
    match.choices[player] = match.selected;
    match.selected = null;

    if (match.mode === 'local') {
      if (player === 0) pass('プレイヤー2に交代', 'プレイヤー1は手を伏せました。端末を渡してください。', () => {
        match.turn = 1;
        match.phase = 'select';
        render(true);
      });
      else finishRound(judge(match.choices, match.effects, match.history));
    } else if (match.mode === 'cpu') {
      match.choices[1] = cpuMove();
      finishRound(judge(match.choices, match.effects, match.history));
    } else {
      wait('手を伏せました', '相手が手を選ぶと、審判の判定を表示します。');
      onlineTask(async exchange => {
        const round = match.round;
        const other = await exchange('sealed', `move:${round}`, match.choices[player]);
        if (!handIds.includes(other)) throw new Error('Invalid move');
        const hands = player === 0 ? [match.choices[0], other] : [other, match.choices[1]];
        const claims = [null, null];
        claims[player] = claimFor(player, match.effects[player], hands, contextOf(match.history));
        claims[1 - player] = await exchange('swap', `claim:${round}`, claims[player]);
        const expected = claimNeeded(1 - player, hands);
        if (expected ? !Object.hasOwn(outcomes, claims[1 - player]) : claims[1 - player] !== null) throw new Error('Invalid claim');
        const result = { hands, claims, ...resolve(hands, claims) };
        if (result.winner !== null && match.scores[result.winner] + result.points >= winScore) {
          // The match is over, so both sides prove their effects matched what they declared.
          const proof = await exchange('swap', 'proof', { salt: match.salt, effect: match.effects[player] });
          await checkProof(proof, [...match.history, result]);
        }
        finishRound(result);
      });
    }
  }

  async function checkProof(proof, rounds) {
    const other = 1 - match.player;
    const effect = makeEffect(proof?.effect);
    const salt = typeof proof?.salt === 'string' && /^[0-9a-f]{32}$/.test(proof.salt) ? proof.salt : '';
    const hash = await TefudaOnline.digest(JSON.stringify([salt, effect]));
    match.effects[other] = effect;
    match.honest = hash === match.hashes[other] && rounds.every(({ hands, claims }, index) => (
      claimFor(other, effect, hands, contextOf(rounds.slice(0, index))) === claims[other]));
  }

  function finishRound(result) {
    if (result.winner !== null) match.scores[result.winner] += result.points;
    match.history.push(result);
    match.over = match.scores.some(points => points >= winScore);
    match.phase = 'reveal';
    render(true);
  }

  function advanceRound() {
    if (match.over) {
      start(match.mode, match.player, match.game + 1);
      stage.querySelector('.stage-heading').focus();
    } else {
      match.round += 1;
      prepareRound();
    }
  }

  // Results involving a custom hand that anyone can see, grouped by what it was played against.
  function observations(owner) {
    const seen = Object.fromEntries(targets.map(target => [target, []]));
    const id = customIds[owner];
    match.history.forEach(({ hands, winner, points }, index) => {
      const side = hands.indexOf(id);
      if (side < 0 || hands[0] === hands[1]) return;
      const other = hands[1 - side];
      const target = ownerOf(other) >= 0 ? 'rival' : other;
      const result = winner === null ? 'draw' : (winner === side ? 'win' : 'lose') + (points === 2 ? '2' : '');
      seen[target].push({ round: index + 1, result, byOwner: side === owner });
    });
    return seen;
  }

  function stageHeading(title, hint) {
    const heading = element('h2', 'stage-heading', title);
    heading.tabIndex = -1;
    stage.append(heading);
    if (hint) stage.append(element('p', 'stage-hint', hint));
  }

  function cardFace(container, id) {
    const info = hand(id);
    const model = thumbnail(info.pose);
    const portrait = element('span', `card-sculpture ${info.tone}`);
    portrait.setAttribute('aria-hidden', 'true');
    if (model) portrait.append(model);
    const body = element('span', 'card-body');
    body.append(element('span', 'card-name', info.name), element('span', `hand-owner ${info.tone}`, info.owner));
    container.append(portrait, body);
  }

  function outcomeTone(result) {
    return outcomeSign[result] > 0 ? 'win' : outcomeSign[result] < 0 ? 'lose' : 'draw';
  }

  // The full effect, for its owner or after the match.
  function effectTable(owner, effect) {
    const wrap = element('div', 'effect-summary');
    const table = element('dl', 'effect-table');
    for (const target of targets) {
      const value = effect.table[target];
      const cell = element('dd', `outcome ${outcomeTone(value)}`, outcomes[value]);
      if (target === effect.weakness) cell.append(element('small', '', '弱点'));
      table.append(element('dt', '', `${targetLabel(target, owner)}に`), cell);
    }
    wrap.append(table);
    if (effect.rules.length) {
      const list = element('ol', 'rule-list');
      for (const rule of effect.rules) list.append(element('li', '', describeRule(rule)));
      wrap.append(element('p', 'rule-heading', '特殊ルール（弱点以外で、上から優先）'), list);
    }
    return wrap;
  }

  // What has been seen of a hand whose effect is still secret.
  function observationTable(owner) {
    const seen = observations(owner);
    const table = element('dl', 'effect-table');
    for (const target of targets) {
      const cell = element('dd', 'observations');
      if (!seen[target].length) cell.append(element('span', 'outcome unknown', '？'));
      for (const { round, result, byOwner } of seen[target]) {
        const chip = element('span', `observation ${outcomeTone(result)}`, `第${round}回 ${outcomes[result]}`);
        chip.title = byOwner ? '持ち主が出した' : '持ち主の相手が出した';
        if (!byOwner) chip.append(element('small', '', '借'));
        cell.append(chip);
      }
      table.append(element('dt', '', `${targetLabel(target, owner)}に`), cell);
    }
    return table;
  }

  function renderSetup() {
    const local = match.mode === 'local';
    const player = match.turn;
    const draft = match.draft;
    stageHeading(local ? `${names()[player]}の独自手` : '独自手をつくる',
      local ? '相手に画面を見せずに、独自手の形と効果を決めてください。'
        : '形と名前は相手に公開されます。効果を知っているのは、あなたと審判だけです。');

    const form = element('form', 'design-form');
    form.noValidate = true;
    form.addEventListener('submit', event => {
      event.preventDefault();
      submitDesign();
    });

    const label = element('label', '', '独自手の名前');
    const name = element('input');
    name.id = label.htmlFor = 'design-name';
    name.maxLength = 16;
    name.autocomplete = 'off';
    name.placeholder = '例　ピストル';
    name.value = draft.name;
    name.addEventListener('input', () => { draft.name = name.value; });

    const poseField = element('div', 'pose-field');
    const preview = element('div', 'pose-preview');
    preview.setAttribute('aria-hidden', 'true');
    const showPose = () => {
      const model = thumbnail(draft.pose);
      preview.replaceChildren(...(model ? [model] : []));
    };
    showPose();
    const edit = button('button secondary', '3Dで手の形をつくる', () => {
      TefudaHandEditor.open(draft.pose, pose => {
        draft.pose = pose;
        showPose();
        edit.focus();
      });
    });
    poseField.append(preview, edit);

    const effects = element('fieldset', 'effect-fields');
    effects.append(element('legend', '', '効果（審判にだけ伝わります）'));
    const weakness = select('design-weakness', '必ず負ける手（弱点）',
      Object.fromEntries(standardIds.map(id => [id, standardHands[id].name])), draft.effect.weakness, value => {
        draft.effect.weakness = value;
        render();
        byId('design-weakness').focus();
      });
    effects.append(weakness, element('p', 'field-hint', '弱点の手には、特殊ルールに関係なく必ず負けます。'));
    for (const target of targets) {
      const fixed = target === draft.effect.weakness;
      const row = select(`design-table-${target}`, `${targetLabel(target, player)}に`, outcomes,
        fixed ? 'lose' : draft.effect.table[target], value => { draft.effect.table[target] = value; });
      row.classList.add('effect-row');
      row.querySelector('select').disabled = fixed;
      effects.append(row);
    }

    const rules = element('fieldset', 'rule-fields');
    rules.append(element('legend', '', `特殊ルール（${draft.effect.rules.length}/${ruleLimit}）`),
      element('p', 'field-hint', '条件に当てはまると、上の表の代わりにこの結果になります。複数当てはまるときは上のルールが優先です。'));
    draft.effect.rules.forEach((rule, index) => {
      const card = element('div', 'rule-card');
      const head = element('div', 'rule-card-head');
      head.append(element('strong', '', `ルール${index + 1}`), button('text-button', '削除', () => {
        draft.effect.rules.splice(index, 1);
        render();
        byId('add-rule').focus();
      }));
      card.append(head);
      const number = element('input', 'round-number');
      number.type = 'number';
      number.min = 1;
      number.max = roundLimit;
      number.value = rule.roundNumber;
      number.hidden = rule.round === 'any';
      number.setAttribute('aria-label', `ルール${index + 1}のn（ラウンド数）`);
      number.addEventListener('input', () => { rule.roundNumber = Number(number.value); });
      for (const [key, { label, options }] of Object.entries(conditions)) {
        const choices = key === 'against' ? { ...options, rival: targetLabel('rival', player) } : options;
        const field = select(`rule-${index}-${key}`, label, choices, rule[key], value => {
          rule[key] = value;
          if (key === 'round') number.hidden = value === 'any';
        });
        if (key === 'round') field.append(number);
        card.append(field);
      }
      const result = select(`rule-${index}-result`, 'このときの結果', outcomes, rule.result, value => { rule.result = value; });
      result.classList.add('rule-result');
      card.append(result);
      rules.append(card);
    });
    const add = button('button secondary', '＋ 特殊ルールを追加', () => {
      draft.effect.rules.push({ ...blankRule });
      render();
      byId(`rule-${draft.effect.rules.length - 1}-against`).focus();
    });
    add.id = 'add-rule';
    add.disabled = draft.effect.rules.length >= ruleLimit;
    rules.append(add);

    const hint = element('p', 'field-hint', '独自手どうしの勝負は、お互いの効果が「勝ち」と「負け」で一致したときだけ決着し、食い違うとあいこになります。');
    const note = element('p', 'form-message', match.formMessage);
    note.id = 'design-message';
    note.tabIndex = -1;
    note.dataset.error = 'true';
    note.setAttribute('role', 'status');
    note.hidden = !match.formMessage;
    const submit = element('button', 'button primary design-submit', 'この独自手で決定');
    submit.type = 'submit';
    form.append(label, name, poseField, effects, rules, hint, note, submit);
    stage.append(form);
  }

  function renderPass() {
    stage.append(element('div', 'facedown', '？'));
    stageHeading(match.pass.title, match.pass.hint);
    stage.append(button('button primary', 'プレイヤー2の準備完了', match.pass.next));
  }

  function renderUnveil() {
    stageHeading('独自手の公開', 'お互いの独自手の形が公開されました。効果は持ち主しか知りません。勝敗から推理しましょう。');
    const faceoff = element('div', 'faceoff');
    for (const id of customIds) {
      const face = element('div', 'hand-card custom');
      cardFace(face, id);
      faceoff.append(face);
    }
    stage.append(faceoff, button('button primary next-button', '対戦をはじめる', () => prepareRound()));
  }

  function renderSelection() {
    const player = match.turn;
    const title = match.mode === 'local' ? `${names()[player]}の手番` : 'どの手を出す？';
    const hint = match.mode === 'cpu' ? 'CPUは手を伏せています。5種類の手から1つ選んでください。'
      : match.mode === 'local' ? '相手に画面を見せず、手を1つ選んでください。'
        : 'お互いが選んだら、両方の手を公開します。';
    stageHeading(title, hint);

    const deck = element('div', 'deck');
    deck.setAttribute('role', 'group');
    deck.setAttribute('aria-label', '出す手を選ぶ');
    const cardButtons = [];
    const submit = button('button primary play-button', 'この手を出す', commit);
    const turnHelp = element('p', 'turn-help');
    turnHelp.id = 'turn-help';

    function updateChoice() {
      for (const [id, node] of cardButtons) node.setAttribute('aria-pressed', String(match.selected === id));
      submit.disabled = !match.selected;
      turnHelp.textContent = match.selected ? `「${hand(match.selected).name}」を出します。` : '出す手を選んでください。相手の独自手も出せます。';
    }

    for (const id of handIds) {
      const node = button(`hand-card ${hand(id).tone}`, undefined, () => {
        match.selected = id;
        updateChoice();
      });
      cardFace(node, id);
      cardButtons.push([id, node]);
      deck.append(node);
    }

    const actions = element('div', 'turn-actions');
    actions.append(submit);
    stage.append(deck, turnHelp, actions);
    if (match.mode === 'local') {
      // Kept folded so the other player does not see it when the device changes hands.
      const secret = element('details', 'secret-effect');
      secret.append(element('summary', '', '自分の独自手の効果を確認'), effectTable(player, match.effects[player]));
      stage.append(secret);
    }
    updateChoice();
  }

  function explanation({ hands, winner, points }) {
    const [a, b] = hands;
    if (a === b) return '同じ手なので、あいこです。';
    if (ownerOf(a) < 0 && ownerOf(b) < 0) {
      return `${standardHands[hands[winner]].name}が${standardHands[hands[1 - winner]].name}に勝ちました。`;
    }
    if (winner === null) return '審判の判定は、あいこでした。';
    return points === 2 ? '審判が独自手の効果で判定しました。2勝分が入ります。' : '審判が独自手の効果で判定しました。';
  }

  function renderReveal(result) {
    const players = names();
    const title = result.winner === null ? 'あいこ' : `${players[result.winner]}の${match.over ? '勝利' : '勝ち'}`;
    stageHeading(title, explanation(result));

    const faceoff = element('div', 'faceoff');
    result.hands.forEach((id, player) => {
      const slot = element('div', 'reveal-slot');
      slot.append(element('span', 'reveal-player', players[player]));
      const face = element('div', `hand-card ${hand(id).tone}${result.winner === player ? ' winner' : ''}`);
      cardFace(face, id);
      slot.append(face);
      faceoff.append(slot);
    });
    stage.append(faceoff);

    if (match.over) {
      const answers = element('section', 'answers');
      answers.append(element('h3', '', '答え合わせ'));
      if (!match.honest) {
        answers.append(element('p', 'warning', '相手の申告が対戦前に決めた効果と食い違っています。判定が正しくなかった可能性があります。'));
      }
      customIds.forEach((id, owner) => {
        const block = element('div', 'answer');
        block.append(element('p', 'answer-title', `${hand(id).owner}「${hand(id).name}」`), effectTable(owner, match.effects[owner]));
        answers.append(block);
      });
      stage.append(answers);
    }

    const next = button('button primary next-button', match.over ? 'もう一度遊ぶ' : '次のラウンド', () => {
      if (match.mode !== 'online') {
        advanceRound();
        return;
      }
      match.ready = true;
      render(true);
      onlineTask(async exchange => {
        await exchange('swap', `next:${match.round}`, true);
        match.ready = false;
        advanceRound();
      });
    });
    if (match.ready) {
      next.disabled = true;
      next.textContent = '相手の準備を待っています';
    }
    stage.append(next);
  }

  function leaveOnline(message = '') {
    session?.stop();
    session = undefined;
    onlineMessage = message;
    start('online');
    stage.querySelector('.stage-heading').focus();
  }

  function beginOnline(host, code) {
    if (session) return;
    if (!crypto.subtle || typeof Peer !== 'function') {
      leaveOnline('オンライン対戦は、対応ブラウザで公開ページを開いて使ってください。');
      return;
    }
    roomCode = code;
    onlineMessage = '';
    match.phase = 'connecting';
    render(true);
    try {
      session = TefudaOnline.connect({
        code, host,
        onWaiting() {
          match.phase = 'room';
          render(true);
        },
        onOpen(player) {
          start('online', player);
          stage.querySelector('.stage-heading').focus();
        },
        onClose: leaveOnline,
      });
    } catch {
      leaveOnline('オンライン対戦を開始できませんでした。対応ブラウザでもう一度試してください。');
    }
  }

  function renderLobby() {
    stageHeading('友達とオンライン対戦', '部屋を作って招待するか、友達の部屋コードで参加できます。');
    const fields = element('form', 'room-fields');
    const label = element('label', '', '部屋コード');
    const input = element('input');
    input.id = 'room-code';
    input.type = 'text';
    input.value = roomCode;
    input.maxLength = 12;
    input.autocomplete = 'off';
    input.autocapitalize = 'characters';
    input.spellcheck = false;
    input.placeholder = '例　ABCD-EFGH';
    label.htmlFor = input.id;
    const controls = element('div', 'room-controls');
    const join = element('button', 'button primary', '参加する');
    join.type = 'submit';
    const notice = element('p', 'room-notice', onlineMessage);
    notice.setAttribute('role', 'status');
    fields.addEventListener('submit', event => {
      event.preventDefault();
      const code = TefudaOnline.parseCode(input.value);
      if (code) beginOnline(false, code);
      else {
        notice.textContent = '8文字の部屋コードを入力してください。';
        input.focus();
      }
    });
    controls.append(input, join);
    fields.append(label, controls, notice);
    stage.append(button('button secondary new-room', '部屋を作る', () => beginOnline(true, TefudaOnline.newCode())), fields);
  }

  function renderRoom() {
    stageHeading('相手の参加を待っています', '部屋コードか招待リンクを相手に送ってください。');
    const code = element('p', 'room-code', `${roomCode.slice(0, 4)}-${roomCode.slice(4)}`);
    const invite = new URL(location.href);
    invite.searchParams.set('room', roomCode);
    const input = element('input', 'invite-link');
    input.readOnly = true;
    input.value = invite.href;
    input.setAttribute('aria-label', '招待リンク');
    input.addEventListener('click', () => input.select());
    const notice = element('p', 'room-notice');
    notice.setAttribute('role', 'status');
    const copy = button('button primary', '招待リンクをコピー', async () => {
      try {
        await navigator.clipboard.writeText(invite.href);
        notice.textContent = '招待リンクをコピーしました。';
      } catch {
        input.select();
        notice.textContent = '選択した招待リンクをコピーしてください。';
      }
    });
    stage.append(code, input, copy, notice);
  }

  function renderCycle(result) {
    cycle.replaceChildren();
    const winning = result?.winner != null ? result.hands[result.winner] : null;
    for (const id of standardIds) {
      const badge = element('span', `type-badge ${id}`);
      const icon = element('span', `symbol ${id}`);
      icon.setAttribute('aria-hidden', 'true');
      badge.append(icon, standardHands[id].name);
      const arrow = element('span', 'cycle-arrow', id === 'paper' ? '↺' : '→');
      arrow.classList.toggle('active', id === winning && ownerOf(result.hands[1 - result.winner]) < 0);
      arrow.setAttribute('aria-hidden', 'true');
      cycle.append(badge, arrow);
    }
    cycle.append(element('span', 'type-badge custom', '＋ 独自手×2'));
  }

  function renderScores() {
    const scoreboard = byId('scoreboard');
    scoreboard.replaceChildren();
    names().forEach((name, player) => {
      const side = element('div', `score-side side-${player + 1}`);
      const identity = element('div', 'score-identity');
      identity.append(element('p', 'score-name', name));
      const own = match.hands[player];
      identity.append(element('p', 'score-charge', own ? `独自手「${own.name}」` : '独自手を準備中'));
      side.classList.toggle('active', ['select', 'setup'].includes(match.phase) && player === match.turn);
      const points = element('div', 'score-points');
      points.setAttribute('role', 'img');
      points.setAttribute('aria-label', `${match.scores[player]}勝`);
      for (let i = 0; i < winScore; i += 1) {
        const point = element('span', i < match.scores[player] ? 'point filled' : 'point');
        point.setAttribute('aria-hidden', 'true');
        points.append(point);
      }
      side.append(identity, points);
      if (player === 1) {
        const versus = element('span', 'versus', '対');
        versus.setAttribute('aria-hidden', 'true');
        scoreboard.append(versus);
      }
      scoreboard.append(side);
    });
  }

  function renderHistory() {
    const history = byId('history');
    const players = names();
    byId('history-section').hidden = match.history.length === 0;
    history.replaceChildren();
    for (let index = match.history.length - 1; index >= 0; index -= 1) {
      const result = match.history[index];
      const row = element('li');
      const outcome = result.winner === null ? 'あいこ' : `${players[result.winner]}の勝ち${result.points === 2 ? '（2勝分）' : ''}`;
      row.append(element('span', 'history-round', `第${index + 1}回`), element('strong', '', outcome),
        element('span', 'history-played', result.hands.map(id => hand(id).name).join(' 対 ')));
      history.append(row);
    }
  }

  function renderNotebook() {
    const notebook = byId('notebook');
    notebook.replaceChildren();
    if (!match.hands.every(Boolean)) {
      notebook.append(element('p', 'notebook-empty', 'お互いの独自手が決まると、ここに自分の効果と、相手の独自手が出た勝負の結果が記録されます。'));
      return;
    }
    customIds.forEach((id, owner) => {
      const known = match.over || owner === viewer() ? match.effects[owner] : null;
      const block = element('section', 'note-hand');
      const model = thumbnail(match.hands[owner].pose);
      const portrait = element('span', 'card-sculpture custom');
      portrait.setAttribute('aria-hidden', 'true');
      if (model) portrait.append(model);
      const title = element('div', 'note-title');
      title.append(element('h3', '', match.hands[owner].name), element('p', '', hand(id).owner));
      const head = element('div', 'note-head');
      head.append(portrait, title);
      block.append(head, known ? effectTable(owner, known) : observationTable(owner));
      notebook.append(block);
    });
  }

  function render(focus = false) {
    const online = match.mode === 'online';
    const lobby = online && match.player === undefined;
    byId('round-count').textContent = lobby ? 'オンライン対戦'
      : ['setup', 'unveil'].includes(match.phase) || (match.phase === 'pass' && !match.hands[1]) ? '独自手の準備' : `第${match.round}ラウンド`;
    byId('restart').textContent = online ? '部屋を出る' : '試合をやり直す';
    byId('restart').disabled = online ? !session && match.phase === 'lobby' : !progress();
    byId('scoreboard').hidden = lobby;
    cycle.hidden = lobby;
    for (const mode of modes) mode.setAttribute('aria-pressed', String(mode.dataset.mode === match.mode));
    renderScores();
    stage.replaceChildren();
    stage.className = `stage-${match.phase}`;
    const result = match.phase === 'reveal' ? match.history.at(-1) : null;
    renderCycle(result);
    if (match.phase === 'setup') renderSetup();
    if (match.phase === 'pass') renderPass();
    if (match.phase === 'unveil') renderUnveil();
    if (match.phase === 'select') renderSelection();
    if (match.phase === 'lobby') renderLobby();
    if (match.phase === 'room') renderRoom();
    if (match.phase === 'connecting') stageHeading('接続中', 'オンライン対戦サービスに接続しています。');
    if (match.phase === 'waiting') stageHeading(match.wait.title, match.wait.hint);
    if (result) renderReveal(result);
    renderHistory();
    renderNotebook();
    if (focus) stage.querySelector('.stage-heading').focus();
  }

  dialog.addEventListener('close', () => {
    const action = confirmAction;
    confirmAction = undefined;
    if (dialog.returnValue === 'confirm') action?.();
  });

  byId('rules-button').addEventListener('click', () => byId('rules-dialog').showModal());

  for (const mode of modes) {
    mode.addEventListener('click', () => {
      if (match.mode === mode.dataset.mode) return;
      const switchMode = () => {
        session?.stop();
        session = undefined;
        onlineMessage = '';
        start(mode.dataset.mode);
        stage.querySelector('.stage-heading').focus();
      };
      if (progress() || session) {
        confirm('対戦モードを変更する？', '現在の試合を終了して、新しい対戦を始めます。', '変更する', switchMode);
      } else {
        switchMode();
      }
    });
  }

  byId('restart').addEventListener('click', () => {
    if (match.mode === 'online') {
      if (match.player === undefined) leaveOnline();
      else confirm('部屋を出る？', '接続を終了して、部屋コードの入力画面に戻ります。', '部屋を出る', () => leaveOnline());
      return;
    }
    confirm('試合をやり直す？', '得点をリセットして、独自手づくりからやり直します。', 'やり直す', () => {
      start(match.mode);
      stage.querySelector('.stage-heading').focus();
    });
  });

  start(roomCode ? 'online' : 'cpu');
})();
