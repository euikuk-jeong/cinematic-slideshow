import { buildInfoSections, formatDateTime, formatDuration, formatFileSize, formatResolution, type InfoSection } from '../mediaFormat';

describe('formatDuration (ms 입력)', () => {
  it.each([
    [0, '0:00'],
    [7000, '0:07'],
    [65000, '1:05'],
    [3600000, '60:00'],
    [3725000, '62:05'],
    [999, '0:00'],
    [1000, '0:01'],
  ])('%p ms -> %s', (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected);
  });

  it.each([null, undefined, -1, NaN, Infinity])('%p는 null', (ms) => {
    expect(formatDuration(ms as number | null)).toBeNull();
  });
});

describe('formatResolution', () => {
  it('formats width × height', () => expect(formatResolution(4000, 3000)).toBe('4000 × 3000'));
  it('shows - when either is missing', () => {
    expect(formatResolution(null, null)).toBe('-');
    expect(formatResolution(100, null)).toBe('-');
  });
});

describe('formatDateTime', () => {
  it('formats local time', () => expect(formatDateTime(new Date(2026, 9, 3, 7, 5).getTime())).toBe('2026-10-03 07:05'));
  it('shows - for null', () => expect(formatDateTime(null)).toBe('-'));
});

describe('formatFileSize', () => {
  it.each([
    [0, '0 B'],
    [1023, '1023 B'],
    [1024, '1.00 KB'],
    [3.5 * 1024 * 1024, '3.50 MB'],
    [25 * 1024 * 1024, '25.0 MB'],
    [2 * 1024 ** 3, '2.00 GB'],
  ])('%d → %s', (bytes, expected) => expect(formatFileSize(bytes)).toBe(expected));
  it('shows - for null', () => expect(formatFileSize(null)).toBe('-'));
});

describe('buildInfoSections', () => {
  const labels = {
    shape: (s: string) => s,
    rotation: (d: number) => `rot${d}`,
    metering: (k: string) => `m:${k}`,
    program: (k: string) => `p:${k}`,
    flash: (k: string) => `f:${k}`,
  };
  const photo = {
    filename: 'a.jpg',
    creationTime: new Date(2026, 0, 2, 3, 4).getTime(),
    modificationTime: new Date(2026, 1, 3, 4, 5).getTime(),
    width: 3000,
    height: 4000,
    durationMs: null,
    mediaKind: 'image' as const,
  };
  const noCodecs = { video: null, audio: null };
  const pairs = (sections: InfoSection[]) => sections.map((s) => s.rows.map((r) => [r.key, r.value]));

  it('lists file rows then shooting rows in the requested order', () => {
    const exif = {
      Make: 'samsung',
      Model: 'SM-S921N',
      Software: 'S921NKSU1',
      DateTimeOriginal: '2025:12:31 23:59:58',
      Orientation: 6,
      FocalLength: 5.4,
      ExposureTime: 0.008,
      ISOSpeedRatings: 50,
      ExposureBiasValue: 0,
      MeteringMode: 2,
      ExposureProgram: 2,
      Flash: 0,
    };
    expect(pairs(buildInfoSections(photo, { directory: '/storage/emulated/0/DCIM', sizeBytes: 2048, exif, codecs: noCodecs }, labels))).toEqual([
      [
        ['filename', 'a.jpg'],
        ['path', '/storage/emulated/0/DCIM'],
        ['fileSize', '2.00 KB'],
        ['fileDate', '2026-02-03 04:05'],
        ['resolution', '3000 × 4000'],
        ['orientation', 'portrait (rot90)'],
      ],
      [
        ['camera', 'SM-S921N (samsung)'],
        ['software', 'S921NKSU1'],
        ['captureTime', '2025-12-31 23:59'],
        ['focalLength', '5.4 mm'],
        ['shutterSpeed', '1/125 s'],
        ['iso', 'ISO 50'],
        ['exposureBias', '0 EV'],
        ['meteringMode', 'm:centerWeighted'],
        ['exposureProgram', 'p:normal'],
        ['flash', 'f:notFired'],
      ],
    ]);
  });

  it('shows - for every missing value', () => {
    const empty = { ...photo, filename: null, creationTime: null, modificationTime: null, width: null, height: null };
    const rows = buildInfoSections(empty, { directory: null, sizeBytes: null, exif: {}, codecs: noCodecs }, labels).flatMap((s) => s.rows);
    expect(rows).toHaveLength(16);
    expect(rows.every((r) => r.value === '-')).toBe(true);
  });

  it('falls back to the media store capture time without EXIF', () => {
    const rows = buildInfoSections(photo, { directory: null, sizeBytes: null, exif: {}, codecs: noCodecs }, labels).flatMap((s) => s.rows);
    expect(rows.find((r) => r.key === 'captureTime')?.value).toBe('2026-01-02 03:04');
  });

  it('marks only file-read values as loading', () => {
    const rows = buildInfoSections(photo, null, labels).flatMap((s) => s.rows);
    expect(rows.filter((r) => r.value !== '…').map((r) => r.key)).toEqual(['filename', 'fileDate', 'resolution']);
  });

  it('gives a video its duration and codecs but no camera rows', () => {
    const video = { ...photo, mediaKind: 'video' as const, durationMs: 65000 };
    const details = { directory: null, sizeBytes: null, exif: {}, codecs: { video: 'video/hevc', audio: null } };
    const sections = buildInfoSections(video, details, labels);
    expect(sections.map((s) => s.key)).toEqual(['file', 'video', 'shooting']);
    expect(pairs(sections)[1]).toEqual([
      ['duration', '1:05'],
      ['videoCodec', 'H.265 (HEVC)'],
      ['audioCodec', '-'],
    ]);
    expect(sections[2].rows.map((r) => r.key)).toEqual(['captureTime']);
  });
});
