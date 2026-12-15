import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MjpegDecoder, mjpegBoundary } from '../../src/utils/mjpeg.ts'

const enc = new TextEncoder()
const jpeg = new Uint8Array([255, 216, 1, 2, 255, 217])
function join(...parts: Uint8Array[]) { return new Uint8Array(Buffer.concat(parts)) }
function part(length = true) {
  return join(enc.encode('--frame\r\nContent-Type: image/jpeg\r\n'
    + (length ? `Content-Length: ${jpeg.length}\r\n` : '') + '\r\n'), jpeg, enc.encode('\r\n'))
}

test('content type requires multipart and a bounded boundary', () => {
  assert.equal(mjpegBoundary('multipart/x-mixed-replace; boundary="frame"'), 'frame')
  assert.equal(mjpegBoundary('Multipart/X-Mixed-Replace; boundary=frame'), 'frame')
  for (const type of ['text/html', 'multipart/x-mixed-replace', 'multipart/x-mixed-replace; boundary=""',
    `multipart/x-mixed-replace; boundary=${'x'.repeat(201)}`]) assert.throws(() => mjpegBoundary(type))
})

test('one byte chunks and multiple frames preserve exact JPEG bytes', () => {
  const parser = new MjpegDecoder('frame')
  const stream = join(part(), part(), enc.encode('--frame--\r\n'))
  const frames = Array.from(stream).flatMap(byte => parser.push(new Uint8Array([byte])))
  assert.deepEqual(frames, [jpeg, jpeg])
  assert.deepEqual(parser.push(part()), [])
})

test('missing content length uses multipart delimiter and handles split delimiters', () => {
  const stream = join(part(false), part(false), enc.encode('--frame--\r\n'))
  for (let size = 1; size < 80; size++) {
    const parser = new MjpegDecoder('frame'), frames: Uint8Array[] = []
    for (let offset = 0; offset < stream.length; offset += size) frames.push(...parser.push(stream.subarray(offset, offset + size)))
    assert.deepEqual(frames, [jpeg, jpeg])
  }
})

test('corrupt JPEG or non-image response is rejected', () => {
  for (const body of ['Content-Type: text/html\r\n\r\nhello\r\n--frame',
    'Content-Type: image/jpeg\r\nContent-Length: 4\r\n\r\nhtml']) {
    assert.throws(() => new MjpegDecoder('frame').push(enc.encode('--frame\r\n' + body)))
  }
})

test('malformed and oversize frame lengths are rejected before allocation', () => {
  for (const length of ['-1', 'NaN', '0', '8388609', '3.5']) {
    assert.throws(() => new MjpegDecoder('frame').push(enc.encode(`--frame\r\nContent-Length: ${length}\r\n\r\n`)))
  }
})

test('unbounded garbage and frame headers cannot grow indefinitely', () => {
  assert.throws(() => new MjpegDecoder('frame').push(new Uint8Array(8193)))
  assert.throws(() => new MjpegDecoder('frame').push(join(enc.encode('--frame\r\n'), new Uint8Array(8193))))
  assert.throws(() => new MjpegDecoder('frame').push(new Uint8Array(9 * 1024 * 1024)))
})
