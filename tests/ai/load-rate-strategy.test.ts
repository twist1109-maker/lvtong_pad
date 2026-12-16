import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRateStrategy } from '../../src/services/loadRateStrategy.ts'

const types = [{ type_code: 'box', type_name: '厢式货车' }, { type_code: 'cold', type_name: '厢式冷藏车' },
  { type_code: 'flat', type_name: '平板货车' }, { type_code: 'rail', type_name: '栏板货车' }]

test('unknown type defaults to ordinary strategy without waiting for recognition', () => {
  assert.equal(loadRateStrategy('', []), 'scheme2_other')
  assert.equal(loadRateStrategy('unknown', types), 'scheme2_other')
})
test('box and ordinary formulas match the existing backend rules', () => {
  assert.equal(loadRateStrategy('box', types), 'scheme1_box')
  assert.equal(loadRateStrategy('rail', types), 'scheme2_other')
})
test('same-strategy type changes keep the same task key', () => {
  assert.equal(loadRateStrategy('rail', types), loadRateStrategy('flat', types))
  assert.equal(loadRateStrategy('box', types), loadRateStrategy('cold', types))
  assert.notEqual(loadRateStrategy('flat', types), loadRateStrategy('box', types))
})
