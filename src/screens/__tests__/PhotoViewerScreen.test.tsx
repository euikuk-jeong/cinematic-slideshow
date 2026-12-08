import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';

import { PhotoViewerScreen } from '../PhotoViewerScreen';
import * as db from '../../db/client';
import { clearPhotoUriCache } from '../../photos/usePhotoUri';

// 삭제·이동은 네이티브를 직접 부르므로 경계 모듈째 대체한다(실제 로직은 photos/__tests__/mediaMutations.test.ts).
const mockIsFileManagementAvailable = jest.fn(() => false);
const mockRunMediaMutation = jest.fn();
jest.mock('../../photos/mediaMutations', () => ({
  isCopyMutation: (m: { kind: string }) => m.kind.startsWith('copy'),
  movesToTrash: () => false,
  isFileManagementAvailable: () => mockIsFileManagementAvailable(),
  runMediaMutation: (...args: unknown[]) => mockRunMediaMutation(...args),
}));

jest.mock('../../db/client', () => ({
  getAppSetting: jest.fn(),
  getAlbumByDeviceId: jest.fn(),
  insertAlbum: jest.fn(),
  upsertSlideshowSettings: jest.fn(),
}));

interface FakeMeta {
  id: string;
  filename: string | null;
  mediaType: 'image' | 'video';
  width: number | null;
  height: number | null;
  duration: number | null;
  creationTime: number | null;
  modificationTime: number | null;
}

let mockQueryResult: FakeMeta[] = [];
let mockQueryImpl: (() => Promise<FakeMeta[]>) | null = null;
const mockGetUri = jest.fn();
const mockGetExif = jest.fn();
let mockFileSize: number | null = null;

const mockGetTrackMimeTypes = jest.fn();
jest.mock('../../photos/videoCodecs', () => ({
  getVideoTrackMimeTypes: (id: string) => mockGetTrackMimeTypes(id),
}));

jest.mock('expo-file-system', () => ({
  File: jest.fn().mockImplementation(() => ({ size: mockFileSize })),
}));

jest.mock('expo-media-library', () => ({
  Album: jest.fn().mockImplementation((id: string) => ({ id })),
  Query: jest.fn().mockImplementation(() => {
    const q = {
      album: jest.fn().mockReturnThis(),
      within: jest.fn().mockReturnThis(),
      exeForMetadata: () => (mockQueryImpl ? mockQueryImpl() : Promise.resolve(mockQueryResult)),
    };
    return q;
  }),
  Asset: jest.fn().mockImplementation((id: string) => ({ getUri: () => mockGetUri(id), getExif: () => mockGetExif(id) })),
  AssetField: { MEDIA_TYPE: 'mediaType' },
  MediaType: { IMAGE: 'image', VIDEO: 'video' },
}));

const mockGoBack = jest.fn();
const mockSetOptions = jest.fn();

function img(id: string, creationTime: number, extra: Partial<FakeMeta> = {}): FakeMeta {
  return { id, filename: `${id}.jpg`, mediaType: 'image', width: 4000, height: 3000, duration: null, creationTime, modificationTime: 1, ...extra };
}

function props(overrides: Record<string, unknown> = {}) {
  return {
    route: {
      params: {
        deviceAlbumId: 'album-1',
        displayName: '여행 사진',
        initialAssetId: 'p3',
        sortCriterion: 'creation_time',
        sortDirection: 'asc',
        viewMode: 'grid',
        ...overrides,
      },
    },
    navigation: { goBack: mockGoBack, setOptions: mockSetOptions },
  } as any;
}

// asc 정렬 시 p1..p5 순서
const fiveItems = () => ['p1', 'p2', 'p3', 'p4', 'p5'].map((id, i) => img(id, (i + 1) * 100));

beforeEach(() => {
  jest.clearAllMocks();
  mockIsFileManagementAvailable.mockReturnValue(false);
  clearPhotoUriCache();
  mockQueryImpl = null;
  mockQueryResult = fiveItems();
  mockGetUri.mockImplementation((id: string) => Promise.resolve(`file:///${id}.jpg`));
  mockGetExif.mockResolvedValue({});
  mockGetTrackMimeTypes.mockResolvedValue({ video: null, audio: null });
  mockFileSize = null;
});

function pageIds(): string[] {
  return screen
    .queryAllByTestId(/^viewer-page-(?!error|retry)/)
    .map((n) => n.props.testID.replace('viewer-page-', ''));
}

