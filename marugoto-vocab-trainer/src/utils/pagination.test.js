import test from 'node:test';
import assert from 'node:assert/strict';
import { clampPage } from './pagination.js';

test('clampPage validates and clamps page numbers safely', () => {
  assert.equal(clampPage('1', 22), 1);
  assert.equal(clampPage('5', 22), 5);
  assert.equal(clampPage(22, 22), 22);
  assert.equal(clampPage('0', 22), 1);
  assert.equal(clampPage('-7', 22), 1);
  assert.equal(clampPage('999', 22), 22);
  assert.equal(clampPage('4.9', 22), 4);
  assert.equal(clampPage('', 22), null);
  assert.equal(clampPage('   ', 22), null);
  assert.equal(clampPage(null, 22), null);
  assert.equal(clampPage('abc', 22), null);
  assert.equal(clampPage('5', 0), 1);
});
