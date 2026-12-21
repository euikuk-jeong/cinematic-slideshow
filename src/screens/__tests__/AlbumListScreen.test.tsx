import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';

import { AppState } from 'react-native';
import { AlbumListScreen } from '../AlbumListScreen';
import { isBannerLastChildOfRoot } from '../../ads/bannerPlacement';
import { getAppSetting, reconcileAlbumReferenceValidity, setAppSetting } from '../../db/client';
import { useMediaLibraryPermission } from '../../permissions/useMediaLibraryPermission';
import type { UseMediaLibraryPermissionResult } from '../../permissions/useMediaLibraryPermission';
import { notifyAlbumContentsChanged } from '../../library/albumContentsEvents';
import { notifyHiddenFolderPathsChanged } from '../../settings/hiddenFolders';

const mockNavigate = jest.fn();
const mockSetOptions = jest.fn();
let mockIsFocused = true;
// 렌더마다 같은 객체여야 navigation을 의존성으로 둔 효과가 매 렌더 재구독하지 않는다(실제 useNavigation도 안정 참조).
const mockNavigation = { navigate: mockNavigate, setOptions: mockSetOptions, isFocused: () => mockIsFocused };
// useFocusEffect는 마운트 시 한 번 실행하고, 테스트가 mockRefocus()로 포커스 복귀를 흉내 낸다.
let mockFocusCallback: (() => void | (() => void)) | null = null;
function mockRefocus() {
  mockFocusCallback?.();
}
jest.mock('@react-navigation/native', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    ...jest.requireActual('@react-navigation/native'),
    useNavigation: () => mockNavigation,
    useFocusEffect: (callback: () => void | (() => void)) => {
      useEffect(() => {
        mockFocusCallback = callback;
        return callback();
      }, [callback]);
    },
  };
});
// 앨범 단위 삭제·이동·복사·이름 변경은 네이티브를 직접 부르므로 경계 모듈째 대체한다(실제 로직은
// photos/__tests__/mediaMutations.test.ts가 검증). 기본값은 미지원 — 파일 관리 describe에서만 켠다.
const mockIsFileManagementAvailable = jest.fn(() => false);
const mockRunAlbumsMutation = jest.fn();
jest.mock('../../photos/mediaMutations', () => ({
  isFileManagementAvailable: () => mockIsFileManagementAvailable(),
  isCopyMutation: (m: { kind: string }) => m.kind.startsWith('copy'),
  movesToTrash: () => false,
  runAlbumsMutation: (...args: unknown[]) => mockRunAlbumsMutation(...args),
}));
// 이름 변경 후 앨범 설정 이전(실제 로직은 photos/__tests__/renameMigration.test.ts가 검증).
const mockCaptureRenameContext = jest.fn();
const mockMigrateRenamedAlbum = jest.fn();
jest.mock('../../photos/renameMigration', () => ({
  captureRenameContext: (...args: unknown[]) => mockCaptureRenameContext(...args),
  migrateRenamedAlbum: (...args: unknown[]) => mockMigrateRenamedAlbum(...args),
}));
let mockTrashAvailable = false;
jest.mock('../../photos/mediaTrash', () => ({ isTrashAvailable: () => mockTrashAvailable }));
let mockTrashButtonVisible = true;
jest.mock('../../photos/trashButton', () => ({ isTrashButtonVisible: async () => mockTrashButtonVisible }));
const mockIsDirectMoveSupported = jest.fn(() => false);
const mockFindFolderGrant = jest.fn((_dir: string): unknown => null);
jest.mock('../../photos/fileMover', () => ({
  isDirectMoveSupported: () => mockIsDirectMoveSupported(),
  findFolderGrant: (dir: string) => mockFindFolderGrant(dir),
  requestFolderAccess: jest.fn(),
}));
jest.mock('../../permissions/useMediaLibraryPermission');
jest.mock('../../db/client', () => ({
  getAppSetting: jest.fn().mockResolvedValue(null),
  setAppSetting: jest.fn().mockResolvedValue(undefined),
  reconcileAlbumReferenceValidity: jest.fn().mockResolvedValue({ toValid: [], toInvalid: [] }),
}));
jest.mock('expo-media-library', () => ({
  Album: Object.assign(
    jest.fn().mockImplementation((id: string) => ({ id })),
    { getAll: jest.fn().mockResolvedValue([]) }
  ),
  getPermissionsAsync: jest.fn().mockResolvedValue({ granted: false }),
  Query: jest.fn().mockImplementation(() => ({
    album: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    exe: jest.fn().mockResolvedValue([]),
  })),
  AssetField: { CREATION_TIME: 'creationTime', MODIFICATION_TIME: 'modificationTime', MEDIA_TYPE: 'mediaType' },
  MediaType: { IMAGE: 'image' },
}));

const mockedUseMediaLibraryPermission = useMediaLibraryPermission as jest.MockedFunction<
  typeof useMediaLibraryPermission
>;
const mockedGetAppSetting = getAppSetting as jest.MockedFunction<typeof getAppSetting>;
const mockedSetAppSetting = setAppSetting as jest.MockedFunction<typeof setAppSetting>;

// 화면은 사진 권한 훅과 영상 권한 훅(granularPermissions=['video'])을 따로 쓴다. video를 주지 않으면 영상 권한도
// 사진 권한과 같은 상태로 본다.
function mockPermission(
  overrides: Partial<UseMediaLibraryPermissionResult>,
  video?: Partial<UseMediaLibraryPermissionResult>
) {
  const base: UseMediaLibraryPermissionResult = {
    state: 'idle',
    isReady: true,
    start: jest.fn(),
    confirmRationale: jest.fn(),
    cancelRationale: jest.fn(),
    openSettings: jest.fn(),
    ...overrides,
  };
  const videoResult: UseMediaLibraryPermissionResult = { ...base, ...video };
  mockedUseMediaLibraryPermission.mockImplementation(((granular?: string[]) =>
    granular?.includes('video') ? videoResult : base) as never);
}

interface MockCoverAsset {
  uri: string;
  id?: string;
  modifiedAt: number | null;
  capturedAt: number | null;
}

function coverQuery(asset: MockCoverAsset | null) {
  return () => ({
    album: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    exe: jest.fn().mockResolvedValue(
      asset
        ? [
            {
              id: asset.id,
              getUri: () => Promise.resolve(asset.uri),
              getModificationTime: () => Promise.resolve(asset.modifiedAt),
              getCreationTime: () => Promise.resolve(asset.capturedAt),
            },
          ]
        : []
    ),
  });
}

// 대표 항목 조회는 미디어 종류마다 Query 두 개(촬영일 내림차순 / 촬영일 없는 항목 중 최근 수정)를 만든다.
// missingCaptured를 주지 않으면 두 쿼리가 같은 항목을 돌려준다(촬영일 없는 항목이 따로 없는 경우와 같은 결과).
function mockCoverQueries(byCaptured: MockCoverAsset | null, missingCaptured: MockCoverAsset | null = byCaptured) {
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Query.mockImplementationOnce(coverQuery(byCaptured));
  mediaLibrary.Query.mockImplementationOnce(coverQuery(missingCaptured));
}

function mockAlbumCoverPhoto(uri: string | null, modifiedAt: number | null = null, capturedAt: number | null = null) {
  mockCoverQueries(uri ? { uri, modifiedAt, capturedAt } : null);
}

// 헤더 우측(navigation.setOptions의 headerRight)에 둔 ⚙ 버튼을 별도 트리로 렌더한다 — 이후 screen이
// 그 트리로 바뀌므로 화면 상호작용을 먼저 끝낸 뒤 호출한다.
async function renderHeaderRight() {
  const calls = mockSetOptions.mock.calls;
  const options = calls[calls.length - 1][0] as { headerRight: () => React.ReactElement };
  return render(options.headerRight());
}

beforeEach(() => {
  mockedGetAppSetting.mockResolvedValue(null);
  mockedSetAppSetting.mockClear();
  mockNavigate.mockClear();
  mockSetOptions.mockClear();
});

test('rationale 상태면 설명 화면을 보여준다', async () => {
  mockPermission({ state: 'rationale' });
  await render(<AlbumListScreen />);
  expect(screen.getByText('사진 접근 권한이 필요해요')).toBeTruthy();
});

test('blocked 상태면 설정 이동 화면을 보여준다', async () => {
  mockPermission({ state: 'blocked' });
  await render(<AlbumListScreen />);
  expect(screen.getByText('사진 접근 권한이 꺼져 있어요')).toBeTruthy();
});

test('partial_unsupported 상태면 전체 허용 안내를 보여준다', async () => {
  mockPermission({ state: 'partial_unsupported' });
  await render(<AlbumListScreen />);
  expect(screen.getByText('전체 앨범 접근이 필요해요')).toBeTruthy();
});

test('granted 상태면 사진이 있는 기기 앨범 목록을 보여준다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.resolve('가족') },
  ]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  mockAlbumCoverPhoto('file:///family.jpg');
  await render(<AlbumListScreen />);
  expect(await screen.findByText('여행 사진')).toBeTruthy();
  expect(screen.getByText('가족')).toBeTruthy();
});

// 갤러리에서 영상 권한을 허용하고 돌아오면 영상 전용 폴더가 보여야 한다(목록 화면은 unmount되지 않는다).
test('포커스 복귀 시 영상 권한이 새로 허용됐으면 앨범 목록을 다시 조회한다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.getPermissionsAsync.mockClear().mockResolvedValue({ granted: false });
  mediaLibrary.Album.getAll.mockClear();
  await render(<AlbumListScreen />);
  await waitFor(() => expect(mediaLibrary.getPermissionsAsync).toHaveBeenCalledTimes(1));
  const callsBefore = mediaLibrary.Album.getAll.mock.calls.length;

  mediaLibrary.getPermissionsAsync.mockResolvedValue({ granted: true });
  await act(async () => {
    mockRefocus();
  });

  await waitFor(() => expect(mediaLibrary.Album.getAll.mock.calls.length).toBe(callsBefore + 1));
});

// 갤러리·뷰어에서 사진을 삭제·이동하면 이 화면은 백그라운드에 남아 있어 옛 커버/빈 앨범이 그대로 보인다.
test('앨범 내용 변경 알림(삭제·이동)을 받으면 앨범 목록을 다시 조회한다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.getPermissionsAsync.mockClear().mockResolvedValue({ granted: false });
  mediaLibrary.Album.getAll.mockClear();
  await render(<AlbumListScreen />);
  await waitFor(() => expect(mediaLibrary.getPermissionsAsync).toHaveBeenCalledTimes(1));
  const callsBefore = mediaLibrary.Album.getAll.mock.calls.length;

  await act(async () => {
    notifyAlbumContentsChanged();
  });

  await waitFor(() => expect(mediaLibrary.Album.getAll.mock.calls.length).toBe(callsBefore + 1));
});