async function swipeTo(pageIndex: number) {
  await fireEvent(screen.getByTestId('viewer-pager'), 'momentumScrollEnd', {
    nativeEvent: { contentOffset: { x: pageIndex * 750 } },
  });
}

describe('페이징', () => {
  test('initialAssetId 위치로 열리고 N/총수를 표시한다', async () => {
    await render(<PhotoViewerScreen {...props()} />);
    expect(await screen.findByTestId('viewer-position')).toHaveTextContent('3 / 5');
    expect(screen.getByTestId('viewer-title')).toHaveTextContent('p3.jpg');
  });

  test('스와이프로 다음/이전 항목으로 이동하고 양 끝에서 멈춘다', async () => {
    await render(<PhotoViewerScreen {...props()} />);
    await screen.findByTestId('viewer-position');
    await swipeTo(3);
    expect(screen.getByTestId('viewer-position')).toHaveTextContent('4 / 5');
    await swipeTo(4);
    expect(screen.getByTestId('viewer-position')).toHaveTextContent('5 / 5');
    await swipeTo(99);
    expect(screen.getByTestId('viewer-position')).toHaveTextContent('5 / 5');
    await swipeTo(0);
    expect(screen.getByTestId('viewer-position')).toHaveTextContent('1 / 5');
    await swipeTo(-3);
    expect(screen.getByTestId('viewer-position')).toHaveTextContent('1 / 5');
  });

  test('날짜별 보기 + 촬영시간 오름차순이면 화면에 표시된 순서(섹션 최신 날짜 먼저)를 따른다', async () => {
    const d = (day: number, h: number) => new Date(2026, 9, day, h).getTime();
    mockQueryResult = [img('a', d(1, 9)), img('b', d(1, 10)), img('c', d(2, 9))];
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'c', viewMode: 'date' })} />);
    expect(await screen.findByTestId('viewer-position')).toHaveTextContent('1 / 3'); // 날짜별: c(10/2)가 먼저
    await swipeTo(1);
    expect(screen.getByTestId('viewer-title')).toHaveTextContent('a.jpg');
  });

  test('검색 중에 열었으면 검색 결과 안에서만 이전/다음으로 이동한다', async () => {
    mockQueryResult = [
      img('a', 100, { filename: 'beach_1.jpg' }),
      img('b', 200, { filename: 'city.jpg' }),
      img('c', 300, { filename: 'Beach_2.jpg' }),
      img('d', 400, { filename: 'beach_3.jpg' }),
    ];
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'c', searchQuery: 'beach' })} />);
    expect(await screen.findByTestId('viewer-position')).toHaveTextContent('2 / 3');
    await swipeTo(0);
    expect(screen.getByTestId('viewer-title')).toHaveTextContent('beach_1.jpg');
    await swipeTo(1);
    await swipeTo(2);
    expect(screen.getByTestId('viewer-title')).toHaveTextContent('beach_3.jpg');
    await swipeTo(3);
    expect(screen.getByTestId('viewer-position')).toHaveTextContent('3 / 3');
  });

  test('searchQuery가 없거나 비어 있으면 앨범 전체를 순회한다', async () => {
    await render(<PhotoViewerScreen {...props({ searchQuery: '' })} />);
    expect(await screen.findByTestId('viewer-position')).toHaveTextContent('3 / 5');
  });

  test('현재 ±2장만 실제 페이지로 마운트하고 나머지는 빈 자리다', async () => {
    mockQueryResult = Array.from({ length: 12 }, (_, i) => img(`m${i}`, (i + 1) * 100));
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'm6' })} />);
    await screen.findByTestId('viewer-position');
    // 현재(m6) ±2 = m4..m8 만 실제 페이지. (jest의 VirtualizedList는 initialScrollIndex 앞쪽을
    // 그리지 않으므로 "범위 안에 있다"와 "범위 밖은 하나도 없다"로 단언한다.)
    await waitFor(() => expect(pageIds()).toContain('m6'));
    const inWindow = (ids: string[], allowed: string[]) => ids.every((id) => allowed.includes(id));
    expect(inWindow(pageIds(), ['m4', 'm5', 'm6', 'm7', 'm8'])).toBe(true);
    await swipeTo(8);
    await waitFor(() => expect(pageIds()).toContain('m8'));
    expect(inWindow(pageIds(), ['m6', 'm7', 'm8', 'm9', 'm10'])).toBe(true);
    expect(pageIds()).not.toContain('m4');
  });

  test('항목이 없으면 안내를 보여주고 크래시하지 않는다', async () => {
    mockQueryResult = [];
    await render(<PhotoViewerScreen {...props()} />);
    expect(await screen.findByText('표시할 사진이 없습니다')).toBeTruthy();
  });

  test('initialAssetId가 목록에 없으면 처음부터 열리고 안내를 표시한다', async () => {
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'gone' })} />);
    expect(await screen.findByTestId('viewer-position')).toHaveTextContent('1 / 5');
    expect(screen.getByTestId('viewer-not-found-notice')).toBeTruthy();
  });

  test('사진·영상 혼합 시 영상 페이지는 사진 뷰와 구분된다', async () => {
    mockQueryResult = [img('p1', 100), { ...img('v1', 200), mediaType: 'video', duration: 5000 }];
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'v1' })} />);
    expect(await screen.findByTestId('viewer-v1-video')).toBeTruthy();
    expect(screen.queryByTestId('viewer-v1-image')).toBeNull();
  });
});

