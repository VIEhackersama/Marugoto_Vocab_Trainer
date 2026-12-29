import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createSupervisorBridge } from './supervisorBridge.js';

function createMockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(key, value) {
      this.headers[key.toLowerCase()] = value;
    },
    end(chunk = '') {
      this.body += String(chunk);
    },
    json() {
      return JSON.parse(this.body);
    },
  };
}

function invoke(bridge, { method = 'GET', url, remoteAddress = '127.0.0.1', body } = {}) {
  return new Promise((resolve) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.socket = { remoteAddress };

    const res = createMockRes();
    let calledNext = false;
    const origEnd = res.end.bind(res);
    res.end = (chunk = '') => {
      origEnd(chunk);
      resolve({ res, calledNext });
    };

    bridge.middleware(req, res, () => {
      calledNext = true;
      resolve({ res, calledNext });
    });

    if (body !== undefined) {
      queueMicrotask(() => {
        const raw = typeof body === 'string' ? body : JSON.stringify(body);
        req.emit('data', Buffer.from(raw, 'utf8'));
        req.emit('end');
      });
    } else if (method === 'POST') {
      queueMicrotask(() => req.emit('end'));
    }
  });
}

test('heartbeat registers tabs and closing one of two keeps app open', () => {
  let time = 1000;
  const bridge = createSupervisorBridge({ closeGraceMs: 15000, now: () => time });

  bridge.heartbeat('tab-1');
  bridge.heartbeat('tab-2');
  const closedOne = bridge.closeTab('tab-1');

  assert.equal(closedOne.activeTabs, 1);
  const state = bridge.getState();
  assert.equal(state.hasConnected, true);
  assert.equal(state.activeTabs, 1);
  assert.equal(state.closing, false);
  assert.equal(state.allTabsClosed, false);
});

test('closing last tab enters grace period and marks allTabsClosed after graceMs', () => {
  let time = 5000;
  const bridge = createSupervisorBridge({ closeGraceMs: 15000, now: () => time });

  bridge.heartbeat('only-tab');
  bridge.closeTab('only-tab');

  let state = bridge.getState();
  assert.equal(state.closing, true);
  assert.equal(state.allTabsClosed, false);
  assert.equal(state.closedForMs, 0);

  time += 14999;
  state = bridge.getState();
  assert.equal(state.closing, true);
  assert.equal(state.allTabsClosed, false);
  assert.equal(state.closedForMs, 14999);

  time += 1;
  state = bridge.getState();
  assert.equal(state.closing, true);
  assert.equal(state.allTabsClosed, true);
  assert.equal(state.closedForMs, 15000);
});

test('reconnecting during grace period cancels closing', () => {
  let time = 1000;
  const bridge = createSupervisorBridge({ closeGraceMs: 15000, now: () => time });

  bridge.heartbeat('old-tab');
  bridge.closeTab('old-tab');
  time += 5000;
  assert.equal(bridge.getState().closing, true);

  bridge.heartbeat('new-tab');
  const state = bridge.getState();
  assert.equal(state.closing, false);
  assert.equal(state.allTabsClosed, false);
  assert.equal(state.activeTabs, 1);
  assert.equal(state.closedForMs, 0);
});

test('unknown tab close does not trigger closing', () => {
  let time = 1000;
  const bridge = createSupervisorBridge({ closeGraceMs: 15000, now: () => time });

  const closed = bridge.closeTab('unknown-tab');
  assert.equal(closed.activeTabs, 0);

  const state = bridge.getState();
  assert.equal(state.hasConnected, false);
  assert.equal(state.closing, false);
  assert.equal(state.allTabsClosed, false);
});

test('supervisor status updates backend state, expires when stale, and enforces loopback', async () => {
  let time = 1000;
  const bridge = createSupervisorBridge({ supervisorStaleMs: 20000, now: () => time });

  const forbidden = await invoke(bridge, {
    method: 'POST',
    url: '/__app/supervisor/status',
    remoteAddress: '192.168.1.50',
    body: { state: 'backoff', reason: 'Should fail' },
  });
  assert.equal(forbidden.res.statusCode, 403);

  const update = await invoke(bridge, {
    method: 'POST',
    url: '/__app/supervisor/status',
    remoteAddress: '127.0.0.1',
    body: {
      state: 'backoff',
      reason: 'Backend gặp lỗi: ' + 'a'.repeat(400),
      restartCount: 2,
      nextRetryAt: 15000,
      lastErrorAt: 1000,
      logTail: 'ERROR line\n'.repeat(300),
    },
  });
  assert.equal(update.res.statusCode, 200);
  assert.equal(update.res.json().ok, true);

  let state = bridge.getState();
  assert.equal(state.managedBySupervisor, true);
  assert.equal(state.backend.state, 'backoff');
  assert.equal(state.backend.reason.length, 300);
  assert.equal(state.backend.logTail.length, 2000);
  assert.equal(state.backend.restartCount, 2);
  assert.equal(state.backend.nextRetryAt, 15000);

  time += 20001;
  state = bridge.getState();
  assert.equal(state.managedBySupervisor, false);
});

test('supervisor status rejects invalid JSON and payloads over 16KB', async () => {
  const bridge = createSupervisorBridge();

  const badJson = await invoke(bridge, {
    method: 'POST',
    url: '/__app/supervisor/status',
    body: '{not-valid-json',
  });
  assert.equal(badJson.res.statusCode, 400);

  const tooLarge = await invoke(bridge, {
    method: 'POST',
    url: '/__app/supervisor/status',
    body: { logTail: 'x'.repeat(17 * 1024) },
  });
  assert.equal(tooLarge.res.statusCode, 413);
});

test('restart request is consumed once by supervisor role', async () => {
  const bridge = createSupervisorBridge();

  const reqRestart = await invoke(bridge, {
    method: 'POST',
    url: '/__app/supervisor/restart',
  });
  assert.equal(reqRestart.res.statusCode, 200);
  assert.equal(reqRestart.res.json().ok, true);

  const peek = await invoke(bridge, {
    method: 'GET',
    url: '/__app/supervisor/state',
  });
  assert.equal(peek.res.json().restartRequested, true);

  const consume1 = await invoke(bridge, {
    method: 'GET',
    url: '/__app/supervisor/state?role=supervisor&consumeRestart=1',
  });
  assert.equal(consume1.res.json().restartRequested, true);
  assert.equal(consume1.res.json().managedBySupervisor, true);

  const consume2 = await invoke(bridge, {
    method: 'GET',
    url: '/__app/supervisor/state?role=supervisor&consumeRestart=1',
  });
  assert.equal(consume2.res.json().restartRequested, false);
});

test('non-matching paths pass through to next middleware', async () => {
  const bridge = createSupervisorBridge();
  const result = await invoke(bridge, { method: 'GET', url: '/api/decks' });
  assert.equal(result.calledNext, true);
});