test('포커스 복귀 시 영상 권한이 그대로면 앨범 목록을 다시 조회하지 않는다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.getPermissionsAsync.mockClear().mockResolvedValue({ granted: false });
  mediaLibrary.Album.getAll.mockClear();
  await render(<AlbumListScreen />);
  await waitFor(() => expect(mediaLibrary.getPermissionsAsync).toHaveBeenCalledTimes(1));
  const callsBefore = mediaLibrary.Album.getAll.mock.calls.length;

  await act(async () => {
    mockRefocus();
  });

  await waitFor(() => expect(mediaLibrary.getPermissionsAsync).toHaveBeenCalledTimes(2));
  expect(mediaLibrary.Album.getAll.mock.calls.length).toBe(callsBefore);
});

test('앨범 하나의 조회가 실패해도(깨진 MediaStore 버킷 등) 나머지 앨범은 정상 표시된다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.reject(new Error('bucket_display_name null')) },
  ]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  mockAlbumCoverPhoto('file:///broken.jpg');
  const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

  await render(<AlbumListScreen />);

  expect(await screen.findByText('여행 사진')).toBeTruthy();
  expect(screen.queryByTestId('album-card-2')).toBeNull();
  warnSpy.mockRestore();
});

test('앨범 조회가 일시적으로 실패하면 그 앨범만 다시 조회해 목록에 표시한다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  const getFirstTitle = jest.fn().mockResolvedValue('여행 사진');
  const getFlakyTitle = jest
    .fn()
    .mockRejectedValueOnce(new Error('Cannot use shared object that was already released'))
    .mockResolvedValue('가족 사진');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: getFirstTitle },
    { id: '2', getTitle: getFlakyTitle },
  ]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  mockAlbumCoverPhoto('file:///family.jpg');
  mockAlbumCoverPhoto('file:///family.jpg'); // 재조회
  const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

  await render(<AlbumListScreen />);

  expect(await screen.findByText('가족 사진')).toBeTruthy();
  expect(screen.getByText('여행 사진')).toBeTruthy();
  expect(getFirstTitle).toHaveBeenCalledTimes(1);
  expect(getFlakyTitle).toHaveBeenCalledTimes(2);
  expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('앨범 조회 실패'), expect.anything());
  warnSpy.mockRestore();
});

test('앨범에 사진이 있으면 대표 썸네일을 그려준다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
  mockAlbumCoverPhoto('file:///thumb.jpg');
  await render(<AlbumListScreen />);
  expect(await screen.findByTestId('album-thumbnail-1')).toBeTruthy();
});

test('사진이 한 장도 없는 앨범(오디오 전용 버킷 등)은 목록에서 제외된다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.resolve('Notifications') },
  ]);
  mockAlbumCoverPhoto('file:///thumb.jpg');
  mockAlbumCoverPhoto(null);
  await render(<AlbumListScreen />);
  expect(await screen.findByText('여행 사진')).toBeTruthy();
  expect(screen.queryByText('Notifications')).toBeNull();
});

test('granted 상태면 기기 앨범 id 전체(사진 없는 앨범 포함) 기준으로 참조 무효화를 갱신한다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.resolve('Notifications') },
  ]);
  mockAlbumCoverPhoto('file:///thumb.jpg');
  mockAlbumCoverPhoto(null);
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');
  expect(reconcileAlbumReferenceValidity).toHaveBeenCalledWith(['1', '2']);
});

test('idle 상태면 마운트 시 권한 흐름을 시작한다', async () => {
  const start = jest.fn();
  mockPermission({ state: 'idle', isReady: true, start });
  await render(<AlbumListScreen />);
  expect(start).toHaveBeenCalled();
});

test('denied 상태면 재요청을 위해 자동으로 rationale로 되돌아간다', async () => {
  const start = jest.fn();
  mockPermission({ state: 'denied', isReady: true, start });
  await render(<AlbumListScreen />);
  expect(start).toHaveBeenCalled();
});

test('콜드스타트 조회가 끝나기 전에는 idle이어도 시작하지 않는다(rationale 깜빡임 방지)', async () => {
  const start = jest.fn();
  mockPermission({ state: 'idle', isReady: false, start });
  const { rerender } = await render(<AlbumListScreen />);
  expect(start).not.toHaveBeenCalled();

  mockPermission({ state: 'granted', isReady: true, start });
  await rerender(<AlbumListScreen />);
  expect(start).not.toHaveBeenCalled();
  expect(screen.queryByText('사진 접근 권한이 필요해요')).toBeNull();
});

test('partial_unsupported 상태에서는 앨범을 조회하지 않는다', async () => {
  mockPermission({ state: 'partial_unsupported' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockClear();
  await render(<AlbumListScreen />);
  expect(mediaLibrary.Album.getAll).not.toHaveBeenCalled();
});

test('검색어를 입력하면 제목에 부분일치하는 앨범만 보여준다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.resolve('가족') },
  ]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  mockAlbumCoverPhoto('file:///family.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');

  expect(screen.queryByTestId('album-search-input')).toBeNull();
  await fireEvent.press(screen.getByTestId('album-search-toggle'));
  await fireEvent.changeText(screen.getByTestId('album-search-input'), '여행');

  expect(screen.getByText('여행 사진')).toBeTruthy();
  expect(screen.queryByText('가족')).toBeNull();
});

test('검색은 대소문자를 구분하지 않는다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('Vacation') }]);
  mockAlbumCoverPhoto('file:///vacation.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('Vacation');

  await fireEvent.press(screen.getByTestId('album-search-toggle'));
  await fireEvent.changeText(screen.getByTestId('album-search-input'), 'vaca');

  expect(screen.getByText('Vacation')).toBeTruthy();
});

test('검색 결과가 없으면 전용 안내 문구를 보여준다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');

  await fireEvent.press(screen.getByTestId('album-search-toggle'));
  await fireEvent.changeText(screen.getByTestId('album-search-input'), '존재하지않음');

  expect(screen.getByText('검색 결과가 없어요')).toBeTruthy();
  expect(screen.queryByText('여행 사진')).toBeNull();
});

test('검색을 닫으면 검색어가 지워지고 전체 목록이 다시 보이며 다시 열어도 검색어가 남지 않는다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.resolve('가족') },
  ]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  mockAlbumCoverPhoto('file:///family.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');

  await fireEvent.press(screen.getByTestId('album-search-toggle'));
  await fireEvent.changeText(screen.getByTestId('album-search-input'), '여행');
  expect(screen.queryByText('가족')).toBeNull();

  await fireEvent.press(screen.getByTestId('album-search-close'));

  expect(screen.queryByTestId('album-search-input')).toBeNull();
  expect(screen.getByText('여행 사진')).toBeTruthy();
  expect(screen.getByText('가족')).toBeTruthy();

  await fireEvent.press(screen.getByTestId('album-search-toggle'));
  expect(screen.getByTestId('album-search-input').props.value).toBe('');
});

test('툴바에 앨범 개수가 보인다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.resolve('가족') },
  ]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  mockAlbumCoverPhoto('file:///family.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');
  expect(screen.getByTestId('album-summary').props.children).toBe('앨범 2개');
});

test('검색 중에는 툴바가 입력창으로 바뀌어 정렬·보기 버튼이 숨고, 닫으면 돌아온다', async () => {
  mockPermission({ state: 'granted' });
  await render(<AlbumListScreen />);
  await screen.findByTestId('album-search-toggle');
  await fireEvent.press(screen.getByTestId('album-search-toggle'));
  expect(screen.queryByTestId('album-sort-button')).toBeNull();
  expect(screen.queryByTestId('album-view-mode-toggle')).toBeNull();
  await fireEvent.press(screen.getByTestId('album-search-close'));
  expect(screen.getByTestId('album-sort-button')).toBeTruthy();
  expect(screen.getByTestId('album-view-mode-toggle')).toBeTruthy();
});

test('앱 설정은 ⋮ 메뉴가 아니라 헤더 우측 ⚙ 버튼으로 항상 보인다(스크롤 영역 밖)', async () => {
  mockPermission({ state: 'granted' });
  await render(<AlbumListScreen />);
  await screen.findByTestId('album-search-toggle');
  expect(screen.queryByTestId('album-menu-button')).toBeNull();
  expect(screen.queryByTestId('album-menu-settings')).toBeNull();
  expect(mockSetOptions).toHaveBeenCalledWith(expect.objectContaining({ headerRight: expect.any(Function) }));
});

test('헤더의 ⚙ 버튼을 누르면 앱 설정 화면으로 이동한다', async () => {
  mockPermission({ state: 'granted' });
  await render(<AlbumListScreen />);
  await screen.findByTestId('album-search-toggle');
  await renderHeaderRight();
  await fireEvent.press(screen.getByTestId('album-menu-settings'));
  expect(mockNavigate).toHaveBeenCalledWith('AppSettings');
});

test.each(['rationale', 'blocked', 'partial_unsupported'] as const)(
  '권한 안내 화면(%s)에서도 헤더의 앱 설정 버튼은 쓸 수 있다',
  async (state) => {
    mockPermission({ state });
    await render(<AlbumListScreen />);
    await renderHeaderRight();
    await fireEvent.press(screen.getByTestId('album-menu-settings'));
    expect(mockNavigate).toHaveBeenCalledWith('AppSettings');
  }
);

function cardOrder() {
  return screen.getAllByTestId(/^album-card-/).map((node) => node.props.testID);
}

test('정렬 기준을 선택하면 이름 오름차순(기본 방향)으로 재정렬되고 DB에 저장된다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.resolve('가족') },
  ]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  mockAlbumCoverPhoto('file:///family.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');
  expect(cardOrder()).toEqual(['album-card-1', 'album-card-2']);

  await fireEvent.press(screen.getByTestId('album-sort-button'));
  await fireEvent.press(screen.getByTestId('album-sort-criterion-title'));

  expect(mockedSetAppSetting).toHaveBeenCalledWith('album_list_sort_criterion', 'title');
  expect(cardOrder()).toEqual(['album-card-2', 'album-card-1']);
});

test('정렬 방향을 내림차순으로 바꾸면 순서가 뒤집히고 DB에 저장된다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.resolve('가족') },
  ]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  mockAlbumCoverPhoto('file:///family.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');

  await fireEvent.press(screen.getByTestId('album-sort-button'));
  await fireEvent.press(screen.getByTestId('album-sort-criterion-title'));
  await fireEvent.press(screen.getByTestId('album-sort-direction-desc'));

  expect(mockedSetAppSetting).toHaveBeenCalledWith('album_list_sort_direction', 'desc');
  expect(cardOrder()).toEqual(['album-card-1', 'album-card-2']);
});