describe('영상 외부 플레이어', () => {
  test('뷰어의 영상 페이지는 해당 에셋 id(content URI)로 외부 플레이어를 연다', async () => {
    const { Platform } = jest.requireActual('react-native');
    const { startActivityAsync } = jest.requireMock('expo-intent-launcher') as { startActivityAsync: jest.Mock };
    const originalOS = Platform.OS;
    Platform.OS = 'android';
    startActivityAsync.mockClear();
    const videoId = 'content://media/external/video/media/9';
    mockQueryResult = [{ ...img(videoId, 100), mediaType: 'video', duration: 5000 }];
    try {
      await render(<PhotoViewerScreen {...props({ initialAssetId: videoId })} />);
      await fireEvent.press(await screen.findByTestId(`viewer-${videoId}-video-external`));
      await waitFor(() =>
        expect(startActivityAsync).toHaveBeenCalledWith(
          'android.intent.action.VIEW',
          expect.objectContaining({ data: videoId, type: 'video/*' })
        )
      );
    } finally {
      Platform.OS = originalOS;
    }
  });
});

describe('uri 사전 조회', () => {
  test('현재 장을 먼저 조회하고, 끝난 뒤에 이웃(±2)을 미리 조회한다', async () => {
    await render(<PhotoViewerScreen {...props()} />);
    await screen.findByTestId('viewer-position');
    await waitFor(() => expect(mockGetUri.mock.calls.length).toBeGreaterThanOrEqual(3));
    expect(mockGetUri.mock.calls[0][0]).toBe('p3');
    const requested = mockGetUri.mock.calls.map((c) => c[0] as string);
    expect(requested.every((id) => ['p1', 'p2', 'p3', 'p4', 'p5'].includes(id))).toBe(true);
    expect(requested).toContain('p4');
    expect(requested).toContain('p5');
  });
});

