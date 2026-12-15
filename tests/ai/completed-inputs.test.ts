import test from 'node:test'
import assert from 'node:assert/strict'
import { completedAiImage } from '../../src/services/inspectionAiInputs.ts'
import type { SessionSnapshot } from '../../src/services/inspectionSessionSync.ts'

const snapshot: SessionSnapshot = { sessionId: 'one', revision: 1, phase: 'detecting', booking: {}, workflow: {}, draft: {},
  lcdPhotos: [{ key: 'body:1', url: '/api/images/final.png' }] }

test('progressive frames and old completed captures cannot be used as AI input', () => {
  assert.equal(completedAiImage(snapshot, 'body:1', '/api/images/partial.png'), '')
  assert.equal(completedAiImage({ ...snapshot, lcdPhotos: [] }, 'body:1', '/api/images/final.png'), '')
  assert.equal(completedAiImage(null, 'body:1', '/api/images/final.png'), '')
})

test('completion without another image_ready notification makes the current frame usable', () => {
  assert.equal(completedAiImage(snapshot, 'body:1', '/api/images/final.png?t=123'), '/api/images/final.png')
  assert.equal(completedAiImage(snapshot, 'transparent:1', '/api/images/final.png'), '')
})

test('idle, booking and submitted snapshots do not start inference', () => {
  for (const phase of ['idle', 'booking', 'submitted'] as const) {
    assert.equal(completedAiImage({ ...snapshot, phase }, 'body:1', '/api/images/final.png'), '')
  }
})