test("기준을 '시스템 기본'으로 두면 순서 그룹이 보이지 않고 기기 반환 순서 그대로 보여준다", async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.resolve('가족') },
  ]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  mockAlbumCoverPhoto('file:///family.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');

  await fireEvent.press(screen.getByTestId('album-sort-button'));

  expect(screen.queryByTestId('album-sort-direction-asc')).toBeNull();
  expect(cardOrder()).toEqual(['album-card-1', 'album-card-2']);
});

test('저장된 정렬 기준/방향(app_settings)을 불러와 앨범 목록에 적용하고 체크 표시로 보여준다', async () => {
  mockedGetAppSetting.mockImplementation((key) => {
    if (key === 'album_list_sort_criterion') return Promise.resolve('modified');
    if (key === 'album_list_sort_direction') return Promise.resolve('desc');
    return Promise.resolve(null);
  });
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('오래된 앨범') },
    { id: '2', getTitle: () => Promise.resolve('최근 앨범') },
    { id: '3', getTitle: () => Promise.resolve('수정일 알 수 없는 앨범') },
  ]);
  mockAlbumCoverPhoto('file:///old.jpg', 1000);
  mockAlbumCoverPhoto('file:///new.jpg', 2000);
  mockAlbumCoverPhoto('file:///unknown.jpg', null);
  await render(<AlbumListScreen />);
  await screen.findByText('오래된 앨범');

  expect(mockedGetAppSetting).toHaveBeenCalledWith('album_list_sort_criterion');
  expect(mockedGetAppSetting).toHaveBeenCalledWith('album_list_sort_direction');
  // modified desc: 최근(2000) → 오래된(1000) → modifiedAt null(??0 취급, 가장 뒤)
  expect(cardOrder()).toEqual(['album-card-2', 'album-card-1', 'album-card-3']);

  await fireEvent.press(screen.getByTestId('album-sort-button'));

  expect(within(screen.getByTestId('album-sort-criterion-modified')).getByText('✓')).toBeTruthy();
  expect(within(screen.getByTestId('album-sort-direction-desc')).getByText('✓')).toBeTruthy();
});

test("정렬 기준 '사진 개수'를 처음 고르면 앨범별 이미지 개수를 조회해 정렬한다", async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('적은 사진') },
    { id: '2', getTitle: () => Promise.resolve('많은 사진') },
  ]);
  mockAlbumCoverPhoto('file:///few.jpg');
  mockAlbumCoverPhoto('file:///many.jpg');

  const queryExeMock = jest.fn().mockResolvedValue([]);
  queryExeMock.mockResolvedValueOnce([{ id: 'a' }]).mockResolvedValueOnce([{ id: 'b' }, { id: 'c' }, { id: 'd' }]);
  mediaLibrary.Query.mockImplementation(() => ({
    album: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    exe: queryExeMock,
  }));

  await render(<AlbumListScreen />);
  await screen.findByText('적은 사진');

  await fireEvent.press(screen.getByTestId('album-sort-button'));
  await fireEvent.press(screen.getByTestId('album-sort-criterion-photo_count'));

  expect(await screen.findByTestId('album-sort-direction-asc')).toBeTruthy();
  expect(cardOrder()).toEqual(['album-card-1', 'album-card-2']);
});

test('기본값은 그리드 뷰이고, 보기 버튼을 누르면 그리드 → 목록 → 날짜별 → 그리드 순으로 순환하며 DB에 저장된다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');
  const label = () => screen.getByTestId('album-view-mode-label').props.children;
  expect(label()).toBe('그리드');

  for (const [expected, saved] of [
    ['목록', 'list'],
    ['날짜별', 'date'],
    ['그리드', 'grid'],
  ]) {
    await fireEvent.press(screen.getByTestId('album-view-mode-toggle'));
    expect(label()).toBe(expected);
    expect(mockedSetAppSetting).toHaveBeenLastCalledWith('album_list_view_mode', saved);
    expect(screen.getByTestId('album-card-1')).toBeTruthy();
    expect(screen.getByText('여행 사진')).toBeTruthy();
  }
});

test('저장된 뷰 모드(app_settings)를 불러와 적용하고 거기서부터 순환한다', async () => {
  mockedGetAppSetting.mockImplementation((key) => {
    if (key === 'album_list_view_mode') return Promise.resolve('list');
    return Promise.resolve(null);
  });
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');

  expect(mockedGetAppSetting).toHaveBeenCalledWith('album_list_view_mode');
  expect(screen.getByTestId('album-view-mode-label').props.children).toBe('목록');

  await fireEvent.press(screen.getByTestId('album-view-mode-toggle'));

  expect(mockedSetAppSetting).toHaveBeenCalledWith('album_list_view_mode', 'date');
});

// 핀치로 열 수를 바꾸는 PanResponder는 루트 View의 start/move capture 핸들러로 붙는다.
function rootHasPinchHandlers(): boolean {
  const json = screen.toJSON() as any;
  const root = Array.isArray(json) ? json[0] : json;
  return typeof root.props.onStartShouldSetResponderCapture === 'function';
}

test('핀치(열 수 조절)는 그리드·날짜별 보기에만 붙고 목록 보기에서는 두 손가락 터치를 가로채지 않는다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');

  expect(rootHasPinchHandlers()).toBe(true); // 그리드
  await fireEvent.press(screen.getByTestId('album-view-mode-toggle'));
  expect(rootHasPinchHandlers()).toBe(false); // 목록
  await fireEvent.press(screen.getByTestId('album-view-mode-toggle'));
  expect(rootHasPinchHandlers()).toBe(true); // 날짜별
});

describe('날짜별 보기와 촬영일 정렬', () => {
  const d = (month: number, day: number) => new Date(2026, month - 1, day, 12).getTime();

  async function renderDateAlbums() {
    mockPermission({ state: 'granted' });
    const mediaLibrary = jest.requireMock('expo-media-library');
    mediaLibrary.Album.getAll.mockResolvedValueOnce([
      { id: '1', getTitle: () => Promise.resolve('수정 10월 · 촬영 8월') },
      { id: '2', getTitle: () => Promise.resolve('수정 9월 · 촬영 9월') },
      { id: '3', getTitle: () => Promise.resolve('수정 9월 · 촬영 없음') },
      { id: '4', getTitle: () => Promise.resolve('날짜 전혀 없음') },
    ]);
    mockAlbumCoverPhoto('file:///a.jpg', d(10, 3), d(8, 1));
    mockAlbumCoverPhoto('file:///b.jpg', d(9, 5), d(9, 2));
    mockAlbumCoverPhoto('file:///c.jpg', d(9, 20), null);
    mockAlbumCoverPhoto('file:///d.jpg', null, null);
    await render(<AlbumListScreen />);
    await screen.findByText('수정 10월 · 촬영 8월');
  }

  test('기본(수정일 기준)은 앨범을 월별로 묶고 최신 월이 먼저, 날짜를 모르는 앨범은 맨 뒤다', async () => {
    mockedGetAppSetting.mockImplementation((key) => Promise.resolve(key === 'album_list_view_mode' ? 'date' : null));
    await renderDateAlbums();
    expect(screen.getByText('2026년 10월')).toBeTruthy();
    expect(screen.getByText('2026년 9월')).toBeTruthy();
    expect(screen.getByText('날짜 없음')).toBeTruthy();
    expect(screen.queryByText('2026년 8월')).toBeNull();
    expect(cardOrder()).toEqual(['album-card-1', 'album-card-2', 'album-card-3', 'album-card-4']);
  });

  test("정렬 기준이 '촬영일'이면 촬영일로 묶고, 촬영일이 없는 앨범은 수정일로 대신한다", async () => {
    mockedGetAppSetting.mockImplementation((key) => {
      if (key === 'album_list_view_mode') return Promise.resolve('date');
      if (key === 'album_list_sort_criterion') return Promise.resolve('captured');
      if (key === 'album_list_sort_direction') return Promise.resolve('desc');
      return Promise.resolve(null);
    });
    await renderDateAlbums();
    // 9월: 촬영 9월(id2) + 촬영 없음→수정 9월(id3), 8월: id1, 날짜 없음: id4
    expect(screen.queryByText('2026년 10월')).toBeNull();
    expect(screen.getByText('2026년 9월')).toBeTruthy();
    expect(screen.getByText('2026년 8월')).toBeTruthy();
    // 섹션은 최신 월 먼저, 섹션 안은 현재 정렬(촬영일 내림차순: id3 수정 9/20 > id2 촬영 9/2)
    expect(cardOrder()).toEqual(['album-card-3', 'album-card-2', 'album-card-1', 'album-card-4']);
  });

  test("정렬 다이얼로그에 '촬영일' 기준이 있고 선택하면 저장된다", async () => {
    await renderDateAlbums();
    await fireEvent.press(screen.getByTestId('album-sort-button'));
    await fireEvent.press(screen.getByTestId('album-sort-criterion-captured'));
    expect(mockedSetAppSetting).toHaveBeenCalledWith('album_list_sort_criterion', 'captured');
  });

  test('묶음 기준 안내는 날짜별 보기의 정렬 다이얼로그에서만 보인다', async () => {
    await renderDateAlbums();
    await fireEvent.press(screen.getByTestId('album-sort-button'));
    expect(screen.queryByTestId('album-sort-footnote')).toBeNull();
  });

  test('날짜별 보기의 정렬 다이얼로그에는 어떤 날짜로 묶는지 안내가 보인다', async () => {
    mockedGetAppSetting.mockImplementation((key) => Promise.resolve(key === 'album_list_view_mode' ? 'date' : null));
    await renderDateAlbums();
    await fireEvent.press(screen.getByTestId('album-sort-button'));
    expect(screen.getByTestId('album-sort-footnote').props.children).toContain('촬영일');
  });

  test('촬영일 정렬: 촬영일시가 있으면 그 값, 없으면 수정시각으로 비교한다(내림차순)', async () => {
    mockedGetAppSetting.mockImplementation((key) => {
      if (key === 'album_list_sort_criterion') return Promise.resolve('captured');
      if (key === 'album_list_sort_direction') return Promise.resolve('desc');
      return Promise.resolve(null);
    });
    await renderDateAlbums();
    // 값: id1=8/1, id2=9/2, id3=(수정)9/20, id4=없음(맨 뒤)
    expect(cardOrder()).toEqual(['album-card-3', 'album-card-2', 'album-card-1', 'album-card-4']);
  });
});