describe('크롬', () => {
  test('진입 시 크롬(상단/하단 바)이 표시된다', async () => {
    await render(<PhotoViewerScreen {...props()} />);
    expect(await screen.findByTestId('viewer-top-bar')).toBeTruthy();
    expect(screen.getByTestId('viewer-bottom-bar')).toBeTruthy();
    expect(screen.getByTestId('viewer-back')).toBeTruthy();
    expect(screen.getByTestId('viewer-info-button')).toBeTruthy();
  });

  test('슬라이드쇼 버튼은 뷰어 크롬에 없다', async () => {
    await render(<PhotoViewerScreen {...props()} />);
    await screen.findByTestId('viewer-top-bar');
    expect(screen.queryByText('슬라이드쇼')).toBeNull();
  });

  test('한 번 탭하면 크롬이 숨고 시스템 바도 숨는다, 다시 탭하면 복귀한다', async () => {
    await render(<PhotoViewerScreen {...props()} />);
    await screen.findByTestId('viewer-top-bar');
    await waitFor(() => expect(screen.getByTestId('viewer-p3-image')).toBeTruthy());

    await act(async () => {
    fireGestureHandler(getByGestureTestId('viewer-p3-single-tap'), [{ state: 5 }]);
  });
    await waitFor(() => expect(screen.queryByTestId('viewer-top-bar')).toBeNull());
    expect(screen.queryByTestId('viewer-bottom-bar')).toBeNull();
    expect(mockSetOptions).toHaveBeenLastCalledWith(expect.objectContaining({ navigationBarHidden: true }));

    await act(async () => {
    fireGestureHandler(getByGestureTestId('viewer-p3-single-tap'), [{ state: 5 }]);
  });
    await waitFor(() => expect(screen.getByTestId('viewer-top-bar')).toBeTruthy());
    expect(mockSetOptions).toHaveBeenLastCalledWith(expect.objectContaining({ navigationBarHidden: false }));
  });

  test('뒤로가기 버튼은 goBack을 호출한다', async () => {
    await render(<PhotoViewerScreen {...props()} />);
    await fireEvent.press(await screen.findByTestId('viewer-back'));
    expect(mockGoBack).toHaveBeenCalledTimes(1);
  });

  test('크롬 버튼에는 접근성 라벨이 있다', async () => {
    await render(<PhotoViewerScreen {...props()} />);
    expect((await screen.findByTestId('viewer-back')).props.accessibilityLabel).toBe('뒤로');
    expect(screen.getByTestId('viewer-info-button').props.accessibilityLabel).toBe('정보');
  });

  test('파일명이 없으면 앨범명을 제목으로 쓴다', async () => {
    mockQueryResult = [img('p1', 100, { filename: null })];
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'p1' })} />);
    expect(await screen.findByTestId('viewer-title')).toHaveTextContent('여행 사진');
  });
});

describe('영상 페이지', () => {
  const videoMock = jest.requireMock('expo-video') as { __players: Array<{ pause: jest.Mock; play: jest.Mock }> };

  test('영상 페이지에서 다른 페이지로 넘기면 그 영상은 일시정지된다', async () => {
    videoMock.__players.length = 0;
    mockQueryResult = [img('p0', 50), { ...img('v1', 100), mediaType: 'video', duration: 5000 }];
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'v1' })} />);
    await screen.findByTestId('viewer-v1-video');
    const player = videoMock.__players[videoMock.__players.length - 1];
    expect(player.play).not.toHaveBeenCalled(); // 자동재생 없음
    await swipeTo(0);
    expect(player.pause).toHaveBeenCalled();
  });

  test('영상 페이지에도 배너 광고가 없다', async () => {
    mockQueryResult = [{ ...img('v1', 100), mediaType: 'video', duration: 5000 }];
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'v1' })} />);
    await screen.findByTestId('viewer-v1-video');
    expect(screen.queryByTestId('banner-ad')).toBeNull();
  });
});

describe('확대 중 페이징', () => {
  test('확대하면 페이저 스크롤이 잠기고, 1배로 돌아오면 다시 풀린다', async () => {
    await render(<PhotoViewerScreen {...props()} />);
    await screen.findByTestId('viewer-p3-image');
    expect(screen.getByTestId('viewer-pager').props.scrollEnabled).toBe(true);

    await act(async () => {
    fireGestureHandler(getByGestureTestId('viewer-p3-double-tap'), [{ state: 5, x: 375, y: 600 }]);
  });
    await waitFor(() => expect(screen.getByTestId('viewer-pager').props.scrollEnabled).toBe(false));

    await act(async () => {
    fireGestureHandler(getByGestureTestId('viewer-p3-double-tap'), [{ state: 5, x: 375, y: 600 }]);
  });
    await waitFor(() => expect(screen.getByTestId('viewer-pager').props.scrollEnabled).toBe(true));
  });
});

