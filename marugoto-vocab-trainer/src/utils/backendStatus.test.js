import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveBackendUiStatus } from './backendStatus.js';

test('returns hidden healthy status when backend is healthy', () => {
  const status = deriveBackendUiStatus({
    supervisorState: {
      managedBySupervisor: true,
      backend: { state: 'healthy', reason: '', restartCount: 0, logTail: '' },
    },
    directHeartbeatFailures: 0,
    nowMs: 10000,
    recoveredUntil: 0,
  });

  assert.equal(status.phase, 'healthy');
  assert.equal(status.showBanner, false);
  assert.equal(status.headerLabel, 'Cục bộ');
  assert.equal(status.headerTone, 'ok');
});

test('shows starting banner when supervised backend is booting', () => {
  const status = deriveBackendUiStatus({
    supervisorState: {
      managedBySupervisor: true,
      backend: { state: 'starting', reason: 'Đang khởi động máy chủ backend…', restartCount: 0 },
    },
    nowMs: 10000,
  });

  assert.equal(status.phase, 'starting');
  assert.equal(status.tone, 'warn');
  assert.equal(status.showBanner, true);
  assert.equal(status.canRestartNow, true);
  assert.equal(status.headerLabel, 'Đang khởi động…');
});

test('shows backoff countdown and restart action when supervised backend crashed', () => {
  const status = deriveBackendUiStatus({
    supervisorState: {
      managedBySupervisor: true,
      backend: {
        state: 'backoff',
        reason: 'Backend đã dừng ngoài dự kiến (mã thoát 1).',
        restartCount: 3,
        nextRetryAt: 17500,
        logTail: 'Exception in thread main',
      },
    },
    nowMs: 10000,
  });

  assert.equal(status.phase, 'backoff');
  assert.equal(status.tone, 'danger');
  assert.equal(status.showBanner, true);
  assert.equal(status.countdownSec, 8);
  assert.equal(status.restartCount, 3);
  assert.equal(status.canRestartNow, true);
  assert.equal(status.logTail, 'Exception in thread main');
  assert.match(status.detail, /8 giây/);
});

test('shows checking when supervised backend is reported healthy but direct heartbeats fail twice', () => {
  const status = deriveBackendUiStatus({
    supervisorState: {
      managedBySupervisor: true,
      backend: { state: 'healthy' },
    },
    directHeartbeatFailures: 2,
    nowMs: 10000,
  });

  assert.equal(status.phase, 'checking');
  assert.equal(status.tone, 'warn');
  assert.equal(status.showBanner, true);
  assert.equal(status.canRestartNow, true);
});

test('shows offline guidance when unmanaged backend fails two heartbeats', () => {
  const status = deriveBackendUiStatus({
    supervisorState: { managedBySupervisor: false, backend: { state: 'backoff', logTail: 'old' } },
    directHeartbeatFailures: 2,
    nowMs: 10000,
  });

  assert.equal(status.phase, 'offline');
  assert.equal(status.tone, 'danger');
  assert.equal(status.showBanner, true);
  assert.equal(status.canRestartNow, false);
  assert.equal(status.canRetryConnect, true);
  assert.equal(status.headerLabel, 'Backend ngoại tuyến');
});

test('shows recovered banner temporarily after reconnecting', () => {
  const status = deriveBackendUiStatus({
    supervisorState: { managedBySupervisor: true, backend: { state: 'healthy' } },
    directHeartbeatFailures: 0,
    nowMs: 10000,
    recoveredUntil: 13000,
  });

  assert.equal(status.phase, 'recovered');
  assert.equal(status.tone, 'ok');
  assert.equal(status.showBanner, true);
  assert.match(status.headline, /Đã kết nối lại/);
});

test('restarting phase hides restart button while restart is active', () => {
  const status = deriveBackendUiStatus({
    supervisorState: {
      managedBySupervisor: true,
      backend: { state: 'restarting', restartCount: 2, reason: 'Mất kết nối' },
    },
    nowMs: 10000,
  });

  assert.equal(status.phase, 'restarting');
  assert.equal(status.canRestartNow, false);
  assert.match(status.headline, /lần 2/);
});

test('directHeartbeatOk overrides stale starting supervisor state', () => {
  const status = deriveBackendUiStatus({
    supervisorState: {
      managedBySupervisor: true,
      backend: { state: 'starting', reason: 'Đang khởi động máy chủ backend...', restartCount: 0 },
    },
    directHeartbeatFailures: 0,
    directHeartbeatOk: true,
    nowMs: 10000,
  });

  assert.equal(status.phase, 'healthy');
  assert.equal(status.showBanner, false);
  assert.equal(status.headerLabel, 'Cục bộ');
  assert.equal(status.headerTone, 'ok');
});

test('directHeartbeatOk shows recovered banner when stale checking/backoff recovers', () => {
  const checkingRecovered = deriveBackendUiStatus({
    supervisorState: {
      managedBySupervisor: true,
      backend: { state: 'checking', reason: 'Chậm' },
    },
    directHeartbeatFailures: 0,
    directHeartbeatOk: true,
    nowMs: 10000,
    recoveredUntil: 12000,
  });
  assert.equal(checkingRecovered.phase, 'recovered');
  assert.equal(checkingRecovered.showBanner, true);

  const backoffRecovered = deriveBackendUiStatus({
    supervisorState: {
      managedBySupervisor: true,
      backend: { state: 'backoff', reason: 'Lỗi cũ' },
    },
    directHeartbeatFailures: 0,
    directHeartbeatOk: true,
    nowMs: 10000,
    recoveredUntil: 12000,
  });
  assert.equal(backoffRecovered.phase, 'recovered');
  assert.equal(backoffRecovered.showBanner, true);
});

test('directHeartbeatOk false still shows starting banner as expected', () => {
  const status = deriveBackendUiStatus({
    supervisorState: {
      managedBySupervisor: true,
      backend: { state: 'starting', reason: 'Đang khởi động máy chủ backend...' },
    },
    directHeartbeatFailures: 0,
    directHeartbeatOk: false,
    nowMs: 10000,
  });
  assert.equal(status.phase, 'starting');
  assert.equal(status.showBanner, true);
});