test('제외(숨김) 처리된 앨범은 목록에서 보이지 않는다', async () => {
  mockedGetAppSetting.mockImplementation((key) => {
    if (key === 'album_list_hidden_folder_paths') return Promise.resolve(JSON.stringify(['file:///DCIM/family']));
    return Promise.resolve(null);
  });
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.resolve('가족') },
  ]);
  mockAlbumCoverPhoto('file:///DCIM/travel/1.jpg');
  mockAlbumCoverPhoto('file:///DCIM/family/1.jpg');
  await render(<AlbumListScreen />);

  expect(await screen.findByText('여행 사진')).toBeTruthy();
  expect(screen.queryByText('가족')).toBeNull();
});

test('설정 화면에서 숨김 변경 알림이 오면 목록을 다시 불러와 반영한다', async () => {
  let hiddenPaths: string[] = [];
  mockedGetAppSetting.mockImplementation((key) => {
    if (key === 'album_list_hidden_folder_paths') return Promise.resolve(JSON.stringify(hiddenPaths));
    return Promise.resolve(null);
  });
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.resolve('가족') },
  ]);
  mockAlbumCoverPhoto('file:///DCIM/travel/1.jpg');
  mockAlbumCoverPhoto('file:///DCIM/family/1.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('가족');

  hiddenPaths = ['file:///DCIM/family'];
  notifyHiddenFolderPathsChanged();

  await waitFor(() => expect(screen.queryByText('가족')).toBeNull());
  expect(screen.getByText('여행 사진')).toBeTruthy();
});

test('레거시 flat id 숨김 목록을 경로 기반으로 1회 이관한다', async () => {
  mockedGetAppSetting.mockImplementation((key) => {
    if (key === 'album_list_hidden_ids') return Promise.resolve(JSON.stringify(['2']));
    if (key === 'album_list_hidden_folder_paths') return Promise.resolve(null);
    return Promise.resolve(null);
  });
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.resolve('가족') },
  ]);
  mockAlbumCoverPhoto('file:///DCIM/travel/1.jpg');
  mockAlbumCoverPhoto('file:///DCIM/family/1.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');

  await waitFor(() => expect(screen.queryByText('가족')).toBeNull());
  expect(mockedSetAppSetting).toHaveBeenCalledWith('album_list_hidden_folder_paths', JSON.stringify(['file:///DCIM/family']));
});

test('앨범을 탭하면 해당 앨범의 갤러리 화면으로 이동한다', async () => {
  mockPermission({ state: 'granted' });
  mockNavigate.mockClear();
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  await render(<AlbumListScreen />);
  fireEvent.press(await screen.findByText('여행 사진'));
  expect(mockNavigate).toHaveBeenCalledWith('AlbumGallery', { deviceAlbumId: '1', displayName: '여행 사진' });
  // 목록에서 설정 화면으로 바로 가는 경로는 없다(갤러리 상단 버튼으로만 진입).
  expect(mockNavigate).not.toHaveBeenCalledWith('AlbumSettings', expect.anything());
});

test('리스트 뷰에서도 앨범을 탭하면 해당 앨범의 갤러리 화면으로 이동한다', async () => {
  mockPermission({ state: 'granted' });
  mockNavigate.mockClear();
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');
  await fireEvent.press(screen.getByTestId('album-view-mode-toggle'));
  fireEvent.press(await screen.findByTestId('album-card-1'));
  expect(mockNavigate).toHaveBeenCalledWith('AlbumGallery', { deviceAlbumId: '1', displayName: '여행 사진' });
});

// FR-AD: 배너 광고는 화면 맨 아래(루트 View의 마지막 자식)에 붙는다 — 갤러리 도입 이후에도 이
// 위치가 바뀌지 않는지 고정한다. 현재 동작: 배너는 목록 본문(AlbumListContent)에만 있고,
// 권한 안내(rationale/blocked/partial_unsupported)·로딩 화면에는 없다.
test('granted 상태의 목록 화면에서 banner-ad가 루트 View의 마지막 자식이다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
  mockAlbumCoverPhoto('file:///travel.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');
  expect(screen.getByTestId('banner-ad')).toBeTruthy();
  expect(isBannerLastChildOfRoot(screen.toJSON() as any)).toBe(true);
});

test('앨범이 하나도 없는 빈 목록에서도 banner-ad가 루트 View의 마지막 자식이다', async () => {
  mockPermission({ state: 'granted' });
  await render(<AlbumListScreen />);
  await waitFor(() => expect(screen.getByTestId('banner-ad')).toBeTruthy());
  expect(isBannerLastChildOfRoot(screen.toJSON() as any)).toBe(true);
});

test.each(['rationale', 'blocked', 'partial_unsupported'] as const)(
  '권한 안내 화면(%s)에는 banner-ad가 없다',
  async (state) => {
    mockPermission({ state });
    await render(<AlbumListScreen />);
    expect(screen.queryByTestId('banner-ad')).toBeNull();
  }
);

// FR-A1: 사진이 없고 영상만 있는 폴더는 영상 권한이 있어 영상 행이 조회될 때만 목록에 나타난다.
function mockAlbumCoverVideoOnly(uri: string | null) {
  // 사진 Query 두 개는 비어 있고, 영상 Query 두 개가 결과를 돌려준다.
  mockCoverQueries(null);
  mockCoverQueries(uri ? { uri, modifiedAt: null, capturedAt: null } : null);
}

test('영상 권한으로 영상 행이 조회되면 영상 전용 폴더가 목록에 나타난다(영상 프레임 커버)', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '9', getTitle: () => Promise.resolve('영상 폴더') }]);
  mockAlbumCoverVideoOnly('file:///storage/emulated/0/Movies/clip.mp4');
  await render(<AlbumListScreen />);
  expect(await screen.findByText('영상 폴더')).toBeTruthy();
  expect(screen.getByTestId('album-video-cover-9')).toBeTruthy();
  expect(screen.queryByTestId('album-thumbnail-9')).toBeNull();
  expect(screen.getByTestId('album-video-frame-9').props.source).toEqual({
    uri: 'file:///storage/emulated/0/Movies/clip.mp4',
  });
});

test('촬영일(DATE_TAKEN)이 없는 새 영상이 있으면 촬영일 있는 옛 영상 대신 커버가 된다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '9', getTitle: () => Promise.resolve('영상 폴더') }]);
  mockCoverQueries(null);
  mockCoverQueries(
    { uri: 'file:///Movies/old.mp4', modifiedAt: 1000, capturedAt: 1000 },
    { uri: 'file:///Movies/new.mp4', modifiedAt: 5000, capturedAt: null }
  );
  await render(<AlbumListScreen />);
  await screen.findByText('영상 폴더');
  expect(screen.getByTestId('album-video-frame-9').props.source).toEqual({ uri: 'file:///Movies/new.mp4' });

  // 두 번째 후보 쿼리는 촬영일 오름차순(NULL이 맨 앞) + 수정시각 내림차순이다.
  const orderBys = mediaLibrary.Query.mock.results.map(
    (r: { value: { orderBy: jest.Mock } }) => r.value.orderBy.mock.calls
  );
  expect(orderBys).toContainEqual([
    [{ key: 'creationTime', ascending: true }],
    [{ key: 'modificationTime', ascending: false }],
  ]);
});

test('앱이 백그라운드에서 돌아오면 앨범 목록을 다시 조회한다', async () => {
  const addListener = jest.spyOn(AppState, 'addEventListener');
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
  mockAlbumCoverPhoto('file:///thumb.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');
  const callsBefore = mediaLibrary.Album.getAll.mock.calls.length;

  const handler = addListener.mock.calls[addListener.mock.calls.length - 1][1] as (state: string) => void;
  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.resolve('새 폴더') },
  ]);
  mockAlbumCoverPhoto('file:///thumb.jpg');
  mockAlbumCoverPhoto('file:///new.mp4');
  await act(async () => handler('background'));
  expect(mediaLibrary.Album.getAll.mock.calls.length).toBe(callsBefore);
  await act(async () => handler('active'));

  expect(await screen.findByText('새 폴더')).toBeTruthy();
  expect(mediaLibrary.Album.getAll.mock.calls.length).toBe(callsBefore + 1);
  // mockRestore는 하지 않는다: jest 환경의 AppState.addEventListener는 이미 mock 함수라서 restore하면
  // 구현({ remove })까지 지워져 이후 테스트의 언마운트에서 subscription.remove가 깨진다.
});

test('다른 화면(갤러리 등)이 위에 있을 때 앱이 돌아오면 바로 재조회하지 않고, 이 화면에 포커스될 때 한 번 재조회한다', async () => {
  const addListener = jest.spyOn(AppState, 'addEventListener');
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
  mockAlbumCoverPhoto('file:///thumb.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');
  const callsBefore = mediaLibrary.Album.getAll.mock.calls.length;
  const handler = addListener.mock.calls[addListener.mock.calls.length - 1][1] as (state: string) => void;

  mockIsFocused = false;
  try {
    await act(async () => handler('background'));
    await act(async () => handler('active'));
    expect(mediaLibrary.Album.getAll.mock.calls.length).toBe(callsBefore);

    mockIsFocused = true;
    mediaLibrary.Album.getAll.mockResolvedValueOnce([
      { id: '1', getTitle: () => Promise.resolve('여행 사진') },
      { id: '2', getTitle: () => Promise.resolve('새 폴더') },
    ]);
    mockAlbumCoverPhoto('file:///thumb.jpg');
    mockAlbumCoverPhoto('file:///new.mp4');
    await act(async () => mockRefocus());
    expect(await screen.findByText('새 폴더')).toBeTruthy();
    expect(mediaLibrary.Album.getAll.mock.calls.length).toBe(callsBefore + 1);

    // 표시는 한 번 쓰면 지워진다 — 다시 포커스돼도 추가 재조회 없음.
    await act(async () => mockRefocus());
    expect(mediaLibrary.Album.getAll.mock.calls.length).toBe(callsBefore + 1);
  } finally {
    mockIsFocused = true;
  }
});

