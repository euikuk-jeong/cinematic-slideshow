import { formatCodec } from '../codecFormat';

test.each([
  ['video/hevc', 'H.265 (HEVC)'],
  ['video/avc', 'H.264 (AVC)'],
  ['audio/mp4a-latm', 'AAC'],
  ['audio/MPEG', 'MP3'],
  ['video/x-new', 'x-new'],
  [null, null],
  ['', null],
])('%s → %s', (mime, expected) => expect(formatCodec(mime)).toBe(expected));
