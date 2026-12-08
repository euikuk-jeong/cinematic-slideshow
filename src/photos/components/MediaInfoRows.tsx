import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { GalleryItem } from '../galleryItem';
import { loadMediaDetails } from '../mediaDetails';
import { buildInfoSections, type MediaDetails } from '../mediaFormat';

/**
 * 정보 시트의 내용. 시트가 열릴 때 마운트되어 그 항목의 파일 정보·EXIF만 읽는다.
 * 항목이 바뀌면 호출 측이 key로 다시 마운트한다.
 */
export function MediaInfoRows({ item }: { item: GalleryItem }) {
  const { t } = useTranslation('gallery');
  const [details, setDetails] = useState<MediaDetails | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadMediaDetails(item.id, item.mediaKind === 'image').then((loaded) => {
      if (!cancelled) setDetails(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [item.id, item.mediaKind]);

  const sections = buildInfoSections(item, details, {
    shape: (shape) => t(`exifValue.shape.${shape}`),
    rotation: (degrees) => t('exifValue.rotation', { degrees }),
    metering: (key) => t(`exifValue.metering.${key}`),
    program: (key) => t(`exifValue.program.${key}`),
    flash: (key) => t(`exifValue.flash.${key}`),
  });

  return sections.map((section, i) => (
    <View key={section.key} style={[styles.section, i > 0 && styles.divided]}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {t(`infoSection.${section.key}`)}
      </Text>
      {section.rows.map((row) => (
        // 이름과 값을 화면 읽기 프로그램이 한 번에 읽도록 묶는다.
        <View key={row.key} accessible style={styles.row}>
          <Text style={styles.label}>{t(`info.${row.key}`)}</Text>
          <Text style={styles.value} testID={`viewer-info-${row.key}`}>
            {row.value}
          </Text>
        </View>
      ))}
    </View>
  ));
}

// 시트가 반투명이라 뒤에 흰 사진이 있어도 4.5:1 이상이 되는 밝은 글자색을 쓴다(PhotoViewerScreen의 SHEET_BACKGROUND 참고).
const styles = StyleSheet.create({
  section: {
    gap: 12,
  },
  divided: {
    marginTop: 16,
    paddingTop: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.4)',
  },
  sectionTitle: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 16,
  },
  label: {
    // 시스템 글자 크기를 키워도 값이 밀려나지 않게 한다.
    maxWidth: '45%',
    color: '#ddd8cf',
    fontSize: 14,
    lineHeight: 20,
  },
  value: {
    flex: 1,
    textAlign: 'right',
    color: '#fff',
    fontSize: 14,
    lineHeight: 20,
  },
});
