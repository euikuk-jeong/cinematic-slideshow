import { requireOptionalNativeModule } from 'expo-modules-core';

import type { TrackMimeTypes } from './codecFormat';

interface NativeMediaInfo {
  getTrackMimeTypes(uri: string): Promise<TrackMimeTypes>;
}

/** 영상의 영상·음성 트랙 MIME. 로컬 네이티브 모듈(modules/media-info)이 없는 빌드에서는 둘 다 null. */
export async function getVideoTrackMimeTypes(assetId: string): Promise<TrackMimeTypes> {
  // import 시점이 아니라 호출 시점에 찾는다(mediaTrash와 같은 방식).
  const native = requireOptionalNativeModule<NativeMediaInfo>('MediaInfo');
  return native ? native.getTrackMimeTypes(assetId) : { video: null, audio: null };
}
