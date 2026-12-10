(function () {
  'use strict';

  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const prefix = 'tefuda-kobo-v4-';
  const protocol = 'tefuda-kobo/4';
  const keyPattern = /^[a-z]+(:[0-9]{1,4}){1,2}$/;
  const sizeLimit = 4096;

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

  function randomHex() {
    return hex(crypto.getRandomValues(new Uint8Array(16)));
  }

  async function digest(payload) {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
    return hex(new Uint8Array(hash));
  }

  function connect({ code, host, onWaiting, onOpen, onClose }) {
    const room = prefix + code;
    const peer = host ? new Peer(room, { secure: true }) : new Peer({ secure: true });
    // Messages that arrived before this side asked for them, and requests still waiting for a message.
    const inbox = new Map();
    const waiters = new Map();
    let channel;
    let closed = false;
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

    function send(kind, fields) {
      if (!closed) channel.send({ kind, ...fields });
    }

    function deliver(slot, value) {
      const resolve = waiters.get(slot);
      if (resolve) {
        waiters.delete(slot);
        resolve(value);
      } else if (inbox.has(slot) || inbox.size >= 24) {
        throw new Error('Unexpected message');
      } else {
        inbox.set(slot, value);
      }
    }

    function expect(slot) {
      if (inbox.has(slot)) {
        const value = inbox.get(slot);
        inbox.delete(slot);
        return Promise.resolve(value);
      }
      if (waiters.has(slot)) return Promise.reject(new Error('Duplicate request'));
      return new Promise(resolve => waiters.set(slot, resolve));
    }

    function receive(data) {
      if (closed) return;
      if (data?.kind === 'busy') {
        end('この部屋は対戦中です。別の部屋コードで参加してください。');
        return;
      }
      if (typeof data?.key !== 'string' || !keyPattern.test(data.key)) throw new Error('Invalid key');
      if (data.kind === 'seal' && typeof data.hash === 'string' && /^[0-9a-f]{64}$/.test(data.hash)) {
        deliver(`seal|${data.key}`, data.hash);
      } else if (data.kind === 'open' && typeof data.payload === 'string' && data.payload.length <= sizeLimit) {
        deliver(`open|${data.key}`, data.payload);
      } else if (data.kind === 'swap' && Object.hasOwn(data, 'value') && JSON.stringify(data.value).length <= sizeLimit) {
        deliver(`swap|${data.key}`, data.value);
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
      // Commit to a value, then open it only after the other side has committed too.
      async sealed(key, value) {
        const payload = JSON.stringify([key, randomHex(), value]);
        send('seal', { key, hash: await digest(payload) });
        const otherHash = await expect(`seal|${key}`);
        send('open', { key, payload });
        timeout('相手のデータを受信できませんでした。部屋を作り直してください。');
        const otherPayload = await expect(`open|${key}`);
        clearTimeout(timer);
        if (await digest(otherPayload) !== otherHash) throw new Error('Value changed');
        const [otherKey, nonce, otherValue] = JSON.parse(otherPayload);
        if (otherKey !== key || !/^[0-9a-f]{32}$/.test(nonce)) throw new Error('Invalid payload');
        return otherValue;
      },
      swap(key, value) {
        send('swap', { key, value });
        return expect(`swap|${key}`);
      },
    };
  }

  globalThis.TefudaOnline = { connect, parseCode, newCode, digest, randomHex };
})();
