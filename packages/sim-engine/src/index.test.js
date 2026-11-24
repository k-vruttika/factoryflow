import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SIM_ENGINE_VERSION } from './index.js';

test('sim-engine package loads', () => {
  assert.equal(typeof SIM_ENGINE_VERSION, 'string');
});
