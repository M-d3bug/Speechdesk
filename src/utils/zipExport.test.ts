import assert from 'node:assert/strict';
import test from 'node:test';
import {buildStoreZipBytes, crc32, dedupeArchiveName} from './zipExport.ts';

test('crc32 matches standard IEEE 802.3 vector', () => {
  const bytes = new TextEncoder().encode('123456789');
  assert.equal(crc32(bytes), 0xcbf43926);
});

test('dedupeArchiveName preserves extension and increments suffixes', () => {
  const used = new Set<string>();
  assert.equal(dedupeArchiveName('clip.txt', used), 'clip.txt');
  assert.equal(dedupeArchiveName('clip.txt', used), 'clip (2).txt');
  assert.equal(dedupeArchiveName('clip.txt', used), 'clip (3).txt');
  assert.equal(dedupeArchiveName('archive.processed.wav', used), 'archive.processed.wav');
  assert.equal(dedupeArchiveName('archive.processed.wav', used), 'archive.processed (2).wav');
});

test('buildStoreZipBytes encodes UTF-8 filenames, CRC-32, and valid PKZIP structure', () => {
  const archive = buildStoreZipBytes([
    {name: 'hello.txt', data: 'world'},
    {name: 'مقطع.txt', data: 'مرحبا'},
  ]);
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);

  // First Local File Header signature PK\x03\x04
  assert.equal(view.getUint32(0, true), 0x04034b50);
  // UTF-8 filename flag (bit 11 = 0x0800)
  assert.equal(view.getUint16(6, true) & 0x0800, 0x0800);

  // End of Central Directory signature PK\x05\x06 at last 22 bytes
  const eocdOffset = archive.length - 22;
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50);
  assert.equal(view.getUint16(eocdOffset + 8, true), 2);
  assert.equal(view.getUint16(eocdOffset + 10, true), 2);

  // Central directory starts at offset stored in EOCD+16
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  assert.equal(view.getUint32(cdOffset, true), 0x02014b50);
});
