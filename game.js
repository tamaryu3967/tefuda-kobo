(function () {
  'use strict';

  const { types, typeIds, defaultCards, cardLimit, winScore, makeCard, readCards, chooseCpu, resolve } = TefudaRules;
  const { normalizePose } = TefudaHandPose;
  const { thumbnail } = TefudaHandModel;
  const storageKey = 'tefuda-kobo.cards.v1';
  const byId = id => document.getElementById(id);
  const stage = byId('stage');
  const cycle = byId('cycle');
  const form = byId('card-form');
  const primary = byId('primary-type');
  const alternate = byId('alternate-type');
  const message = byId('form-message');
  const dialog = byId('confirm-dialog');
  const modes = [...document.querySelectorAll('[data-mode]')];
  let customCards = [];
  let draftPose = normalizePose();
  let confirmAction;
  let match;
  let session;
  let roomCode = TefudaOnline.parseCode(new URLSearchParams(location.search).get('room') || '');
  let onlineMessage = '';

  try {
    customCards = readCards(localStorage.getItem(storageKey));
  } catch {
    // The workshop still works in memory when storage is unavailable.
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

  function typeBadge(type, miniature = false) {
    const badge = element('span', `type-badge ${type}${miniature ? ' miniature' : ''}`);
    const icon = element('span', `symbol ${type}`);
    icon.setAttribute('aria-hidden', 'true');
    badge.append(icon, types[type].label);
    return badge;
  }

  function showMessage(text, error = false) {
    message.hidden = false;
    message.dataset.error = error;
    message.textContent = text;
  }

  function saveCards() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(customCards));
      return '';
    } catch {
      return ' ブラウザに保存できなかったため、変更はこのページを開いている間だけ有効です。';
    }
  }

  function names() {
    if (match.mode === 'online') return match.player === 1 ? ['相手', 'あなた'] : ['あなた', '相手'];
    return match.mode === 'cpu' ? ['あなた', 'CPU'] : ['プレイヤー1', 'プレイヤー2'];
  }

  function start(mode, player) {
    match = { mode, player, round: 1, scores: [0, 0], charges: [true, true], history: [] };
    if (mode === 'online' && player === undefined) {
      match.phase = 'lobby';
      render();
    } else {
      prepareRound(false);
    }
  }

  function prepareRound(focus = true) {
    match.phase = 'select';
    match.turn = match.player ?? 0;
    match.ready = false;
    match.selected = null;
    match.change = false;
    match.choices = [null, match.mode === 'cpu' ? chooseCpu(match.charges[1], match.scores) : null];
    render(focus);
  }

  function progress() {
    return match.history.length > 0 || match.choices?.[0] != null;
  }

  function confirm(title, description, label, action) {
    byId('dialog-title').textContent = title;
    byId('dialog-description').textContent = description;
    byId('dialog-confirm').textContent = label;
    confirmAction = action;
    dialog.returnValue = 'cancel';
    dialog.showModal();
  }

  function commit() {
    if (match.phase !== 'select' || !match.selected) return;
    const choice = { card: match.selected, change: match.change && match.charges[match.turn] };
    match.choices[match.turn] = choice;
    match.selected = null;
    match.change = false;

    if (match.mode === 'online') {
      match.phase = 'waiting';
      render(true);
      session.commit(choice);
      return;
    }

    if (match.mode === 'local' && match.turn === 0) {
      match.phase = 'pass';
      render(true);
      return;
    }

    finishRound(match.choices);
  }

  function finishRound(choices) {
    const result = resolve(choices);
    if (result.winner !== null) match.scores[result.winner] += 1;
    match.charges = match.charges.map((available, player) => available && !choices[player].change);
    match.history.push(result);
    match.phase = 'reveal';
    render(true);
  }

  function stageHeading(title, hint) {
    const heading = element('h2', 'stage-heading', title);
    heading.tabIndex = -1;
    stage.append(heading);
    if (hint) stage.append(element('p', 'stage-hint', hint));
  }

  function cardFace(container, card, flipped = false) {
    const active = flipped ? card.alternate : card.primary;
    const pose = flipped && defaultCards.includes(card) ? defaultCards.find(hand => hand.primary === active).pose : card.pose;
    const model = thumbnail(pose);
    const portrait = element('span', `${model ? 'card-sculpture' : 'card-seal'} ${active}`);
    portrait.setAttribute('aria-hidden', 'true');
    portrait.append(model || element('span', `symbol ${active}`));
    const body = element('span', 'card-body');
    body.append(element('span', 'card-name', card.name));
    if (card.gesture) body.append(element('span', 'card-gesture', card.gesture));
    const tags = element('span', 'card-tags');
    tags.append(typeBadge(active, true));
    if (flipped) {
      tags.append(element('span', 'change-label', `${types[card.primary].label}から変化`));
    } else if (match.phase === 'select') {
      tags.append(element('span', 'change-label', `変化 → ${types[card.alternate].label}`));
    }
    body.append(tags);
    container.append(portrait, body);
  }

  function renderSelection() {
    const title = match.mode === 'local' ? `${names()[match.turn]}の手番` : 'どの手を出す？';
    const hint = match.mode === 'cpu' ? 'CPUは手を伏せています。あなたの手を選んでください。'
      : match.mode === 'local' ? '相手に画面を見せず、手札を1枚選んでください。'
        : 'お互いが選んだら、両方の手を公開します。';
    stageHeading(title, hint);

    const deck = element('div', 'deck');
    deck.setAttribute('role', 'group');
    deck.setAttribute('aria-label', '出す手を選ぶ');
    const cardButtons = [];
    const cards = [...defaultCards, ...customCards];

    const actions = element('div', 'turn-actions');
    const toggle = button('button toggle', '変化を使う', () => {
      match.change = !match.change;
      updateChoice();
    });
    const submit = button('button primary play-button', 'この手を出す', commit);
    const turnHelp = element('p', 'turn-help');
    turnHelp.id = 'turn-help';
    toggle.setAttribute('aria-describedby', turnHelp.id);

    function updateChoice() {
      for (const [card, node] of cardButtons) {
        node.setAttribute('aria-pressed', String(match.selected === card));
      }
      const canChange = match.charges[match.turn];
      toggle.disabled = !match.selected || !canChange;
      toggle.setAttribute('aria-pressed', String(match.change));
      submit.disabled = !match.selected;
      if (match.selected) {
        const type = match.change ? match.selected.alternate : match.selected.primary;
        const note = match.change ? '出すと変化を1回使います。' : canChange ? '' : '変化は使用済みです。';
        turnHelp.textContent = `${types[type].label}で勝負します。${note}`;
      } else {
        turnHelp.textContent = '手札を選ぶと、勝負に使う判定が表示されます。';
      }
    }

    for (const card of cards) {
      const node = button(`hand-card ${card.primary}`, undefined, () => {
        match.selected = card;
        updateChoice();
      });
      cardFace(node, card);
      cardButtons.push([card, node]);
      deck.append(node);
    }

    actions.append(toggle, submit);
    stage.append(deck, turnHelp, actions);
    updateChoice();
  }

  function renderPass() {
    stage.append(element('div', 'facedown', '？'));
    stageHeading('プレイヤー2に交代', 'プレイヤー1は手を伏せました。端末を渡してください。');
    stage.append(button('button primary', 'プレイヤー2の準備完了', () => {
      match.turn = 1;
      match.phase = 'select';
      render(true);
    }));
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
        onRound(choices) {
          if (choices.some((choice, index) => choice.change && !match.charges[index])) {
            leaveOnline('ルールと異なる手を受信したため、対戦を終了しました。');
            return;
          }
          finishRound(choices);
        },
        onAdvance() {
          advanceRound();
        },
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

  function advanceRound() {
    if (match.scores.includes(winScore)) {
      start(match.mode, match.player);
      stage.querySelector('.stage-heading').focus();
    } else {
      match.round += 1;
      prepareRound();
    }
  }

  function explanation(result) {
    if (result.winner === null) return `どちらも${types[result.effective[0]].label}の判定です。得点は入りません。`;
    const [win, lose] = [result.winner, 1 - result.winner];
    const winningType = types[result.effective[win]];
    const losingType = types[result.effective[lose]];
    return `${winningType.label}が${losingType.label}に勝ちました。`;
  }

  function renderReveal(result) {
    const players = names();
    const finished = match.scores.includes(winScore);
    const title = result.winner === null ? 'あいこ' : `${players[result.winner]}の${finished ? '勝利' : '勝ち'}`;
    stageHeading(title, explanation(result));

    const faceoff = element('div', 'faceoff');
    result.choices.forEach(({ card, change }, player) => {
      const slot = element('div', 'reveal-slot');
      slot.append(element('span', 'reveal-player', players[player]));
      const face = element('div', `hand-card ${result.effective[player]}${result.winner === player ? ' winner' : ''}`);
      cardFace(face, card, change);
      slot.append(face);
      faceoff.append(slot);
    });
    stage.append(faceoff);
    const next = button('button primary next-button', finished ? 'もう一度遊ぶ' : '次のラウンド', () => {
      if (match.mode === 'online') {
        match.ready = true;
        render(true);
        session.advance();
      } else {
        advanceRound();
      }
    });
    if (match.ready) {
      next.disabled = true;
      next.textContent = '相手の準備を待っています';
    }
    stage.append(next);
  }

  function renderCycle(result) {
    cycle.replaceChildren();
    const winningType = result?.winner != null ? result.effective[result.winner] : null;
    for (const type of typeIds) {
      const arrow = element('span', 'cycle-arrow', types[type].beats === typeIds[0] ? '↺' : '→');
      arrow.classList.toggle('active', type === winningType);
      arrow.setAttribute('aria-hidden', 'true');
      cycle.append(typeBadge(type), arrow);
    }
  }

  function renderScores() {
    const scoreboard = byId('scoreboard');
    scoreboard.replaceChildren();
    names().forEach((name, player) => {
      const side = element('div', `score-side side-${player + 1}`);
      const identity = element('div', 'score-identity');
      const isActive = match.phase === 'select' && player === match.turn;
      identity.append(element('p', 'score-name', name));
      identity.append(element('p', 'score-charge', match.charges[player] ? '変化あり' : '変化済み'));
      side.classList.toggle('active', isActive);
      const points = element('div', 'score-points');
      points.setAttribute('role', 'img');
      points.setAttribute('aria-label', `${match.scores[player]}点`);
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
      const outcome = result.winner === null ? 'あいこ' : `${players[result.winner]}の勝ち`;
      const played = result.choices.map(({ card }, player) => `${card.name}（${types[result.effective[player]].label}）`);
      row.append(element('span', 'history-round', `第${index + 1}回`), element('strong', '', outcome),
        element('span', 'history-played', played.join(' 対 ')));
      history.append(row);
    }
  }

  function renderWorkshop() {
    const editingLocked = match.mode === 'local' && match.phase !== 'reveal' && match.choices[0] !== null;
    byId('editor').disabled = editingLocked || customCards.length >= cardLimit;
    if (editingLocked) {
      showMessage('両者の手を公開すると、手札を編集できます。');
    } else if (message.textContent.startsWith('両者の手を公開')) {
      message.hidden = true;
      message.textContent = '';
    }
    byId('custom-section').hidden = customCards.length === 0;
    byId('custom-summary').textContent = `つくった手（${customCards.length}/${cardLimit}）`;
    const list = byId('custom-cards');
    list.replaceChildren();
    for (const card of customCards) {
      const row = element('li');
      const edit = button('text-button', '形を編集', () => {
        TefudaHandEditor.open(card.pose, pose => {
          const edited = { ...card, pose };
          customCards = customCards.map(item => item === card ? edited : item);
          if (match.selected === card) match.selected = edited;
          showMessage(`「${card.name}」の形を更新しました。${saveCards()}`);
          render();
          byId(edit.id).focus();
        });
      });
      edit.id = `edit-${card.id}`;
      edit.setAttribute('aria-label', `「${card.name}」の形を編集`);
      edit.disabled = editingLocked;
      const remove = button('text-button', '削除', () => {
        confirm('手札から削除する？', `「${card.name}」を手札から削除します。`, '削除する', () => {
          customCards = customCards.filter(item => item !== card);
          if (match.selected === card) {
            match.selected = null;
            match.change = false;
          }
          showMessage(`「${card.name}」を削除しました。${saveCards()}`);
          render();
          (customCards.length ? byId('custom-summary') : byId('card-name')).focus();
        });
      });
      remove.setAttribute('aria-label', `「${card.name}」を削除`);
      remove.disabled = editingLocked;
      row.append(typeBadge(card.primary, true), element('span', 'custom-name', card.name), edit, remove);
      list.append(row);
    }
  }

  function render(focus = false) {
    const online = match.mode === 'online';
    const status = online && match.player === undefined ? 'オンライン対戦' : `第${match.round}ラウンド`;
    byId('round-count').textContent = status;
    byId('restart').textContent = online ? '部屋を出る' : '試合をやり直す';
    byId('restart').disabled = online ? !session && match.phase === 'lobby' : !progress();
    byId('scoreboard').hidden = online && match.player === undefined;
    cycle.hidden = byId('scoreboard').hidden;
    for (const mode of modes) mode.setAttribute('aria-pressed', String(mode.dataset.mode === match.mode));
    renderScores();
    stage.replaceChildren();
    stage.className = `stage-${match.phase}`;
    const result = match.phase === 'reveal' ? match.history.at(-1) : null;
    renderCycle(result);
    if (match.phase === 'select') renderSelection();
    if (match.phase === 'pass') renderPass();
    if (match.phase === 'lobby') renderLobby();
    if (match.phase === 'room') renderRoom();
    if (match.phase === 'connecting') stageHeading('接続中', 'オンライン対戦サービスに接続しています。');
    if (match.phase === 'waiting') stageHeading('手を伏せました', '相手が手を選ぶと、結果が表示されます。');
    if (result) renderReveal(result);
    renderHistory();
    renderWorkshop();
    if (focus) stage.querySelector('.stage-heading').focus();
  }

  function updateAlternates() {
    const previous = alternate.value;
    const valid = typeIds.filter(type => type !== primary.value);
    alternate.replaceChildren(...valid.map(type => new Option(types[type].label, type)));
    if (valid.includes(previous)) alternate.value = previous;
  }

  for (const type of typeIds) primary.add(new Option(types[type].label, type));
  primary.addEventListener('change', updateAlternates);
  updateAlternates();

  function renderDraftPose() {
    const preview = byId('draft-pose-preview');
    const model = thumbnail(draftPose);
    preview.hidden = !model;
    preview.replaceChildren(...(model ? [model] : []));
  }

  byId('edit-draft-pose').addEventListener('click', () => {
    TefudaHandEditor.open(draftPose, pose => {
      draftPose = pose;
      renderDraftPose();
    });
  });

  renderDraftPose();

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (byId('editor').disabled) return;
    const input = new FormData(form);
    try {
      const id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      const card = makeCard({ ...Object.fromEntries(input), id, pose: draftPose }, [...defaultCards, ...customCards]);
      customCards.push(card);
      showMessage(`「${card.name}」を手札に加えました。${saveCards()}`);
      form.reset();
      draftPose = normalizePose();
      renderDraftPose();
      updateAlternates();
      render();
      (customCards.length >= cardLimit ? byId('custom-summary') : byId('card-name')).focus();
    } catch (error) {
      showMessage(error.message, true);
    }
  });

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
    confirm('試合をやり直す？', '得点をリセットして、第1ラウンドから始めます。', 'やり直す', () => {
      start(match.mode);
      stage.querySelector('.stage-heading').focus();
    });
  });

  start(roomCode ? 'online' : 'cpu');
})();