test('가려진 동안 복귀 표시가 세워져도 내용 변경 알림으로 재조회했으면 포커스 때 다시 조회하지 않는다', async () => {
  const addListener = jest.spyOn(AppState, 'addEventListener');
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
  mockAlbumCoverPhoto('file:///thumb.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');
  const callsBefore = mediaLibrary.Album.getAll.mock.calls.length;
  const handler = addListener.mock.calls[addListener.mock.calls.length - 1][1] as (state: string) => void;

  mockIsFocused = false;
  try {
    // 갤러리에서 삭제: 시스템 다이얼로그 복귀(표시만 세움) → 작업 완료 알림(재조회 1회).
    await act(async () => handler('background'));
    await act(async () => handler('active'));
    mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
    mockAlbumCoverPhoto('file:///thumb.jpg');
    await act(async () => notifyAlbumContentsChanged());
    await waitFor(() => expect(mediaLibrary.Album.getAll.mock.calls.length).toBe(callsBefore + 1));

    mockIsFocused = true;
    await act(async () => mockRefocus());
    expect(mediaLibrary.Album.getAll.mock.calls.length).toBe(callsBefore + 1);
  } finally {
    mockIsFocused = true;
  }
});

// jest의 RefreshControl mock은 props를 렌더하지 않으므로, 목록(스크롤 뷰 host)이 받은 refreshControl 요소의 props를 읽는다.
function albumRefresh(): { refreshing: boolean; enabled?: boolean; onRefresh: () => void } | undefined {
  return screen.getByTestId('album-list').props.refreshControl?.props;
}

test('목록을 아래로 당기면 앨범을 다시 조회하고, 끝나면 새로고침 표시를 내린다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
  mockAlbumCoverPhoto('file:///thumb.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');
  const callsBefore = mediaLibrary.Album.getAll.mock.calls.length;

  mediaLibrary.Album.getAll.mockResolvedValueOnce([
    { id: '1', getTitle: () => Promise.resolve('여행 사진') },
    { id: '2', getTitle: () => Promise.resolve('새 폴더') },
  ]);
  mockAlbumCoverPhoto('file:///thumb.jpg');
  mockAlbumCoverPhoto('file:///new.jpg');
  await act(async () => albumRefresh()!.onRefresh());

  expect(await screen.findByText('새 폴더')).toBeTruthy();
  expect(mediaLibrary.Album.getAll.mock.calls.length).toBe(callsBefore + 1);
  await waitFor(() => expect(albumRefresh()!.refreshing).toBe(false));
});

test('새로고침 조회가 실패해도 새로고침 표시를 내린다(다시 당길 수 있게)', async () => {
  const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
  mockAlbumCoverPhoto('file:///thumb.jpg');
  await render(<AlbumListScreen />);
  await screen.findByText('여행 사진');

  mediaLibrary.Album.getAll.mockRejectedValueOnce(new Error('boom'));
  await act(async () => albumRefresh()!.onRefresh());

  await waitFor(() => expect(albumRefresh()!.refreshing).toBe(false));
  // 기존 목록은 그대로 남는다.
  expect(screen.getByText('여행 사진')).toBeTruthy();
  warnSpy.mockRestore();
});

test('영상 프레임을 못 그리면 영상 커버가 아이콘으로 대체된다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '9', getTitle: () => Promise.resolve('영상 폴더') }]);
  mockAlbumCoverVideoOnly('file:///storage/emulated/0/Movies/clip.mp4');
  await render(<AlbumListScreen />);
  await screen.findByText('영상 폴더');

  await act(async () => {
    screen.getByTestId('album-video-frame-9').props.onError();
  });

  expect(screen.queryByTestId('album-video-frame-9')).toBeNull();
  expect(screen.getByText('🎞')).toBeTruthy();
});

test('영상 권한이 없어 영상 행이 조회되지 않으면 영상 전용 폴더는 나타나지 않는다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '9', getTitle: () => Promise.resolve('영상 폴더') }]);
  mockAlbumCoverVideoOnly(null);
  await render(<AlbumListScreen />);
  await waitFor(() => expect(screen.getByText('사진 앨범이 없어요')).toBeTruthy());
  expect(screen.queryByText('영상 폴더')).toBeNull();
});

test('영상 전용 폴더를 탭하면 갤러리로 이동한다', async () => {
  mockPermission({ state: 'granted' });
  mockNavigate.mockClear();
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '9', getTitle: () => Promise.resolve('영상 폴더') }]);
  mockAlbumCoverVideoOnly('file:///storage/emulated/0/Movies/clip.mp4');
  await render(<AlbumListScreen />);
  await fireEvent.press(await screen.findByText('영상 폴더'));
  expect(mockNavigate).toHaveBeenCalledWith('AlbumGallery', { deviceAlbumId: '9', displayName: '영상 폴더' });
});

test('사진과 영상이 모두 없는 폴더(오디오 전용 등)는 계속 목록에서 제외된다', async () => {
  mockPermission({ state: 'granted' });
  const mediaLibrary = jest.requireMock('expo-media-library');
  mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '3', getTitle: () => Promise.resolve('알림음') }]);
  mockAlbumCoverVideoOnly(null);
  await render(<AlbumListScreen />);
  await waitFor(() => expect(screen.getByText('사진 앨범이 없어요')).toBeTruthy());
});

