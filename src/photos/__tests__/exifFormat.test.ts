import {
  exifRotation,
  flashKey,
  formatCamera,
  formatExifDate,
  formatExposureBias,
  formatFocalLength,
  formatIso,
  formatShutterSpeed,
  formatSoftware,
  meteringKey,
  programKey,
} from '../exifFormat';

describe('camera / software', () => {
  it('joins model and maker, or shows whichever exists', () => {
    expect(formatCamera({ Make: 'Canon', Model: 'EOS R6' })).toBe('EOS R6 (Canon)');
    expect(formatCamera({ Model: 'EOS R6' })).toBe('EOS R6');
    expect(formatCamera({ Make: 'Canon' })).toBe('Canon');
    expect(formatCamera({})).toBeNull();
  });
  it('drops padding and treats blank text as missing', () => {
    expect(formatCamera({ Model: 'X100\0\0 ', Make: '   ' })).toBe('X100');
    expect(formatSoftware({ Software: '\0' })).toBeNull();
  });
});

describe('formatExifDate', () => {
  it('keeps the recorded wall-clock time', () =>
    expect(formatExifDate({ DateTimeOriginal: '2026:10:03 07:05:09' })).toBe('2026-10-03 07:05'));
  it.each(['0000:00:00 00:00:00', '    :  :     :  :  ', ''])('treats %j as missing', (value) =>
    expect(formatExifDate({ DateTimeOriginal: value })).toBeNull()
  );
});

describe('formatShutterSpeed', () => {
  it.each([
    [0.008, '1/125 s'],
    [1 / 8000, '1/8000 s'],
    [0.25, '1/4 s'],
    [0.4, '0.4 s'],
    [1, '1 s'],
    [2.5, '2.5 s'],
    [30, '30 s'],
  ])('%d → %s', (seconds, expected) => expect(formatShutterSpeed({ ExposureTime: seconds })).toBe(expected));
  it('falls back to the APEX value', () => expect(formatShutterSpeed({ ShutterSpeedValue: 6 })).toBe('1/64 s'));
  it('treats 0 and absence as missing', () => {
    expect(formatShutterSpeed({ ExposureTime: 0 })).toBeNull();
    expect(formatShutterSpeed({})).toBeNull();
  });
});

test('focal length and ISO treat 0 as missing', () => {
  expect(formatFocalLength({ FocalLength: 50 })).toBe('50 mm');
  expect(formatFocalLength({ FocalLength: 0 })).toBeNull();
  expect(formatIso({ ISOSpeedRatings: 800 })).toBe('ISO 800');
  expect(formatIso({ ISOSpeedRatings: 0 })).toBeNull();
});

test('exposure bias keeps 0 as a real value and shows the sign', () => {
  expect(formatExposureBias({ ExposureBiasValue: 0 })).toBe('0 EV');
  expect(formatExposureBias({ ExposureBiasValue: -0.001 })).toBe('0 EV');
  expect(formatExposureBias({ ExposureBiasValue: 1 / 3 })).toBe('+0.33 EV');
  expect(formatExposureBias({ ExposureBiasValue: -1 })).toBe('-1 EV');
  expect(formatExposureBias({})).toBeNull();
});

test('metering and program treat 0 and undefined codes as missing', () => {
  expect(meteringKey({ MeteringMode: 5 })).toBe('pattern');
  expect(meteringKey({ MeteringMode: 255 })).toBe('other');
  expect(meteringKey({ MeteringMode: 0 })).toBeNull();
  expect(meteringKey({ MeteringMode: 99 })).toBeNull();
  expect(programKey({ ExposureProgram: 1 })).toBe('manual');
  expect(programKey({ ExposureProgram: 0 })).toBeNull();
  expect(programKey({})).toBeNull();
});

test('flash reads the bit field', () => {
  expect(flashKey({ Flash: 0x19 })).toBe('fired');
  expect(flashKey({ Flash: 0x10 })).toBe('notFired');
  expect(flashKey({ Flash: 0x20 })).toBe('unavailable');
  expect(flashKey({})).toBeNull();
});

test('orientation 0 (tag absent) is missing, 1 is no rotation', () => {
  expect(exifRotation({ Orientation: 0 })).toBeNull();
  expect([1, 3, 6, 8].map((Orientation) => exifRotation({ Orientation }))).toEqual([0, 180, 90, 270]);
});
