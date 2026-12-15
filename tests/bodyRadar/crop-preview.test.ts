import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveCropPreview, resolveImagePreview, type CropBoxPayload } from '../../src/utils/cropPreview.ts'
import { panelPreviewUrl } from '../../src/utils/panelPreview.ts'

const payload: CropBoxPayload = { x1: 0, y1: 0, x2: 100, y2: 50, sourceTempUrl: '/api/temp-images/source', fallbackImage: 'data:image/png;base64,displayed' }

test('shared panel displays a thumbnail but keeps the canonical original reference', () => {
  const name = 'a'.repeat(64) + '.png'
  assert.equal(panelPreviewUrl('/api/images/session_assets/' + name), '/api/panel-images/preview/' + name)
  for (const url of ['', '/api/temp-images/123', '/api/images/body.jpg', 'data:image/png;base64,pixels']) assert.equal(panelPreviewUrl(url), url)
})

test('shared thumbnail crop must read original and cannot silently use low resolution fallback', async () => {
  const shared = { ...payload, sourceTempUrl: '/api/images/session_assets/' + 'a'.repeat(64) + '.png', displayWidth: 1600, displayHeight: 400 }
  assert.equal(await resolveCropPreview(shared, async () => '/crop', async () => 'data:image/png;base64,original'), 'data:image/png;base64,original')
  await assert.rejects(resolveCropPreview(shared, async () => { throw new Error('missing original') }), /missing original/)
  await assert.rejects(resolveCropPreview(shared, async () => '/crop', async () => { throw new Error('404') }), /404/)
})

test('original crop is materialized before preview so subsequent cache expiry cannot lose evidence', async () => {
  const preview = await resolveCropPreview(payload, async () => '/api/temp-images/crop', async url => {
    assert.equal(url, '/api/temp-images/crop')
    return 'data:image/jpeg;base64,original'
  })
  assert.equal(preview, 'data:image/jpeg;base64,original')
})

test('missing or expired original uses the snapshot of the displayed selection', async () => {
  const image = await resolveCropPreview(payload, async () => { throw new Error('临时预览图不存在或已过期') })
  assert.equal(image, payload.fallbackImage)
})

test('backend restart between crop creation and image read also keeps the selected pixels', async () => {
  const image = await resolveCropPreview(payload, async () => '/api/temp-images/crop', async () => { throw new Error('404') })
  assert.equal(image, payload.fallbackImage)
})

test('stored and inline displayed images can be cropped without the temporary-image API', async () => {
  for (const sourceTempUrl of ['/api/images/body.jpg', 'data:image/png;base64,body']) {
    const image = await resolveCropPreview({ ...payload, sourceTempUrl }, async () => { assert.fail('must not request a temp crop') })
    assert.equal(image, payload.fallbackImage)
  }
})

test('HD preview reads the saved original instead of the displayed thumbnail', async () => {
  const original = '/api/images/session_assets/' + 'a'.repeat(64) + '.png'
  const result = await resolveImagePreview({ ...payload, sourceTempUrl: original },
    async () => { assert.fail('saved original does not need a crop request') },
    async url => { assert.equal(url, original); return 'data:image/png;base64,full-resolution' })
  assert.equal(result, 'data:image/png;base64,full-resolution')
})

test('HD preview resolves paired temporary originals and reports expiry without substituting a thumbnail', async () => {
  assert.equal(await resolveImagePreview(payload, async () => '/original', async url => {
    assert.equal(url, '/original'); return 'data:image/png;base64,full-resolution'
  }), 'data:image/png;base64,full-resolution')
  await assert.rejects(resolveImagePreview(payload, async () => { throw new Error('expired') }), /expired/)
  await assert.rejects(resolveImagePreview(payload, async () => '/original', async () => 'text/html'), /原图读取失败/)
})
