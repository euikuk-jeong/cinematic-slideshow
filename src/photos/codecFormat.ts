export interface TrackMimeTypes {
  video: string | null;
  audio: string | null;
}

// Android MediaFormat의 MIME → 흔히 쓰는 코덱 이름.
const CODEC_NAMES: Record<string, string> = {
  'video/avc': 'H.264 (AVC)',
  'video/hevc': 'H.265 (HEVC)',
  'video/av01': 'AV1',
  'video/x-vnd.on2.vp8': 'VP8',
  'video/x-vnd.on2.vp9': 'VP9',
  'video/mp4v-es': 'MPEG-4 Visual',
  'video/mpeg2': 'MPEG-2',
  'video/3gpp': 'H.263',
  'video/dolby-vision': 'Dolby Vision',
  'audio/mp4a-latm': 'AAC',
  'audio/mpeg': 'MP3',
  'audio/opus': 'Opus',
  'audio/vorbis': 'Vorbis',
  'audio/flac': 'FLAC',
  'audio/alac': 'ALAC',
  'audio/raw': 'PCM',
  'audio/ac3': 'Dolby Digital (AC-3)',
  'audio/eac3': 'Dolby Digital Plus (E-AC-3)',
  'audio/eac3-joc': 'Dolby Digital Plus (E-AC-3)',
  'audio/ac4': 'Dolby AC-4',
  'audio/3gpp': 'AMR-NB',
  'audio/amr-wb': 'AMR-WB',
};

/** 트랙 MIME을 코덱 이름으로. 모르는 형식은 `video/`·`audio/`를 뗀 원래 값. */
export function formatCodec(mimeType: string | null): string | null {
  if (!mimeType) return null;
  return CODEC_NAMES[mimeType.toLowerCase()] ?? mimeType.replace(/^(video|audio)\//, '');
}
