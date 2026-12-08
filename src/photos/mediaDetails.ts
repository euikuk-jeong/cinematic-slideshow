import { File } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';

import { uriToFilePath } from './directMove';
import type { TrackMimeTypes } from './codecFormat';
import type { ExifTags } from './exifFormat';
import type { MediaDetails } from './mediaFormat';
import { getVideoTrackMimeTypes } from './videoCodecs';

const NO_CODECS: TrackMimeTypes = { video: null, audio: null };

/**
 * 정보 시트용으로 항목 하나의 경로·크기와 EXIF(사진)·코덱(영상)을 읽는다. 하나를 읽지 못해도 나머지는 보여 줄 수 있도록
 * 따로 실패 처리한다(EXIF를 지원하지 않는 형식 등).
 */
export async function loadMediaDetails(id: string, isImage: boolean): Promise<MediaDetails> {
  const asset = new MediaLibrary.Asset(id);
  const [file, exif, codecs] = await Promise.all([
    asset
      .getUri()
      .then((uri) => ({
        directory: uriToFilePath(uri)?.replace(/\/[^/]*$/, '') || null,
        sizeBytes: new File(uri).size,
      }))
      .catch((e) => {
        console.warn(`[mediaDetails] failed to read file info for ${id}`, e);
        return { directory: null, sizeBytes: null };
      }),
    isImage
      ? asset.getExif().catch((e): ExifTags => {
          console.warn(`[mediaDetails] getExif failed for ${id}`, e);
          return {};
        })
      : {},
    isImage
      ? NO_CODECS
      : getVideoTrackMimeTypes(id).catch((e) => {
          console.warn(`[mediaDetails] failed to read codecs for ${id}`, e);
          return NO_CODECS;
        }),
  ]);
  return { ...file, exif, codecs };
}