describe('정보 시트', () => {
  test('파일 정보와 EXIF를 스크롤 영역에 표시한다(GPS는 없음)', async () => {
    mockQueryResult = [img('p1', new Date(2026, 9, 3, 7, 5).getTime())];
    mockGetUri.mockResolvedValue('file:///storage/emulated/0/DCIM/%EC%97%AC%ED%96%89/p1.jpg');
    mockFileSize = 3 * 1024 * 1024;
    mockGetExif.mockResolvedValue({ Make: 'samsung', Model: 'SM-S921N', MeteringMode: 3, ExposureProgram: 3, Flash: 1, GPSLatitudeRef: 'N' });
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'p1' })} />);
    expect(mockGetExif).not.toHaveBeenCalled(); // 시트를 열 때만 읽는다
    await fireEvent.press(await screen.findByTestId('viewer-info-button'));
    await waitFor(() => expect(screen.getByTestId('viewer-info-camera')).toHaveTextContent('SM-S921N (samsung)'));
    expect(screen.getByTestId('viewer-info-scroll')).toBeTruthy();
    expect(screen.getByTestId('viewer-info-filename')).toHaveTextContent('p1.jpg');
    expect(screen.getByTestId('viewer-info-path')).toHaveTextContent('/storage/emulated/0/DCIM/여행');
    expect(screen.getByTestId('viewer-info-fileSize')).toHaveTextContent('3.00 MB');
    expect(screen.getByTestId('viewer-info-resolution')).toHaveTextContent('4000 × 3000');
    expect(screen.getByTestId('viewer-info-orientation')).toHaveTextContent('가로');
    expect(screen.getByTestId('viewer-info-captureTime')).toHaveTextContent('2026-10-03 07:05');
    expect(screen.getByTestId('viewer-info-meteringMode')).toHaveTextContent('스팟');
    expect(screen.getByTestId('viewer-info-exposureProgram')).toHaveTextContent('조리개 우선');
    expect(screen.getByTestId('viewer-info-flash')).toHaveTextContent('켜짐');
    expect(screen.getByTestId('viewer-info-iso')).toHaveTextContent('-');
    expect(screen.queryByTestId('viewer-info-duration')).toBeNull();
  });

  test('EXIF를 읽지 못해도 파일 정보는 보이고 나머지는 -로 표시한다', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockQueryResult = [{ ...img('p1', 0), creationTime: null, width: null, height: null }];
    mockFileSize = 2048;
    mockGetExif.mockRejectedValue(new Error('unsupported'));
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'p1' })} />);
    await fireEvent.press(await screen.findByTestId('viewer-info-button'));
    await waitFor(() => expect(screen.getByTestId('viewer-info-fileSize')).toHaveTextContent('2.00 KB'));
    for (const key of ['camera', 'software', 'captureTime', 'resolution', 'orientation', 'flash']) {
      expect(screen.getByTestId(`viewer-info-${key}`)).toHaveTextContent('-');
    }
    warn.mockRestore();
  });

  test('영상이면 영상·음성 코덱을 표시하고 EXIF는 읽지 않는다', async () => {
    mockQueryResult = [{ ...img('v1', 100), mediaType: 'video', duration: 65000 }];
    mockGetTrackMimeTypes.mockResolvedValue({ video: 'video/hevc', audio: 'audio/mp4a-latm' });
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'v1' })} />);
    await fireEvent.press(await screen.findByTestId('viewer-info-button'));
    await waitFor(() => expect(screen.getByTestId('viewer-info-videoCodec')).toHaveTextContent('H.265 (HEVC)'));
    expect(screen.getByTestId('viewer-info-audioCodec')).toHaveTextContent('AAC');
    expect(mockGetExif).not.toHaveBeenCalled();
  });

  test('코덱을 읽지 못하면 -로 표시한다', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockQueryResult = [{ ...img('v1', 100), mediaType: 'video', duration: 65000 }];
    mockGetTrackMimeTypes.mockRejectedValue(new Error('unsupported container'));
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'v1' })} />);
    await fireEvent.press(await screen.findByTestId('viewer-info-button'));
    await waitFor(() => expect(screen.getByTestId('viewer-info-videoCodec')).toHaveTextContent('-'));
    expect(screen.getByTestId('viewer-info-audioCodec')).toHaveTextContent('-');
    warn.mockRestore();
  });

  test('시트가 열린 동안 비쳐 보일 하단 바를 숨기고 닫으면 되돌린다', async () => {
    await render(<PhotoViewerScreen {...props()} />);
    await fireEvent.press(await screen.findByTestId('viewer-info-button'));
    expect(screen.queryByTestId('viewer-bottom-bar')).toBeNull();
    await fireEvent.press(screen.getByTestId('viewer-info-close'));
    expect(await screen.findByTestId('viewer-bottom-bar')).toBeTruthy();
  });

  test('배경을 누르면 시트가 닫힌다', async () => {
    await render(<PhotoViewerScreen {...props()} />);
    await fireEvent.press(await screen.findByTestId('viewer-info-button'));
    await fireEvent.press(screen.getByTestId('viewer-info-backdrop'));
    await waitFor(() => expect(screen.queryByTestId('viewer-info-filename')).toBeNull());
  });

  test('영상이면 길이 행이 추가되고, 닫으면 시트가 사라지며 현재 페이지는 유지된다', async () => {
    mockQueryResult = [img('p0', 50), { ...img('v1', 100), mediaType: 'video', duration: 65000 }];
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'v1' })} />);
    await fireEvent.press(await screen.findByTestId('viewer-info-button'));
    expect(screen.getByTestId('viewer-info-duration')).toHaveTextContent('1:05');
    await fireEvent.press(screen.getByTestId('viewer-info-close'));
    await waitFor(() => expect(screen.queryByTestId('viewer-info-filename')).toBeNull());
    expect(screen.getByTestId('viewer-position')).toHaveTextContent('2 / 2');
  });
});

