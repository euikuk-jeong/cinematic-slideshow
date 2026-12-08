import { formatCodec, type TrackMimeTypes } from './codecFormat';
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
  type ExifTags,
  type FlashKey,
  type MeteringKey,
  type ProgramKey,
} from './exifFormat';

/** 영상 길이(밀리초)를 m:ss로. 시간 단위 없이 분이 60을 넘어도 그대로 이어서 표시한다. */
export function formatDuration(ms: number | null | undefined): string | null {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return null;
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatResolution(width: number | null, height: number | null): string {
  if (width == null || height == null) return '-';
  return `${width} × ${height}`;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 로컬 시간 기준 `YYYY-MM-DD HH:mm`. */
export function formatDateTime(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '-';
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value < 10 ? 2 : 1)} ${units[unit]}`;
}

export type InfoRowKey =
  | 'filename'
  | 'path'
  | 'fileSize'
  | 'fileDate'
  | 'resolution'
  | 'orientation'
  | 'duration'
  | 'videoCodec'
  | 'audioCodec'
  | 'camera'
  | 'software'
  | 'captureTime'
  | 'focalLength'
  | 'shutterSpeed'
  | 'iso'
  | 'exposureBias'
  | 'meteringMode'
  | 'exposureProgram'
  | 'flash';

export interface InfoRow {
  key: InfoRowKey;
  value: string;
}

export interface InfoSection {
  key: 'file' | 'video' | 'shooting';
  rows: InfoRow[];
}

export interface InfoSource {
  filename: string | null;
  creationTime: number | null;
  modificationTime: number | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  mediaKind: 'image' | 'video';
}

/** 정보 시트를 열 때 그 항목 하나만 파일에서 읽어 오는 값. */
export interface MediaDetails {
  /** 파일이 들어 있는 폴더의 절대 경로. */
  directory: string | null;
  sizeBytes: number | null;
  /** 영상이거나 읽지 못했으면 빈 객체. */
  exif: ExifTags;
  /** 사진이거나 읽지 못했으면 둘 다 null. */
  codecs: TrackMimeTypes;
}

/** 번역이 필요한 값의 문구. 화면이 i18n으로 채운다. */
export interface InfoLabels {
  shape: (shape: 'landscape' | 'portrait' | 'square') => string;
  rotation: (degrees: number) => string;
  metering: (key: MeteringKey) => string;
  program: (key: ProgramKey) => string;
  flash: (key: FlashKey) => string;
}

const LOADING = '…';

/** 화면에 보이는 모양(가로/세로)과, EXIF에 회전이 기록돼 있으면 그 각도. */
function formatOrientation(item: InfoSource, exif: ExifTags, labels: InfoLabels): string {
  // width/height는 MediaStore 회전값이 이미 반영된 표시 크기다.
  const { width, height } = item;
  const shape = width && height ? labels.shape(width === height ? 'square' : width > height ? 'landscape' : 'portrait') : null;
  const degrees = exifRotation(exif);
  const rotation = degrees ? labels.rotation(degrees) : null;
  if (shape && rotation) return `${shape} (${rotation})`;
  return shape ?? rotation ?? '-';
}

/**
 * 정보 시트의 묶음별 행(파일 / 영상이면 영상 / 촬영). 값이 없으면 `-`, details를 아직 읽는 중(null)이면
 * 파일에서 읽는 값만 `…`. 영상에는 EXIF가 없어 촬영 정보에 촬영 날짜만 둔다. GPS는 표시하지 않는다.
 */
export function buildInfoSections(item: InfoSource, details: MediaDetails | null, labels: InfoLabels): InfoSection[] {
  const read = (pick: (d: MediaDetails) => string | null): string => (details ? (pick(details) ?? '-') : LOADING);

  const file: InfoRow[] = [
    { key: 'filename', value: item.filename ?? '-' },
    { key: 'path', value: read((d) => d.directory) },
    { key: 'fileSize', value: read((d) => formatFileSize(d.sizeBytes)) },
    { key: 'fileDate', value: formatDateTime(item.modificationTime) },
    { key: 'resolution', value: formatResolution(item.width, item.height) },
    { key: 'orientation', value: read((d) => formatOrientation(item, d.exif, labels)) },
  ];

  // EXIF 촬영일이 없으면 미디어 저장소가 아는 촬영 시각을 쓴다.
  const captureTime: InfoRow = {
    key: 'captureTime',
    value: read((d) => formatExifDate(d.exif) ?? formatDateTime(item.creationTime)),
  };
  if (item.mediaKind === 'video') {
    return [
      { key: 'file', rows: file },
      {
        key: 'video',
        rows: [
          { key: 'duration', value: formatDuration(item.durationMs) ?? '-' },
          { key: 'videoCodec', value: read((d) => formatCodec(d.codecs.video)) },
          { key: 'audioCodec', value: read((d) => formatCodec(d.codecs.audio)) },
        ],
      },
      { key: 'shooting', rows: [captureTime] },
    ];
  }

  const translated = <K>(key: K | null, label: (key: K) => string) => (key === null ? null : label(key));
  return [
    { key: 'file', rows: file },
    {
      key: 'shooting',
      rows: [
        { key: 'camera', value: read((d) => formatCamera(d.exif)) },
        { key: 'software', value: read((d) => formatSoftware(d.exif)) },
        captureTime,
        { key: 'focalLength', value: read((d) => formatFocalLength(d.exif)) },
        { key: 'shutterSpeed', value: read((d) => formatShutterSpeed(d.exif)) },
        { key: 'iso', value: read((d) => formatIso(d.exif)) },
        { key: 'exposureBias', value: read((d) => formatExposureBias(d.exif)) },
        { key: 'meteringMode', value: read((d) => translated(meteringKey(d.exif), labels.metering)) },
        { key: 'exposureProgram', value: read((d) => translated(programKey(d.exif), labels.program)) },
        { key: 'flash', value: read((d) => translated(flashKey(d.exif), labels.flash)) },
      ],
    },
  ];
}
