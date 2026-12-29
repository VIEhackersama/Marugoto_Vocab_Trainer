import { Buffer } from 'node:buffer';

const ALLOWED_STATES = new Set([
  'unknown',
  'starting',
  'healthy',
  'checking',
  'restarting',
  'backoff',
  'error',
]);

const LOOPBACK_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const MAX_BODY_BYTES = 16 * 1024;
const MAX_REASON_LENGTH = 300;
const MAX_LOG_TAIL_LENGTH = 2000;

function normalizeTabId(raw) {
  if (typeof raw !== 'string') return 'default';
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, 128) : 'default';
}

function truncateText(value, maxLength) {
  return value.length > maxLength ? value.slice(value.length - maxLength) : value;
}

function truncateReason(value) {
  return value.length > MAX_REASON_LENGTH ? value.slice(0, MAX_REASON_LENGTH) : value;
}

function isLoopback(remoteAddress) {
  return remoteAddress === undefined || LOOPBACK_ADDRS.has(remoteAddress);
}

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (status, message) => {
      if (settled) return;
      settled = true;
      const err = new Error(message);
      err.status = status;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > MAX_BODY_BYTES) {
        fail(413, 'Payload too large');
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('JSON body must be an object');
          err.status = 400;
          reject(err);
          return;
        }
        resolve(parsed);
      } catch {
        const err = new Error('Invalid JSON');
        err.status = 400;
        reject(err);
      }
    });

    req.on('error', () => {
      fail(400, 'Failed to read request body');
    });
  });
}

export function createSupervisorBridge({
  closeGraceMs = 15000,
  supervisorStaleMs = 20000,
  now = () => Date.now(),
} = {}) {
  const activeTabs = new Map();
  let hasConnected = false;
  let pendingCloseSince = null;
  let lastHeartbeatAt = null;
  let supervisorLastSeen = null;
  let restartRequested = false;
  let restartRequestedAt = null;

  const backend = {
    state: 'unknown',
    reason: '',
    restartCount: 0,
    nextRetryAt: null,
    lastErrorAt: null,
    logTail: '',
    updatedAt: null,
  };

  function isSupervisorManaged(ts) {
    return supervisorLastSeen != null && ts - supervisorLastSeen <= supervisorStaleMs;
  }

  function heartbeat(tabId) {
    const ts = now();
    const id = normalizeTabId(tabId);
    hasConnected = true;
    lastHeartbeatAt = ts;
    activeTabs.set(id, ts);
    pendingCloseSince = null;
    return getState();
  }

  function closeTab(tabId) {
    const id = normalizeTabId(tabId);
    const knownTab = activeTabs.delete(id);
    if (knownTab && activeTabs.size === 0 && hasConnected) {
      pendingCloseSince = now();
    }
    return { status: 'closing', activeTabs: activeTabs.size };
  }

  function getState({ role, consumeRestart = false } = {}) {
    const ts = now();
    if (role === 'supervisor') {
      supervisorLastSeen = ts;
    }

    const closedForMs = pendingCloseSince == null ? 0 : Math.max(0, ts - pendingCloseSince);
    const closing = pendingCloseSince != null && activeTabs.size === 0;
    const allTabsClosed = closing && closedForMs >= closeGraceMs;
    const managedBySupervisor = isSupervisorManaged(ts);
    const lastHeartbeatAgeMs = lastHeartbeatAt == null ? null : Math.max(0, ts - lastHeartbeatAt);
    const pendingRestart = restartRequested;

    if (role === 'supervisor' && consumeRestart) {
      restartRequested = false;
    }

    return {
      hasConnected,
      activeTabs: activeTabs.size,
      closing,
      allTabsClosed,
      closedForMs,
      closeGraceMs,
      lastHeartbeatAgeMs,
      managedBySupervisor,
      restartRequested: pendingRestart,
      backend: { ...backend },
      serverTime: ts,
    };
  }

  function updateSupervisorStatus(patch) {
    const ts = now();
    supervisorLastSeen = ts;

    if (patch && typeof patch === 'object') {
      if (typeof patch.state === 'string' && ALLOWED_STATES.has(patch.state)) {
        backend.state = patch.state;
      }
      if (typeof patch.reason === 'string') {
        backend.reason = truncateReason(patch.reason);
      }
      if (typeof patch.logTail === 'string') {
        backend.logTail = truncateText(patch.logTail, MAX_LOG_TAIL_LENGTH);
      }
      if (Number.isFinite(patch.restartCount) && patch.restartCount >= 0) {
        backend.restartCount = Math.floor(patch.restartCount);
      }
      if (patch.nextRetryAt === null) {
        backend.nextRetryAt = null;
      } else if (Number.isFinite(patch.nextRetryAt)) {
        backend.nextRetryAt = patch.nextRetryAt;
      }
      if (patch.lastErrorAt === null) {
        backend.lastErrorAt = null;
      } else if (Number.isFinite(patch.lastErrorAt)) {
        backend.lastErrorAt = patch.lastErrorAt;
      }
    }

    backend.updatedAt = ts;
    return { ok: true, restartRequested };
  }

  function requestRestart() {
    const ts = now();
    restartRequested = true;
    restartRequestedAt = ts;
    return { ok: true, managedBySupervisor: isSupervisorManaged(ts), restartRequestedAt };
  }

  function middleware(req, res, next) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      next();
      return;
    }

    const { pathname, searchParams } = url;
    const method = (req.method || 'GET').toUpperCase();

    if (pathname === '/__app/lifecycle/heartbeat') {
      if (method !== 'GET' && method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      const state = heartbeat(searchParams.get('tabId'));
      sendJson(res, 200, { status: 'ok', ...state });
      return;
    }

    if (pathname === '/__app/lifecycle/close') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      sendJson(res, 200, closeTab(searchParams.get('tabId')));
      return;
    }

    if (pathname === '/__app/supervisor/state') {
      if (method !== 'GET') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      const role = searchParams.get('role') || undefined;
      const consumeParam = searchParams.get('consumeRestart');
      const consumeRestart = consumeParam === '1' || consumeParam === 'true';
      sendJson(res, 200, getState({ role, consumeRestart }));
      return;
    }

    if (pathname === '/__app/supervisor/status') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      if (!isLoopback(req.socket?.remoteAddress)) {
        sendJson(res, 403, { error: 'Forbidden' });
        return;
      }
      readJsonBody(req)
        .then((body) => {
          sendJson(res, 200, updateSupervisorStatus(body));
        })
        .catch((err) => {
          sendJson(res, err.status || 400, { error: err.message || 'Bad request' });
        });
      return;
    }

    if (pathname === '/__app/supervisor/restart') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      sendJson(res, 200, requestRestart());
      return;
    }

    next();
  }

  return {
    heartbeat,
    closeTab,
    getState,
    updateSupervisorStatus,
    requestRestart,
    middleware,
  };
}

export function supervisorBridgePlugin(options) {
  const bridge = createSupervisorBridge(options);
  return {
    name: 'marugoto-supervisor-bridge',
    configureServer(server) {
      server.middlewares.use(bridge.middleware);
    },
  };
}