describe('오류 처리', () => {
  test('uri 조회 실패(삭제된 asset)는 해당 페이지에 안내를 보이고 다른 페이지는 정상이다', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockGetUri.mockImplementation((id: string) => (id === 'p3' ? Promise.reject(new Error('gone')) : Promise.resolve(`file:///${id}.jpg`)));
    await render(<PhotoViewerScreen {...props()} />);
    expect(await screen.findByTestId('viewer-page-error-p3')).toBeTruthy();
    expect(screen.getByText('이 항목을 찾을 수 없어요 (삭제되었을 수 있어요)')).toBeTruthy();
    await swipeTo(3);
    expect(screen.getByTestId('viewer-position')).toHaveTextContent('4 / 5');
    warn.mockRestore();
  });

  test('이미지 로드 실패 시 오류 플레이스홀더와 재시도 버튼이 보이고, 재시도하면 복구된다', async () => {
    await render(<PhotoViewerScreen {...props()} />);
    const image = await screen.findByTestId('viewer-p3-image');
    await fireEvent(image, 'error');
    expect(await screen.findByTestId('viewer-page-error-p3')).toBeTruthy();
    expect(screen.getByText('사진을 표시하지 못했어요')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('viewer-page-retry-p3'));
    expect(await screen.findByTestId('viewer-p3-image')).toBeTruthy();
    expect(screen.queryByTestId('viewer-page-error-p3')).toBeNull();
  });

  test('uri 조회가 한 번 실패한 뒤 "다시 시도"를 누르면 다시 조회해 사진이 나타난다', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    let failNext = true;
    mockGetUri.mockImplementation((id: string) => {
      if (id === 'p3' && failNext) {
        failNext = false;
        return Promise.reject(new Error('transient'));
      }
      return Promise.resolve(`file:///${id}.jpg`);
    });
    await render(<PhotoViewerScreen {...props()} />);
    expect(await screen.findByTestId('viewer-page-error-p3')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('viewer-page-retry-p3'));
    expect(await screen.findByTestId('viewer-p3-image')).toBeTruthy();
    expect(screen.queryByTestId('viewer-page-error-p3')).toBeNull();
    warn.mockRestore();
  });

  test('앨범 조회가 실패하면 안내와 재시도를 보이고 console.warn으로 드러난다', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockQueryImpl = () => Promise.reject(new Error('boom'));
    await render(<PhotoViewerScreen {...props()} />);
    expect(await screen.findByTestId('viewer-load-retry')).toBeTruthy();
    expect(warn).toHaveBeenCalled();
    mockQueryImpl = null;
    await fireEvent.press(screen.getByTestId('viewer-load-retry'));
    expect(await screen.findByTestId('viewer-position')).toBeTruthy();
    warn.mockRestore();
  });

  test('로딩 중 언마운트해도 예외가 없다', async () => {
    let resolveQuery: (rows: FakeMeta[]) => void = () => {};
    mockQueryImpl = () => new Promise((r) => (resolveQuery = r));
    const view = await render(<PhotoViewerScreen {...props()} />);
    await view.unmount();
    resolveQuery(fiveItems());
    await Promise.resolve();
  });
});

