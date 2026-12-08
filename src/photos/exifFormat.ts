/** `Asset.getExif()`가 돌려주는 태그 묶음. 없는 태그는 키 자체가 없다. */
export type ExifTags = Record<string, unknown>;

/** 번역이 필요한 값은 `gallery` 네임스페이스의 `exifValue.*` 키로 돌려준다. */
export type MeteringKey = 'average' | 'centerWeighted' | 'spot' | 'multiSpot' | 'pattern' | 'partial' | 'other';
export type ProgramKey =
  | 'manual'
  | 'normal'
  | 'aperturePriority'
  | 'shutterPriority'
  | 'creative'
  | 'action'
  | 'portrait'
  | 'landscape';
export type FlashKey = 'fired' | 'notFired' | 'unavailable';

function num(exif: ExifTags, tag: string): number | null {
  const value = exif[tag];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function text(exif: ExifTags, tag: string): string | null {
  const value = exif[tag];
  if (typeof value !== 'string') return null;
  // 카메라에 따라 고정 길이 칸을 NUL로 채워 넣는다.
  return value.replace(/\0/g, '').trim() || null;
}

/** 소수점 이하 불필요한 0을 뗀 문자열. */
function trimNumber(value: number, digits: number): string {
  return String(Number(value.toFixed(digits)));
}

/** `모델 (제조사)`. 하나만 있으면 있는 것만. */
export function formatCamera(exif: ExifTags): string | null {
  const model = text(exif, 'Model');
  const make = text(exif, 'Make');
  if (model && make) return `${model} (${make})`;
  return model ?? make;
}

export function formatSoftware(exif: ExifTags): string | null {
  return text(exif, 'Software');
}

/** EXIF 촬영일(`YYYY:MM:DD HH:mm:ss`)을 `YYYY-MM-DD HH:mm`으로. 시간대 변환 없이 카메라에 찍힌 시각 그대로. */
export function formatExifDate(exif: ExifTags): string | null {
  const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/.exec(text(exif, 'DateTimeOriginal') ?? '');
  if (!match || match[1] === '0000') return null;
  return `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}`;
}

export function formatFocalLength(exif: ExifTags): string | null {
  const mm = num(exif, 'FocalLength');
  return mm !== null && mm > 0 ? `${trimNumber(mm, 2)} mm` : null;
}

export function formatShutterSpeed(exif: ExifTags): string | null {
  let seconds = num(exif, 'ExposureTime');
  if (seconds === null) {
    // ShutterSpeedValue는 APEX 값이다: 노출 시간 = 2^-v.
    const apex = num(exif, 'ShutterSpeedValue');
    seconds = apex === null ? null : 2 ** -apex;
  }
  if (seconds === null || seconds <= 0) return null;
  // 0.3초 이상은 카메라 표기 관례대로 소수로 쓴다(0.4초를 1/3으로 반올림하면 틀린 값이 된다).
  return seconds >= 0.3 ? `${trimNumber(seconds, 1)} s` : `1/${Math.round(1 / seconds)} s`;
}

export function formatIso(exif: ExifTags): string | null {
  const iso = num(exif, 'ISOSpeedRatings');
  return iso !== null && iso > 0 ? `ISO ${iso}` : null;
}

export function formatExposureBias(exif: ExifTags): string | null {
  const ev = num(exif, 'ExposureBiasValue');
  if (ev === null) return null;
  const rounded = Number(ev.toFixed(2));
  return `${rounded > 0 ? '+' : ''}${rounded === 0 ? 0 : rounded} EV`;
}

const METERING: Record<number, MeteringKey> = {
  1: 'average',
  2: 'centerWeighted',
  3: 'spot',
  4: 'multiSpot',
  5: 'pattern',
  6: 'partial',
  255: 'other',
};

export function meteringKey(exif: ExifTags): MeteringKey | null {
  return METERING[num(exif, 'MeteringMode') ?? 0] ?? null;
}

const PROGRAM: Record<number, ProgramKey> = {
  1: 'manual',
  2: 'normal',
  3: 'aperturePriority',
  4: 'shutterPriority',
  5: 'creative',
  6: 'action',
  7: 'portrait',
  8: 'landscape',
};

export function programKey(exif: ExifTags): ProgramKey | null {
  return PROGRAM[num(exif, 'ExposureProgram') ?? 0] ?? null;
}

/** Flash는 비트 필드다: bit 0 = 발광, bit 5 = 플래시 기능 없음. */
export function flashKey(exif: ExifTags): FlashKey | null {
  const flash = num(exif, 'Flash');
  if (flash === null) return null;
  if (flash & 0x01) return 'fired';
  return flash & 0x20 ? 'unavailable' : 'notFired';
}

/** EXIF Orientation(1~8)의 회전 각도. 태그가 없으면(androidx ExifInterface는 0으로 채운다) null. */
export function exifRotation(exif: ExifTags): 0 | 90 | 180 | 270 | null {
  switch (num(exif, 'Orientation')) {
    case 1:
    case 2:
      return 0;
    case 3:
    case 4:
      return 180;
    case 5:
    case 6:
      return 90;
    case 7:
    case 8:
      return 270;
    default:
      return null;
  }
}
