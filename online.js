(function () {
  'use strict';

  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const prefix = 'tefuda-kobo-v1-';
  const protocol = 'tefuda-kobo/1';
  const { defaultCards, makeCard } = TefudaRules;

  function parseCode(value) {
    const code = value.toUpperCase().replace(/[\s-]/g, '');
    return code.length === 8 && [...code].every(character => alphabet.includes(character)) ? code : '';
  }

  function newCode() {
    // Use rejection sampling to give each character the same probability.
    let code = '';
    const ceiling = 256 - 256 % alphabet.length;
    while (code.length < 8) {
      const byte = crypto.getRandomValues(new Uint8Array(1))[0];
      if (byte < ceiling) code += alphabet[byte % alphabet.length];
    }
    return code;
  }

  function hex(bytes) {
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async function digest(payload) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
    return hex(new Uint8Array(hash));
  }

  function unpack(payload, round) {
    const [sequence, nonce, move] = JSON.parse(payload);
    if (sequence !== round || !/^[0-9a-f]{32}$/.test(nonce) || typeof move?.change !== 'boolean') {
      throw new Error('Invalid move');
    }
    const card = move.card;
    const standard = defaultCards.find(item => item.id === card?.id);
    if (standard) return { card: standard, change: move.change };
    if (typeof card?.id !== 'string' || !/^custom-[a-z0-9-]{1,64}$/.test(card.id)) throw new Error('Invalid card');
    return { card: makeCard(card, []), change: move.change };
  }

  function connect({ code, host, onWaiting, onOpen, onClose, onRound, onAdvance }) {
    const room = prefix + code;
    const peer = host ? new Peer(room, { secure: true }) : new Peer({ secure: true });
    let channel;
    let closed = false;
    let sequence = 1;
    let state = {};
    let timer;
    let incoming = Promise.resolve();

    function stop() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      peer.destroy();
    }

    function end(message) {
      if (closed) return;
      stop();
      onClose(message);
    }

    function timeout(message) {
      clearTimeout(timer);
      timer = setTimeout(() => end(message), 25000);
    }

    function send(kind, fields = {}) {
      if (closed) return;
      channel.send({ kind, sequence, ...fields });
    }

    function maybeReveal() {
      if (!state.sent || !state.otherHash || state.revealed) return;
      state.revealed = true;
      timeout('相手の手を受信できませんでした。部屋を作り直してください。');
      send('reveal', { payload: state.payload });
    }

    function maybeAdvance() {
      if (!state.complete || !state.ready || !state.otherReady) return;
      sequence += 1;
      state = {};
      onAdvance();
    }

    async function receive(data) {
      if (closed) return;
      if (data?.kind === 'busy') {
        end('この部屋は対戦中です。別の部屋コードで参加してください。');
        return;
      }
      if (data?.sequence !== sequence) throw new Error('Unexpected round');
      if (data.kind === 'commit' && !state.otherHash && typeof data.hash === 'string' && /^[0-9a-f]{64}$/.test(data.hash)) {
        state.otherHash = data.hash;
        maybeReveal();
      } else if (data.kind === 'reveal' && state.revealed && !state.complete && typeof data.payload === 'string' && data.payload.length <= 2048) {
        const hash = await digest(data.payload);
        if (closed) return;
        if (hash !== state.otherHash) throw new Error('Move changed');
        const other = unpack(data.payload, sequence);
        const choices = host ? [state.choice, other] : [other, state.choice];
        state.complete = true;
        clearTimeout(timer);
        onRound(choices);
      } else if (data.kind === 'ready' && state.complete && !state.otherReady) {
        state.otherReady = true;
        maybeAdvance();
      } else {
        throw new Error('Unexpected message');
      }
    }

    function bind(connection) {
      channel = connection;
      timeout('対戦相手との接続がタイムアウトしました。部屋コードを確認するか、部屋を作り直してください。');
      channel.on('open', () => {
        if (closed) return;
        clearTimeout(timer);
        onOpen(host ? 0 : 1);
      });
      channel.on('data', data => {
        incoming = incoming.then(() => receive(data)).catch(() => end('対戦データを確認できなかったため、接続を終了しました。'));
      });
      channel.on('close', () => end('相手との接続が終了しました。もう一度遊ぶには新しい部屋を作ってください。'));
      channel.on('error', () => end('相手との通信に失敗しました。部屋を作り直してください。'));
    }

    peer.on('open', () => {
      if (closed) return;
      clearTimeout(timer);
      if (host) onWaiting();
      else bind(peer.connect(room, { serialization: 'json', reliable: true, metadata: protocol }));
    });
    peer.on('connection', connection => {
      if (!host || channel || connection.metadata !== protocol) {
        connection.on('open', () => connection.send({ kind: 'busy' }));
        setTimeout(() => connection.close(), 1500);
        return;
      }
      bind(connection);
    });
    peer.on('disconnected', () => {
      if (!channel?.open) end('オンライン対戦サービスとの接続が切れました。もう一度試してください。');
    });
    peer.on('error', error => {
      if (error.type === 'peer-unavailable') end('部屋が見つかりません。部屋コードと、相手が待機中かを確認してください。');
      else if (error.type === 'unavailable-id') end('その部屋コードは使用中です。もう一度部屋を作ってください。');
      else end('オンライン対戦サービスに接続できませんでした。時間をおいてもう一度試してください。');
    });
    timeout('オンライン対戦サービスとの接続がタイムアウトしました。');

    return {
      stop,
      async commit(choice) {
        if (closed || state.choice) return;
        state.choice = choice;
        state.payload = JSON.stringify([sequence, hex(crypto.getRandomValues(new Uint8Array(16))), choice]);
        try {
          const hash = await digest(state.payload);
          if (closed) return;
          send('commit', { hash });
          state.sent = true;
          maybeReveal();
        } catch {
          end('選んだ手を送信できませんでした。部屋を作り直してください。');
        }
      },
      advance() {
        if (closed || !state.complete || state.ready) return;
        state.ready = true;
        send('ready');
        maybeAdvance();
      },
    };
  }

  globalThis.TefudaOnline = { connect, parseCode, newCode };
})();