describe('앨범 단위 파일 관리(삭제·이동·복사·이름 변경)', () => {
  const MOVE_CACHE = JSON.stringify([
    { id: '1', title: '여행', folderPath: 'file:///storage/emulated/0/Pictures/travel' },
    { id: '2', title: '가족', folderPath: 'file:///storage/emulated/0/Pictures/family' },
    { id: '3', title: '문서', folderPath: 'file:///storage/emulated/0/Pictures/docs' },
  ]);

  async function renderTwoAlbums() {
    mockPermission({ state: 'granted' });
    const mediaLibrary = jest.requireMock('expo-media-library');
    mediaLibrary.Album.getAll.mockResolvedValueOnce([
      { id: '1', getTitle: () => Promise.resolve('여행') },
      { id: '2', getTitle: () => Promise.resolve('가족') },
    ]);
    mockAlbumCoverPhoto('file:///storage/emulated/0/Pictures/travel/a.jpg');
    mockAlbumCoverPhoto('file:///storage/emulated/0/Pictures/family/b.jpg');
    await render(<AlbumListScreen />);
    await screen.findByText('여행');
  }

  const renameContext = { oldDeviceAlbumId: '1', oldItems: [], newTitle: '제주 여행', newDirectory: '/x' };

  beforeEach(() => {
    mockIsFileManagementAvailable.mockReturnValue(true);
    mockRunAlbumsMutation.mockReset();
    mockCaptureRenameContext.mockReset().mockResolvedValue(renameContext);
    mockMigrateRenamedAlbum.mockReset().mockResolvedValue({ found: true, settingsMigrated: true });
    mockedGetAppSetting.mockImplementation(async (key: string) => (key === 'album_thumbnail_cache' ? MOVE_CACHE : null));
  });

  afterEach(() => {
    mockIsFileManagementAvailable.mockReturnValue(false);
    mockIsDirectMoveSupported.mockReturnValue(false);
    mockFindFolderGrant.mockReturnValue(null);
  });

  // 회귀: 복사 다이얼로그를 열었다 닫은 뒤에도, 권한이 이미 있는 상태의 이름 변경(이동)은 복사가 아니라 이동이어야 한다.
  test('복사 다이얼로그를 연 적이 있어도 Pictures 밖 앨범 이름 변경은 moveDirect(이동)이다', async () => {
    mockIsDirectMoveSupported.mockReturnValue(true);
    mockFindFolderGrant.mockReturnValue({ treeDocId: 'primary:_MyData', destinationDocId: 'primary:_MyData/x' });
    mockRunAlbumsMutation.mockResolvedValue({
      summary: { removedIds: ['a'], remainingIds: [] },
      error: null,
      emptiedAlbumIds: ['7'],
    });
    mockPermission({ state: 'granted' });
    const mediaLibrary = jest.requireMock('expo-media-library');
    mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '7', getTitle: () => Promise.resolve('Private') }]);
    mockAlbumCoverPhoto('file:///storage/emulated/0/_MyData/Photo/Private/a.jpg');
    await render(<AlbumListScreen />);
    await screen.findByText('Private');
    await fireEvent(screen.getByTestId('album-card-7'), 'longPress');

    await fireEvent.press(screen.getByTestId('selection-copy'));
    await fireEvent.press(await screen.findByTestId('move-target-cancel'));

    await fireEvent.press(screen.getByTestId('selection-rename'));
    await fireEvent.changeText(screen.getByTestId('rename-input'), 'Secret');
    await fireEvent.press(screen.getByTestId('rename-confirm'));
    expect(mockRunAlbumsMutation).toHaveBeenCalledWith(
      ['7'],
      { kind: 'moveDirect', destinationDir: '/storage/emulated/0/_MyData/Photo/Secret' },
      { keepSelectedPhotos: true }
    );
  });

  // refreshControl을 빼면 Android ScrollView의 트리가 바뀌어 목록이 다시 마운트되고 스크롤이 맨 위로 간다.
  test('선택 모드에서는 refreshControl을 남긴 채 비활성화하고, 선택 모드를 끄면 다시 켠다', async () => {
    await renderTwoAlbums();
    expect(albumRefresh()!.enabled).toBe(true);
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    expect(albumRefresh()!.enabled).toBe(false);
    await fireEvent.press(screen.getByTestId('selection-cancel'));
    expect(albumRefresh()!.enabled).toBe(true);
  });

  test('파일 관리를 지원하지 않는 환경에서도 선택 모드는 켜지되(즐겨찾기), 파일 작업 버튼은 없다', async () => {
    mockIsFileManagementAvailable.mockReturnValue(false);
    await renderTwoAlbums();
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    expect(screen.getByTestId('selection-bar')).toBeTruthy();
    expect(screen.getByTestId('selection-favorite')).toBeTruthy();
    expect(screen.queryByTestId('selection-move')).toBeNull();
    expect(screen.queryByTestId('selection-copy')).toBeNull();
    expect(screen.queryByTestId('selection-delete')).toBeNull();
    expect(screen.queryByTestId('selection-rename')).toBeNull();
  });

  test('길게 누르면 선택 모드가 되고, 탭은 열기가 아니라 선택 토글이며, ✕로 끈다', async () => {
    await renderTwoAlbums();
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    expect(screen.getByTestId('selection-bar')).toBeTruthy();
    expect(screen.getByTestId('selection-count')).toHaveTextContent('1개 선택');
    expect(screen.getByTestId('album-select-check-1')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('album-card-2'));
    expect(screen.getByTestId('selection-count')).toHaveTextContent('2개 선택');
    expect(mockNavigate).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('album-card-2'));
    expect(screen.queryByTestId('album-select-check-2')).toBeNull();

    await fireEvent.press(screen.getByTestId('selection-cancel'));
    expect(screen.queryByTestId('selection-bar')).toBeNull();
  });

  test('삭제: 선택한 앨범들을 한 번에 요청하고, 성공하면 선택 모드가 끝난다', async () => {
    mockRunAlbumsMutation.mockResolvedValue({
      summary: { removedIds: ['a', 'b'], remainingIds: [] },
      error: null,
      emptiedAlbumIds: ['1', '2'],
    });
    await renderTwoAlbums();
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    await fireEvent.press(screen.getByTestId('album-card-2'));
    await fireEvent.press(screen.getByTestId('selection-delete'));
    expect(mockRunAlbumsMutation).toHaveBeenCalledWith(['1', '2'], { kind: 'delete' }, { keepSelectedPhotos: false });
    await waitFor(() => expect(screen.queryByTestId('selection-bar')).toBeNull());
    expect(mockCaptureRenameContext).not.toHaveBeenCalled();
    expect(mockMigrateRenamedAlbum).not.toHaveBeenCalled();
  });

  test('앨범 작업 중(시스템 확인 다이얼로그 복귀) 앱이 active가 돼도 재조회하지 않는다', async () => {
    const addListener = jest.spyOn(AppState, 'addEventListener');
    let finish: (value: unknown) => void = () => {};
    mockRunAlbumsMutation.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    await renderTwoAlbums();
    const mediaLibrary = jest.requireMock('expo-media-library');
    const callsBefore = mediaLibrary.Album.getAll.mock.calls.length;
    const handler = addListener.mock.calls[addListener.mock.calls.length - 1][1] as (state: string) => void;

    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    await act(async () => {
      fireEvent.press(screen.getByTestId('selection-delete'));
    });
    await act(async () => handler('background'));
    await act(async () => handler('active'));
    expect(mediaLibrary.Album.getAll.mock.calls.length).toBe(callsBefore);

    await act(async () => finish({ summary: { removedIds: ['a'], remainingIds: [] }, error: null, emptiedAlbumIds: [] }));
    await waitFor(() => expect(screen.queryByTestId('selection-bar')).toBeNull());

    // 작업이 끝난 뒤의 복귀는 평소처럼 재조회한다.
    mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행') }]);
    mockAlbumCoverPhoto('file:///storage/emulated/0/Pictures/travel/a.jpg');
    await act(async () => handler('background'));
    await act(async () => handler('active'));
    await waitFor(() => expect(mediaLibrary.Album.getAll.mock.calls.length).toBe(callsBefore + 1));
  });

  test('취소/실패하면 선택이 유지되고 이유를 안내한다', async () => {
    mockRunAlbumsMutation.mockResolvedValue({
      summary: { removedIds: [], remainingIds: ['a'] },
      error: new Error("User didn't grant write permission to requested files."),
      emptiedAlbumIds: [],
    });
    await renderTwoAlbums();
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    await fireEvent.press(screen.getByTestId('selection-delete'));
    expect(await screen.findByTestId('album-mutation-notice')).toBeTruthy();
    expect(screen.getByTestId('selection-bar')).toBeTruthy();
  });

  test('이동: 대상 목록에서 선택한 앨범들을 빼고, 고르면 move 작업을 실행한다', async () => {
    mockRunAlbumsMutation.mockResolvedValue({
      summary: { removedIds: ['a'], remainingIds: [] },
      error: null,
      emptiedAlbumIds: ['1', '2'],
    });
    await renderTwoAlbums();
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    await fireEvent.press(screen.getByTestId('album-card-2'));
    await fireEvent.press(screen.getByTestId('selection-move'));
    expect(await screen.findByTestId('move-target-3')).toBeTruthy();
    expect(screen.queryByTestId('move-target-1')).toBeNull();
    expect(screen.queryByTestId('move-target-2')).toBeNull();
    await fireEvent.press(screen.getByTestId('move-target-3'));
    expect(mockRunAlbumsMutation).toHaveBeenCalledWith(
      ['1', '2'],
      { kind: 'move', targetAlbumId: '3' },
      { keepSelectedPhotos: false }
    );
  });

  test('복사: 완료 안내가 뜨고 선택 모드가 끝난다', async () => {
    mockRunAlbumsMutation.mockResolvedValue({
      summary: { removedIds: ['a', 'b', 'c'], remainingIds: [] },
      error: null,
      emptiedAlbumIds: [],
    });
    await renderTwoAlbums();
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    await fireEvent.press(screen.getByTestId('selection-copy'));
    await fireEvent.press(await screen.findByTestId('move-target-3'));
    expect(mockRunAlbumsMutation).toHaveBeenCalledWith(
      ['1'],
      { kind: 'copy', targetAlbumId: '3' },
      { keepSelectedPhotos: false }
    );
    expect(await screen.findByText('3개를 복사했어요')).toBeTruthy();
    expect(screen.queryByTestId('selection-bar')).toBeNull();
  });

  test('이름 변경은 앨범이 1개일 때만 보이고, 같은 상위 폴더의 새 이름으로 옮긴다', async () => {
    mockRunAlbumsMutation.mockResolvedValue({
      summary: { removedIds: ['a'], remainingIds: [] },
      error: null,
      emptiedAlbumIds: ['1'],
    });
    await renderTwoAlbums();
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    expect(screen.getByTestId('selection-rename')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('album-card-2'));
    expect(screen.queryByTestId('selection-rename')).toBeNull();
    await fireEvent.press(screen.getByTestId('album-card-2'));

    await fireEvent.press(screen.getByTestId('selection-rename'));
    expect(screen.getByTestId('rename-input').props.value).toBe('여행');
    // 같은 상위 폴더(Pictures)에 이미 있는 폴더 이름(family)으로는 바꿀 수 없다.
    await fireEvent.changeText(screen.getByTestId('rename-input'), 'family');
    expect(screen.getByTestId('rename-error')).toBeTruthy();
    expect(screen.getByTestId('rename-confirm').props.accessibilityState.disabled).toBe(true);

    await fireEvent.changeText(screen.getByTestId('rename-input'), '제주 여행');
    await fireEvent.press(screen.getByTestId('rename-confirm'));
    // 앨범이 Pictures 아래라 권한 없이 MediaStore로 새 이름 폴더를 만들며 옮긴다.
    expect(mockCaptureRenameContext).toHaveBeenCalledWith('1', '제주 여행', '/storage/emulated/0/Pictures/제주 여행');
    // 선택 사진 기록은 지우지 않고(keepSelectedPhotos) 성공 뒤 앨범 설정을 새 앨범으로 옮긴다.
    expect(mockRunAlbumsMutation).toHaveBeenCalledWith(
      ['1'],
      { kind: 'moveToNew', folderName: '제주 여행' },
      { keepSelectedPhotos: true }
    );
    await waitFor(() => expect(mockMigrateRenamedAlbum).toHaveBeenCalledWith(renameContext));
  });

  test('이름 변경이 실패(취소)하면 앨범 설정을 옮기지 않는다', async () => {
    mockRunAlbumsMutation.mockResolvedValue({
      summary: { removedIds: [], remainingIds: ['a'] },
      error: new Error("User didn't grant write permission to requested files."),
      emptiedAlbumIds: [],
    });
    await renderTwoAlbums();
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    await fireEvent.press(screen.getByTestId('selection-rename'));
    await fireEvent.changeText(screen.getByTestId('rename-input'), '제주 여행');
    await fireEvent.press(screen.getByTestId('rename-confirm'));
    await screen.findByTestId('album-mutation-notice');
    expect(mockMigrateRenamedAlbum).not.toHaveBeenCalled();
  });

  describe('영상 권한이 없을 때', () => {
    function lackVideoPermission(video: Parameters<typeof mockPermission>[1] = { state: 'idle' }) {
      mockPermission({ state: 'granted' }, video);
    }

    test('앨범 단위 삭제 전에 영상이 처리되지 않는다고 알리고, "영상 빼고 진행"을 고르면 삭제한다', async () => {
      mockRunAlbumsMutation.mockResolvedValue({
        summary: { removedIds: ['a'], remainingIds: [] },
        error: null,
        emptiedAlbumIds: ['1'],
      });
      lackVideoPermission();
      const mediaLibrary = jest.requireMock('expo-media-library');
      mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행') }]);
      mockAlbumCoverPhoto('file:///storage/emulated/0/Pictures/travel/a.jpg');
      await render(<AlbumListScreen />);
      await screen.findByText('여행');
      await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
      await fireEvent.press(screen.getByTestId('selection-delete'));

      expect(await screen.findByTestId('video-prompt-body')).toBeTruthy();
      expect(mockRunAlbumsMutation).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByTestId('video-prompt-proceed'));
      expect(mockRunAlbumsMutation).toHaveBeenCalledTimes(1);
    });

    test('취소하면 아무것도 하지 않고, "영상 권한 허용"은 영상 권한 요청을 시작한다', async () => {
      const start = jest.fn();
      lackVideoPermission({ state: 'idle', start });
      const mediaLibrary = jest.requireMock('expo-media-library');
      mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행') }]);
      mockAlbumCoverPhoto('file:///storage/emulated/0/Pictures/travel/a.jpg');
      await render(<AlbumListScreen />);
      await screen.findByText('여행');
      await fireEvent(screen.getByTestId('album-card-1'), 'longPress');

      await fireEvent.press(screen.getByTestId('selection-delete'));
      await fireEvent.press(await screen.findByTestId('video-prompt-cancel'));
      expect(mockRunAlbumsMutation).not.toHaveBeenCalled();

      await fireEvent.press(screen.getByTestId('selection-copy'));
      await fireEvent.press(await screen.findByTestId('video-prompt-allow'));
      expect(start).toHaveBeenCalledTimes(1);
    });

    test('이동·복사·이름 변경도 같은 안내를 거친다', async () => {
      lackVideoPermission();
      const mediaLibrary = jest.requireMock('expo-media-library');
      mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행') }]);
      mockAlbumCoverPhoto('file:///storage/emulated/0/Pictures/travel/a.jpg');
      await render(<AlbumListScreen />);
      await screen.findByText('여행');
      await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
      for (const button of ['selection-move', 'selection-copy', 'selection-rename']) {
        await fireEvent.press(screen.getByTestId(button));
        await fireEvent.press(await screen.findByTestId('video-prompt-cancel'));
      }
      expect(screen.queryByTestId('rename-input')).toBeNull();
    });

    test('설명 화면에서 취소한 뒤 영상 권한이 다른 경로로 허용돼도 멈춰 뒀던 작업이 갑자기 실행되지 않는다', async () => {
      const start = jest.fn();
      lackVideoPermission({ state: 'idle', start });
      const mediaLibrary = jest.requireMock('expo-media-library');
      mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행') }]);
      mockAlbumCoverPhoto('file:///storage/emulated/0/Pictures/travel/a.jpg');
      const { rerender } = await render(<AlbumListScreen />);
      await screen.findByText('여행');
      await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
      await fireEvent.press(screen.getByTestId('selection-delete'));
      await fireEvent.press(await screen.findByTestId('video-prompt-allow'));

      // 권한 요청이 시작돼 설명 화면이 뜨고(rationale), 사용자가 취소해 다시 idle로 돌아온다.
      for (const state of ['rationale', 'idle', 'granted'] as const) {
        lackVideoPermission({ state });
        await rerender(<AlbumListScreen />);
      }
      expect(mockRunAlbumsMutation).not.toHaveBeenCalled();
    });

    test('권한 요청이 허용으로 끝나면 멈춰 뒀던 작업을 이어서 실행한다', async () => {
      mockRunAlbumsMutation.mockResolvedValue({
        summary: { removedIds: ['a'], remainingIds: [] },
        error: null,
        emptiedAlbumIds: ['1'],
      });
      lackVideoPermission({ state: 'idle' });
      const mediaLibrary = jest.requireMock('expo-media-library');
      mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행') }]);
      mockAlbumCoverPhoto('file:///storage/emulated/0/Pictures/travel/a.jpg');
      const { rerender } = await render(<AlbumListScreen />);
      await screen.findByText('여행');
      await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
      await fireEvent.press(screen.getByTestId('selection-delete'));
      await fireEvent.press(await screen.findByTestId('video-prompt-allow'));

      for (const state of ['rationale', 'requesting', 'granted'] as const) {
        lackVideoPermission({ state });
        await rerender(<AlbumListScreen />);
      }
      await waitFor(() => expect(mockRunAlbumsMutation).toHaveBeenCalledTimes(1));
    });

    test('영상 권한이 허용되어 있으면 안내 없이 바로 진행한다', async () => {
      mockRunAlbumsMutation.mockResolvedValue({
        summary: { removedIds: ['a'], remainingIds: [] },
        error: null,
        emptiedAlbumIds: ['1'],
      });
      await renderTwoAlbums();
      await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
      await fireEvent.press(screen.getByTestId('selection-delete'));
      expect(screen.queryByTestId('video-prompt-body')).toBeNull();
      expect(mockRunAlbumsMutation).toHaveBeenCalledTimes(1);
    });
  });

  test('폴더 접근(SAF)을 쓸 수 없는 빌드에서 Pictures 밖 앨범 이름 변경은 권한 안내 대신 이유만 알린다', async () => {
    mockIsDirectMoveSupported.mockReturnValue(false);
    mockPermission({ state: 'granted' });
    const mediaLibrary = jest.requireMock('expo-media-library');
    mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '7', getTitle: () => Promise.resolve('Camera') }]);
    mockAlbumCoverPhoto('file:///storage/emulated/0/DCIM/Camera/a.jpg');
    await render(<AlbumListScreen />);
    await screen.findByText('Camera');
    await fireEvent(screen.getByTestId('album-card-7'), 'longPress');
    await fireEvent.press(screen.getByTestId('selection-rename'));
    await fireEvent.changeText(screen.getByTestId('rename-input'), 'Camera2');
    await fireEvent.press(screen.getByTestId('rename-confirm'));

    expect(await screen.findByText(/이 버전에서는 미디어 폴더/)).toBeTruthy();
    expect(screen.queryByTestId('folder-access-why')).toBeNull();
    expect(mockRunAlbumsMutation).not.toHaveBeenCalled();
  });

  test('Pictures 밖 앨범의 이름 변경은 폴더 접근 안내를 거쳐 직접 이동으로 간다', async () => {
    mockIsDirectMoveSupported.mockReturnValue(true);
    mockPermission({ state: 'granted' });
    const mediaLibrary = jest.requireMock('expo-media-library');
    mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '7', getTitle: () => Promise.resolve('Private') }]);
    mockAlbumCoverPhoto('file:///storage/emulated/0/_MyData/Photo/Private/a.jpg');
    await render(<AlbumListScreen />);
    await screen.findByText('Private');
    await fireEvent(screen.getByTestId('album-card-7'), 'longPress');
    await fireEvent.press(screen.getByTestId('selection-rename'));
    await fireEvent.changeText(screen.getByTestId('rename-input'), 'Secret');
    await fireEvent.press(screen.getByTestId('rename-confirm'));
    expect(await screen.findByTestId('folder-access-why')).toBeTruthy();
    expect(mockFindFolderGrant).toHaveBeenCalledWith('/storage/emulated/0/_MyData/Photo/Secret');
    expect(mockRunAlbumsMutation).not.toHaveBeenCalled();
  });

  test('선택 모드에서도 banner-ad는 루트 View의 마지막 자식이다', async () => {
    await renderTwoAlbums();
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    expect(isBannerLastChildOfRoot(screen.toJSON() as any)).toBe(true);
  });
});