describe('광고·부수효과 없음', () => {
  test.each([['정상'], ['정보 시트 열림']])('%s 상태에서 배너 광고가 없다', async (label) => {
    await render(<PhotoViewerScreen {...props()} />);
    await screen.findByTestId('viewer-top-bar');
    if (label === '정보 시트 열림') await fireEvent.press(screen.getByTestId('viewer-info-button'));
    expect(screen.queryByTestId('banner-ad')).toBeNull();
  });

  test('오류 상태에서도 배너 광고가 없다', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockQueryImpl = () => Promise.reject(new Error('x'));
    await render(<PhotoViewerScreen {...props()} />);
    await screen.findByTestId('viewer-load-retry');
    expect(screen.queryByTestId('banner-ad')).toBeNull();
    warn.mockRestore();
  });

  test('albums row를 만들지 않는다', async () => {
    const mocked = db as jest.Mocked<typeof db>;
    await render(<PhotoViewerScreen {...props()} />);
    await screen.findByTestId('viewer-position');
    await fireEvent.press(screen.getByTestId('viewer-info-button'));
    expect(mocked.getAlbumByDeviceId).not.toHaveBeenCalled();
    expect(mocked.insertAlbum).not.toHaveBeenCalled();
    expect(mocked.upsertSlideshowSettings).not.toHaveBeenCalled();
  });
});

