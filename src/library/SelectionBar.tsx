import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { ThemeColors } from '../theme/colors';
import { useAppTheme } from '../theme/ThemeContext';

interface SelectionBarProps {
  count: number;
  /** 작업이 진행 중이면 모든 버튼을 막는다(시스템 다이얼로그가 떠 있는 동안 중복 실행 방지). */
  busy: boolean;
  onCancel: () => void;
  onSelectAll: () => void;
  /** 즐겨찾기 추가/해제(앨범 목록 전용). 선택한 앨범이 모두 즐겨찾기면 해제, 아니면 추가 버튼이 된다. */
  favorite?: { allFavorites: boolean; disabled: boolean; onPress: () => void };
}

interface SelectionActionBarProps {
  count: number;
  busy: boolean;
  /** 이동·복사·삭제 — 파일 관리를 지원하지 않는 환경(앨범 목록)에서는 넘기지 않는다. 없으면 버튼이 없다. */
  onMove?: () => void;
  onCopy?: () => void;
  onDelete?: () => void;
  /** 이름 변경 — 앨범 선택 모드에서 앨범이 정확히 1개 선택됐을 때만 넘긴다. 없으면 버튼이 없다. */
  onRename?: () => void;
}

interface ActionProps {
  testID: string;
  label: string;
  onPress: () => void;
  disabled: boolean;
  styles: ReturnType<typeof createStyles>;
}

function Action({ testID, label, onPress, disabled, styles }: ActionProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={8}
      style={styles.textButton}
      onPress={onPress}
    >
      <Text style={[styles.actionText, disabled && styles.disabledText]}>{label}</Text>
    </Pressable>
  );
}

/**
 * 선택 모드 상단 바: 해제 · 선택 개수 (· 즐겨찾기) · 전체 선택. 툴바 자리를 대신하며 **높이가 툴바와 같아야** 한다 —
 * 다르면 선택 모드에 들어갈 때 목록이 밀려 길게 누른 항목이 손가락 밑에서 벗어난다. 파일 작업은
 * `SelectionActionBar`가 목록 아래에 둔다. 갤러리(사진·영상 선택)와 앨범 목록(앨범 선택)이 함께 쓴다.
 */
export function SelectionBar({ count, busy, onCancel, onSelectAll, favorite }: SelectionBarProps) {
  const { colors: c } = useAppTheme();
  const { t } = useTranslation('gallery');
  const styles = useMemo(() => createStyles(c), [c]);

  return (
    <View testID="selection-bar" style={styles.topBar}>
      <Pressable
        testID="selection-cancel"
        accessibilityRole="button"
        accessibilityLabel={t('selectionCancel')}
        disabled={busy}
        hitSlop={8}
        style={styles.iconButton}
        onPress={onCancel}
      >
        <Text style={styles.iconText}>✕</Text>
      </Pressable>
      <Text testID="selection-count" style={styles.count} numberOfLines={1}>
        {t('selectionCount', { count })}
      </Text>
      {favorite ? (
        <Action
          testID="selection-favorite"
          label={t(favorite.allFavorites ? 'favoriteRemoveAction' : 'favoriteAddAction')}
          onPress={favorite.onPress}
          disabled={busy || count === 0 || favorite.disabled}
          styles={styles}
        />
      ) : null}
      <Action testID="selection-select-all" label={t('selectAll')} onPress={onSelectAll} disabled={busy} styles={styles} />
    </View>
  );
}

/**
 * 선택 모드 하단 바: 이동 · 복사 · 삭제 (· 이름 변경). 목록 아래에 두어 나타나도 콘텐츠 위치가 바뀌지 않는다.
 * 파일 작업을 지원하지 않는 환경(앨범 목록, Android 10 이하)에서는 아무것도 그리지 않는다.
 */
export function SelectionActionBar({ count, busy, onMove, onCopy, onDelete, onRename }: SelectionActionBarProps) {
  const { colors: c } = useAppTheme();
  const { t } = useTranslation('gallery');
  const styles = useMemo(() => createStyles(c), [c]);
  const disabled = busy || count === 0;

  if (!onMove && !onCopy && !onDelete && !onRename) return null;

  return (
    <View testID="selection-action-bar" style={styles.bottomBar}>
      {onMove ? (
        <Action testID="selection-move" label={t('moveAction')} onPress={onMove} disabled={disabled} styles={styles} />
      ) : null}
      {onCopy ? (
        <Action testID="selection-copy" label={t('copyAction')} onPress={onCopy} disabled={disabled} styles={styles} />
      ) : null}
      {onDelete ? (
        <Action testID="selection-delete" label={t('deleteAction')} onPress={onDelete} disabled={disabled} styles={styles} />
      ) : null}
      {onRename ? (
        <Action testID="selection-rename" label={t('renameAction')} onPress={onRename} disabled={disabled} styles={styles} />
      ) : null}
    </View>
  );
}

function createStyles(c: ThemeColors) {
  return StyleSheet.create({
    // minHeight·테두리는 LibraryToolbar의 bar와 같아야 한다.
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: 52,
      paddingHorizontal: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.hairline,
      backgroundColor: c.background,
    },
    bottomBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-around',
      gap: 4,
      minHeight: 52,
      paddingHorizontal: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.hairline,
      backgroundColor: c.background,
    },
    iconButton: {
      width: 40,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
    },
    iconText: {
      fontSize: 18,
      color: c.ink,
    },
    count: {
      flex: 1,
      fontSize: 15,
      fontWeight: '600',
      color: c.ink,
    },
    textButton: {
      minHeight: 40,
      paddingHorizontal: 12,
      justifyContent: 'center',
    },
    actionText: {
      fontSize: 14,
      fontWeight: '600',
      color: c.accent,
    },
    disabledText: {
      opacity: 0.4,
    },
  });
}