describe('즐겨찾기 앨범', () => {
  const FAVORITES_KEY = 'album_list_favorite_directories';
  const TRAVEL_DIR = '/storage/emulated/0/Pictures/travel';
  let stored: Record<string, string | null>;

  beforeEach(() => {
    stored = {};
    mockedGetAppSetting.mockImplementation(async (key: string) => stored[key] ?? null);
  });

  afterEach(() => {
    mockIsFileManagementAvailable.mockReturnValue(false);
  });

  // 제목순(이름 오름차순)으로 정렬하면 가족 < 바다 < 여행 순서다.
  async function renderThreeAlbums() {
    stored.album_list_sort_criterion = 'title';
    mockPermission({ state: 'granted' });
    const mediaLibrary = jest.requireMock('expo-media-library');
    mediaLibrary.Album.getAll.mockResolvedValueOnce([
      { id: '1', getTitle: () => Promise.resolve('여행') },
      { id: '2', getTitle: () => Promise.resolve('가족') },
      { id: '3', getTitle: () => Promise.resolve('바다') },
    ]);
    mockAlbumCoverPhoto('file:///storage/emulated/0/Pictures/travel/a.jpg');
    mockAlbumCoverPhoto('file:///storage/emulated/0/Pictures/family/b.jpg');
    mockAlbumCoverPhoto('file:///storage/emulated/0/Pictures/sea/c.jpg');
    await render(<AlbumListScreen />);
    await screen.findByText('여행');
  }

  const cardOrder = () => screen.getAllByTestId(/^album-card-/).map((node) => node.props.testID);

  test.each(['grid', 'list'])('%s 보기: 즐겨찾기가 맨 위 묶음에 있고 아래 목록에는 다시 나오지 않는다', async (mode) => {
    stored.album_list_view_mode = mode;
    stored[FAVORITES_KEY] = JSON.stringify([TRAVEL_DIR]);
    await renderThreeAlbums();
    expect(screen.getByText('즐겨찾기')).toBeTruthy();
    expect(screen.getByText('앨범')).toBeTruthy();
    expect(cardOrder()).toEqual(['album-card-1', 'album-card-2', 'album-card-3']);
    expect(screen.getByTestId('album-favorite-mark-1')).toBeTruthy();
    expect(screen.queryByTestId('album-favorite-mark-2')).toBeNull();
  });

  test('즐겨찾기가 없으면 묶음 머리글 없이 정렬 순서 그대로다', async () => {
    await renderThreeAlbums();
    expect(screen.queryByText('즐겨찾기')).toBeNull();
    expect(cardOrder()).toEqual(['album-card-2', 'album-card-3', 'album-card-1']);
  });

  test('모든 앨범이 즐겨찾기면 아래 목록 머리글도 빈 안내도 없다', async () => {
    stored[FAVORITES_KEY] = JSON.stringify([
      TRAVEL_DIR,
      '/storage/emulated/0/Pictures/family',
      '/storage/emulated/0/Pictures/sea',
    ]);
    await renderThreeAlbums();
    expect(screen.getByText('즐겨찾기')).toBeTruthy();
    expect(screen.queryByText('앨범')).toBeNull();
    expect(screen.queryByText('사진 앨범이 없어요')).toBeNull();
  });

  test('날짜별 보기는 즐겨찾기 묶음 없이 표시만 한다', async () => {
    stored.album_list_view_mode = 'date';
    stored[FAVORITES_KEY] = JSON.stringify([TRAVEL_DIR]);
    await renderThreeAlbums();
    expect(screen.queryByText('즐겨찾기')).toBeNull();
    expect(screen.getByTestId('album-favorite-mark-1')).toBeTruthy();
  });

  test('선택한 앨범을 즐겨찾기에 추가하고, 모두 즐겨찾기면 해제한다', async () => {
    await renderThreeAlbums();
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    expect(screen.getByTestId('selection-favorite')).toHaveTextContent('즐겨찾기', { exact: true });
    await fireEvent.press(screen.getByTestId('selection-favorite'));
    expect(mockedSetAppSetting).toHaveBeenLastCalledWith(FAVORITES_KEY, JSON.stringify([TRAVEL_DIR]));
    expect(screen.queryByTestId('selection-bar')).toBeNull();
    expect(cardOrder()[0]).toBe('album-card-1');

    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    expect(screen.getByTestId('selection-favorite')).toHaveTextContent('즐겨찾기 해제');
    await fireEvent.press(screen.getByTestId('selection-favorite'));
    expect(mockedSetAppSetting).toHaveBeenLastCalledWith(FAVORITES_KEY, JSON.stringify([]));
    expect(screen.queryByTestId('album-favorite-mark-1')).toBeNull();
  });

  test('즐겨찾기와 아닌 앨범을 함께 고르면 빠진 앨범만 추가한다', async () => {
    stored[FAVORITES_KEY] = JSON.stringify([TRAVEL_DIR]);
    await renderThreeAlbums();
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    await fireEvent.press(screen.getByTestId('album-card-2'));
    expect(screen.getByTestId('selection-favorite')).toHaveTextContent('즐겨찾기', { exact: true });
    await fireEvent.press(screen.getByTestId('selection-favorite'));
    expect(mockedSetAppSetting).toHaveBeenLastCalledWith(
      FAVORITES_KEY,
      JSON.stringify([TRAVEL_DIR, '/storage/emulated/0/Pictures/family'])
    );
  });

  test('전체 선택은 즐겨찾기 앨범도 포함한다', async () => {
    stored[FAVORITES_KEY] = JSON.stringify([TRAVEL_DIR]);
    await renderThreeAlbums();
    await fireEvent(screen.getByTestId('album-card-2'), 'longPress');
    await fireEvent.press(screen.getByTestId('selection-select-all'));
    expect(screen.getByTestId('selection-count')).toHaveTextContent('3개 선택');
  });

  test('이름을 바꾸면 즐겨찾기도 새 폴더 경로로 옮긴다', async () => {
    mockIsFileManagementAvailable.mockReturnValue(true);
    mockCaptureRenameContext.mockReset().mockResolvedValue({
      oldDeviceAlbumId: '1',
      oldItems: [],
      newTitle: 'jeju',
      newDirectory: '/storage/emulated/0/Pictures/jeju',
    });
    mockMigrateRenamedAlbum.mockReset().mockResolvedValue({ found: true, settingsMigrated: true });
    mockRunAlbumsMutation.mockReset().mockResolvedValue({
      summary: { removedIds: ['a'], remainingIds: [] },
      error: null,
      emptiedAlbumIds: ['1'],
    });
    stored[FAVORITES_KEY] = JSON.stringify([TRAVEL_DIR]);
    await renderThreeAlbums();
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    await fireEvent.press(screen.getByTestId('selection-rename'));
    await fireEvent.changeText(screen.getByTestId('rename-input'), 'jeju');
    await fireEvent.press(screen.getByTestId('rename-confirm'));
    await waitFor(() =>
      expect(mockedSetAppSetting).toHaveBeenCalledWith(
        FAVORITES_KEY,
        JSON.stringify(['/storage/emulated/0/Pictures/jeju'])
      )
    );
  });

  function mockRename(outcome: { removedIds: string[]; remainingIds: string[] }, found: boolean) {
    mockIsFileManagementAvailable.mockReturnValue(true);
    mockCaptureRenameContext.mockReset().mockResolvedValue({
      oldDeviceAlbumId: '1',
      oldItems: [],
      newTitle: 'jeju',
      newDirectory: '/storage/emulated/0/Pictures/jeju',
    });
    mockMigrateRenamedAlbum.mockReset().mockResolvedValue({ found, settingsMigrated: found });
    mockRunAlbumsMutation.mockReset().mockResolvedValue({ summary: outcome, error: null, emptiedAlbumIds: [] });
  }

  async function renameTravelToJeju() {
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    await fireEvent.press(screen.getByTestId('selection-rename'));
    await fireEvent.changeText(screen.getByTestId('rename-input'), 'jeju');
    await fireEvent.press(screen.getByTestId('rename-confirm'));
  }

  test('새 폴더가 예상 경로에서 확인되지 않으면 즐겨찾기를 옮기지 않는다', async () => {
    mockRename({ removedIds: ['a'], remainingIds: [] }, false);
    stored[FAVORITES_KEY] = JSON.stringify([TRAVEL_DIR]);
    await renderThreeAlbums();
    await renameTravelToJeju();
    await waitFor(() => expect(mockMigrateRenamedAlbum).toHaveBeenCalled());
    expect(mockedSetAppSetting).not.toHaveBeenCalledWith(FAVORITES_KEY, expect.anything());
  });

  test('이름 변경이 일부만 되면(옛 폴더에 항목이 남음) 즐겨찾기를 옛 폴더에 둔다', async () => {
    mockRename({ removedIds: ['a'], remainingIds: ['b'] }, true);
    stored[FAVORITES_KEY] = JSON.stringify([TRAVEL_DIR]);
    await renderThreeAlbums();
    await renameTravelToJeju();
    await waitFor(() => expect(mockRunAlbumsMutation).toHaveBeenCalled());
    expect(mockMigrateRenamedAlbum).not.toHaveBeenCalled();
    expect(mockedSetAppSetting).not.toHaveBeenCalledWith(FAVORITES_KEY, expect.anything());
  });

  test('검색은 두 묶음 모두에 적용되고, 즐겨찾기가 걸러지면 머리글 없이 결과만 보인다', async () => {
    stored[FAVORITES_KEY] = JSON.stringify([TRAVEL_DIR]);
    await renderThreeAlbums();
    await fireEvent.press(screen.getByTestId('album-search-toggle'));
    await fireEvent.changeText(screen.getByTestId('album-search-input'), '여행');
    expect(cardOrder()).toEqual(['album-card-1']);
    expect(screen.getByText('즐겨찾기')).toBeTruthy();

    await fireEvent.changeText(screen.getByTestId('album-search-input'), '바다');
    expect(cardOrder()).toEqual(['album-card-3']);
    expect(screen.queryByText('즐겨찾기')).toBeNull();
    expect(screen.queryByText('앨범')).toBeNull();

    await fireEvent.changeText(screen.getByTestId('album-search-input'), '없음');
    expect(screen.getByText('검색 결과가 없어요')).toBeTruthy();
  });

  test('경로를 모르는 앨범만 고르면 즐겨찾기 버튼이 비활성이다', async () => {
    mockPermission({ state: 'granted' });
    const mediaLibrary = jest.requireMock('expo-media-library');
    mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행') }]);
    mockAlbumCoverPhoto('content://media/external/images/media/1');
    await render(<AlbumListScreen />);
    await screen.findByText('여행');
    await fireEvent(screen.getByTestId('album-card-1'), 'longPress');
    expect(screen.getByTestId('selection-favorite').props.accessibilityState.disabled).toBe(true);
  });

  test('즐겨찾기 묶음이 있어도 banner-ad는 루트 View의 마지막 자식이다', async () => {
    stored[FAVORITES_KEY] = JSON.stringify([TRAVEL_DIR]);
    await renderThreeAlbums();
    expect(isBannerLastChildOfRoot(screen.toJSON() as any)).toBe(true);
  });
});