describe('파일 관리(삭제·이동)', () => {
  function galleryItem(id: string, creationTime: number) {
    return {
      id,
      filename: `${id}.jpg`,
      creationTime,
      mediaKind: 'image' as const,
      width: 4000,
      height: 3000,
      durationMs: null,
      modificationTime: 1,
    };
  }
  const without = (removed: string) =>
    ['p1', 'p2', 'p3', 'p4', 'p5'].filter((id) => id !== removed).map((id) => galleryItem(id, Number(id[1]) * 100));

  test('지원하지 않는 환경에서는 삭제·이동 버튼이 없다', async () => {
    await render(<PhotoViewerScreen {...props()} />);
    await screen.findByTestId('viewer-position');
    expect(screen.queryByTestId('viewer-delete-button')).toBeNull();
    expect(screen.queryByTestId('viewer-move-button')).toBeNull();
  });

  test('삭제하면 현재 항목 id로 삭제를 실행하고, 같은 위치에 다음 항목이 보인다', async () => {
    mockIsFileManagementAvailable.mockReturnValue(true);
    mockRunMediaMutation.mockResolvedValue({
      items: without('p3'),
      summary: { removedIds: ['p3'], remainingIds: [] },
      error: null,
    });
    await render(<PhotoViewerScreen {...props()} />);
    expect(await screen.findByTestId('viewer-position')).toHaveTextContent('3 / 5');
    await fireEvent.press(screen.getByTestId('viewer-delete-button'));

    expect(mockRunMediaMutation).toHaveBeenCalledWith('album-1', ['p3'], { kind: 'delete' });
    await waitFor(() => expect(screen.getByTestId('viewer-position')).toHaveTextContent('3 / 4'));
    expect(screen.getByTestId('viewer-title')).toHaveTextContent('p4.jpg');
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  test('마지막 항목을 삭제하면 새 마지막 항목으로 당겨진다', async () => {
    mockIsFileManagementAvailable.mockReturnValue(true);
    mockRunMediaMutation.mockResolvedValue({
      items: without('p5'),
      summary: { removedIds: ['p5'], remainingIds: [] },
      error: null,
    });
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'p5' })} />);
    expect(await screen.findByTestId('viewer-position')).toHaveTextContent('5 / 5');
    await fireEvent.press(screen.getByTestId('viewer-delete-button'));
    await waitFor(() => expect(screen.getByTestId('viewer-position')).toHaveTextContent('4 / 4'));
    expect(screen.getByTestId('viewer-title')).toHaveTextContent('p4.jpg');
  });

  test('남은 항목이 없으면 뷰어를 닫는다', async () => {
    mockIsFileManagementAvailable.mockReturnValue(true);
    mockQueryResult = [img('p1', 100)];
    mockRunMediaMutation.mockResolvedValue({
      items: [],
      summary: { removedIds: ['p1'], remainingIds: [] },
      error: null,
    });
    await render(<PhotoViewerScreen {...props({ initialAssetId: 'p1' })} />);
    await screen.findByTestId('viewer-position');
    await fireEvent.press(screen.getByTestId('viewer-delete-button'));
    await waitFor(() => expect(mockGoBack).toHaveBeenCalledTimes(1));
  });

  test('삭제가 취소되면 그 자리에 머물고 안내를 보인다', async () => {
    mockIsFileManagementAvailable.mockReturnValue(true);
    mockRunMediaMutation.mockResolvedValue({
      items: fiveItems().map((m) => galleryItem(m.id, m.creationTime ?? 0)),
      summary: { removedIds: [], remainingIds: ['p3'] },
      error: new Error('cancelled'),
    });
    await render(<PhotoViewerScreen {...props()} />);
    await screen.findByTestId('viewer-position');
    await fireEvent.press(screen.getByTestId('viewer-delete-button'));
    expect(await screen.findByTestId('viewer-mutation-notice')).toBeTruthy();
    expect(screen.getByTestId('viewer-position')).toHaveTextContent('3 / 5');
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  test('이동: 대상 앨범을 고르면 현재 항목을 그 앨범으로 옮긴다', async () => {
    mockIsFileManagementAvailable.mockReturnValue(true);
    (db.getAppSetting as jest.Mock).mockResolvedValue(
      JSON.stringify([
        { id: 'album-1', title: '여행 사진' },
        { id: 'album-2', title: '가족' },
      ])
    );
    mockRunMediaMutation.mockResolvedValue({
      items: without('p3'),
      summary: { removedIds: ['p3'], remainingIds: [] },
      error: null,
    });
    await render(<PhotoViewerScreen {...props()} />);
    await screen.findByTestId('viewer-position');
    await fireEvent.press(screen.getByTestId('viewer-move-button'));
    expect(await screen.findByTestId('move-target-album-2')).toBeTruthy();
    expect(screen.queryByTestId('move-target-album-1')).toBeNull();
    await fireEvent.press(screen.getByTestId('move-target-album-2'));
    expect(mockRunMediaMutation).toHaveBeenCalledWith('album-1', ['p3'], { kind: 'move', targetAlbumId: 'album-2' });
    await waitFor(() => expect(screen.getByTestId('viewer-position')).toHaveTextContent('3 / 4'));
  });

  test('복사: 대상 앨범을 고르면 복사하고, 보던 위치는 그대로 두며 완료 안내를 보인다', async () => {
    mockIsFileManagementAvailable.mockReturnValue(true);
    (db.getAppSetting as jest.Mock).mockResolvedValue(
      JSON.stringify([
        { id: 'album-1', title: '여행 사진' },
        { id: 'album-2', title: '가족' },
      ])
    );
    mockRunMediaMutation.mockResolvedValue({
      items: without('none'),
      summary: { removedIds: ['p3'], remainingIds: [] },
      error: null,
    });
    await render(<PhotoViewerScreen {...props()} />);
    await screen.findByTestId('viewer-position');
    await fireEvent.press(screen.getByTestId('viewer-copy-button'));
    expect(await screen.findByText('어느 앨범으로 복사할까요?')).toBeTruthy();
    await fireEvent.press(await screen.findByTestId('move-target-album-2'));
    expect(mockRunMediaMutation).toHaveBeenCalledWith('album-1', ['p3'], { kind: 'copy', targetAlbumId: 'album-2' });
    expect(await screen.findByText('1개를 복사했어요')).toBeTruthy();
    expect(screen.getByTestId('viewer-position')).toHaveTextContent('3 / 5');
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  test('새 폴더: 이름을 입력하면 현재 항목을 새 폴더로 옮긴다', async () => {
    mockIsFileManagementAvailable.mockReturnValue(true);
    (db.getAppSetting as jest.Mock).mockResolvedValue(JSON.stringify([{ id: 'album-1', title: '여행 사진' }]));
    mockRunMediaMutation.mockResolvedValue({
      items: without('p3'),
      summary: { removedIds: ['p3'], remainingIds: [] },
      error: null,
    });
    await render(<PhotoViewerScreen {...props()} />);
    await screen.findByTestId('viewer-position');
    await fireEvent.press(screen.getByTestId('viewer-move-button'));
    await fireEvent.press(await screen.findByTestId('move-target-new-folder'));
    await fireEvent.changeText(screen.getByTestId('new-folder-input'), '여행 사진');
    expect(screen.getByTestId('new-folder-error')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('new-folder-input'), '새 폴더');
    await fireEvent.press(screen.getByTestId('new-folder-confirm'));
    expect(mockRunMediaMutation).toHaveBeenCalledWith('album-1', ['p3'], { kind: 'moveToNew', folderName: '새 폴더' });
    await waitFor(() => expect(screen.getByTestId('viewer-position')).toHaveTextContent('3 / 4'));
  });
});
