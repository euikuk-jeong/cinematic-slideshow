package expo.modules.mediainfo

import android.content.Context
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * 영상 파일의 코덱 정보. expo-video는 음성 트랙의 코덱을 알려주지 않고 expo-media-library에는 코덱 API가 없어
 * 직접 읽는다. 컨테이너 헤더만 읽고 디코더는 만들지 않는다.
 */
class MediaInfoModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("MediaInfo")

    /** 첫 번째 영상·음성 트랙의 MIME(`video/hevc`, `audio/mp4a-latm`). 트랙이 없으면 null. */
    AsyncFunction("getTrackMimeTypes") Coroutine { uri: Uri ->
      withContext(Dispatchers.IO) { readTrackMimeTypes(uri) }
    }
  }

  private fun readTrackMimeTypes(uri: Uri): Map<String, String?> {
    val extractor = MediaExtractor()
    try {
      extractor.setDataSource(context, uri, null)
      val mimeTypes = (0 until extractor.trackCount).mapNotNull { index ->
        extractor.getTrackFormat(index).getString(MediaFormat.KEY_MIME)
      }
      return mapOf(
        "video" to mimeTypes.firstOrNull { it.startsWith("video/") },
        "audio" to mimeTypes.firstOrNull { it.startsWith("audio/") }
      )
    } finally {
      extractor.release()
    }
  }
}