describe('휴지통 헤더 버튼', () => {
  afterEach(() => {
    mockTrashAvailable = false;
    mockTrashButtonVisible = true;
  });

  test('휴지통 사용을 껐고 비어 있으면(표시 여부가 false) 버튼을 숨긴다', async () => {
    mockTrashAvailable = true;
    mockTrashButtonVisible = false;
    mockPermission({ state: 'granted' });
    await render(<AlbumListScreen />);
    await waitFor(() => expect(mockSetOptions).toHaveBeenCalledTimes(2));
    await renderHeaderRight();
    expect(screen.queryByTestId('album-menu-trash')).toBeNull();
    expect(screen.getByTestId('album-menu-settings')).toBeTruthy();
  });

  test('휴지통을 쓸 수 있으면 헤더에 휴지통 버튼이 있고 누르면 휴지통 화면으로 간다', async () => {
    mockTrashAvailable = true;
    mockPermission({ state: 'granted' });
    await render(<AlbumListScreen />);
    await waitFor(() => expect(mockSetOptions).toHaveBeenCalled());
    mockNavigate.mockClear();
    await renderHeaderRight();
    await fireEvent.press(screen.getByTestId('album-menu-trash'));
    expect(mockNavigate).toHaveBeenCalledWith('Trash');
    expect(screen.getByTestId('album-menu-settings')).toBeTruthy();
  });

  test('휴지통을 쓸 수 없으면(Android 10 이하·iOS·모듈 없는 빌드) 버튼이 없다', async () => {
    mockTrashAvailable = false;
    mockPermission({ state: 'granted' });
    await render(<AlbumListScreen />);
    await waitFor(() => expect(mockSetOptions).toHaveBeenCalled());
    await renderHeaderRight();
    expect(screen.queryByTestId('album-menu-trash')).toBeNull();
    expect(screen.getByTestId('album-menu-settings')).toBeTruthy();
  });
});

describe('Android 커버 소스(content:// asset id 우선)', () => {
  const { Platform } = jest.requireActual('react-native') as typeof import('react-native');
  const originalOS = Platform.OS;
  beforeEach(() => {
    Platform.OS = 'android';
  });
  afterEach(() => {
    Platform.OS = originalOS;
  });

  test('사진 커버는 content:// asset id를 먼저 그리고, 실패하면 file:// 경로로 되돌아간다', async () => {
    mockPermission({ state: 'granted' });
    const mediaLibrary = jest.requireMock('expo-media-library');
    mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
    mockCoverQueries({
      uri: 'file:///storage/emulated/0/DCIM/a.jpg',
      id: 'content://media/external/images/media/42',
      modifiedAt: null,
      capturedAt: null,
    });
    await render(<AlbumListScreen />);
    const thumbnail = await screen.findByTestId('album-thumbnail-1');
    expect(thumbnail.props.source).toEqual({ uri: 'content://media/external/images/media/42' });
    expect(thumbnail.props.fadeDuration).toBe(0);

    await act(async () => {
      screen.getByTestId('album-thumbnail-1').props.onError();
    });
    expect(screen.getByTestId('album-thumbnail-1').props.source).toEqual({
      uri: 'file:///storage/emulated/0/DCIM/a.jpg',
    });
  });

  test('영상 커버는 content:// → file:// 순으로 시도하고 둘 다 실패하면 아이콘으로 대체된다', async () => {
    mockPermission({ state: 'granted' });
    const mediaLibrary = jest.requireMock('expo-media-library');
    mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '9', getTitle: () => Promise.resolve('영상 폴더') }]);
    mockCoverQueries(null);
    mockCoverQueries({
      uri: 'file:///storage/emulated/0/Movies/clip.mp4',
      id: 'content://media/external/video/media/7',
      modifiedAt: null,
      capturedAt: null,
    });
    await render(<AlbumListScreen />);
    await screen.findByText('영상 폴더');
    expect(screen.getByTestId('album-video-frame-9').props.source).toEqual({
      uri: 'content://media/external/video/media/7',
    });

    await act(async () => {
      screen.getByTestId('album-video-frame-9').props.onError();
    });
    expect(screen.getByTestId('album-video-frame-9').props.source).toEqual({
      uri: 'file:///storage/emulated/0/Movies/clip.mp4',
    });

    await act(async () => {
      screen.getByTestId('album-video-frame-9').props.onError();
    });
    expect(screen.queryByTestId('album-video-frame-9')).toBeNull();
    expect(screen.getByText('🎞')).toBeTruthy();
  });

  test('asset id가 저장된 캐시를 다시 쓴다(실제 조회 결과에 coverAssetId가 담긴다)', async () => {
    mockPermission({ state: 'granted' });
    const mediaLibrary = jest.requireMock('expo-media-library');
    mediaLibrary.Album.getAll.mockResolvedValueOnce([{ id: '1', getTitle: () => Promise.resolve('여행 사진') }]);
    mockCoverQueries({
      uri: 'file:///storage/emulated/0/DCIM/a.jpg',
      id: 'content://media/external/images/media/42',
      modifiedAt: null,
      capturedAt: null,
    });
    await render(<AlbumListScreen />);
    await screen.findByTestId('album-thumbnail-1');
    await waitFor(() =>
      expect(mockedSetAppSetting).toHaveBeenCalledWith(
        'album_thumbnail_cache',
        expect.stringContaining('"coverAssetId":"content://media/external/images/media/42"')
      )
    );
  });
});
