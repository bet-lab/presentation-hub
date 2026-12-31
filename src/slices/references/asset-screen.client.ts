/** 애셋 목록과 추출 폼은 같은 항목 경계, 매체 참조와 번호를 쓴다. */
import { readDeckMedia, type readAssetSelection } from './asset.wire.ts';
import { readItems, type LibraryItemJson } from './item.wire.ts';
import { uploadedSources, usersOf } from './removal.wire.ts';
import { envelope, readLinks, readMembers, readMemo, readTag, errorMessage } from './screen.wire.ts';

export type Asset = Extract<LibraryItemJson, { kind: 'asset' }>;
export type Selection = NonNullable<ReturnType<typeof readAssetSelection>>;
export type Original = Extract<LibraryItemJson, { kind: 'site' | 'deck' | 'effect' }>;
export const names = { crop: '캡처 영역', clip: '녹화 구간', page: 'PDF 한 쪽', palette: '색', font: '글꼴' };
export const kinds = { image: '그림', video: '영상', svg: 'SVG', palette: '색', font: '글꼴', scale: '크기' };

export function original(item: LibraryItemJson): item is Original {
	return item.kind === 'site' || item.kind === 'effect' || item.kind === 'deck';
}

/** 측정한 서체가 없는 위치를 제외해도 원래 배열의 번호를 지킨다. */
export function choices(item: Original) {
	const web = item.kind === 'deck' ? undefined : item.detail;
	const deck = item.kind === 'deck' ? item.detail : undefined;
	const captures = web?.captures ?? [];
	const pages = deck?.pages ?? [];
	const colors = web?.colors ?? deck?.measurements?.palette?.map((entry) => entry.color.value) ?? [];
	const fonts = web?.fonts?.map((value, index) => ({ index, value })) ??
		deck?.measurements?.type?.flatMap(({ font }, index) => font ? [{ index, value: font.value }] : []) ?? [];
	const available: Selection['kind'][] = [];
	if (captures.length) available.push('crop');
	if (web?.recording) available.push('clip');
	if (pages.length) available.push('page');
	if (colors.length) available.push('palette');
	if (fonts.length) available.push('font');
	return { available, captures, recording: web?.recording, pages, colors, fonts };
}

/** 항목의 출처와 덱이 쓰는 매체는 응답 하나 안에서 확인한다. 하나라도 읽지 못하면 null이다. 테마 진단은 별도로 읽는다. */
export function assetCatalog(raw: unknown) {
	const files = envelope(raw);
	const deckMedia = readDeckMedia(raw);
	if (!files || !deckMedia) return null;
	const result = readItems(files.items.map((item) => ({ file: 'library/items/' + item.id + '.json', raw: item })), null);
	if (!result.ok) return null;
	const items = result.value;
	const assets = items.filter((item): item is Asset => item.kind === 'asset');
	const sources = items.filter(original).filter((item) => choices(item).available.length);
	const sets = files.sets.flatMap((set) => {
		const found = readMembers(set);
		return found ? [{ id: set.id, ...found }] : [];
	});
	const statements = files.statements.flatMap((statement) => readMemo(statement) ?? []);
	const tags: ReadonlyMap<string, string> = new Map(files.fileTags.map(({ path, tag }) => [path, tag]));
	return { items, assets, sources, uploaded: uploadedSources(items), sets, statements, tags, writable: files.writable, held: files.held, links: readLinks(raw), deckMedia };
}
export type AssetCatalog = NonNullable<ReturnType<typeof assetCatalog>>;

/** 이 애셋의 매체를 하나라도 쓰는 덱이다. 대표가 아닌 매체도 본다. */
export const decksWith = ({ deckMedia }: Pick<AssetCatalog, 'deckMedia'>, { media }: Asset) =>
	deckMedia.filter(({ hashes }) => media.some((ref) => hashes.includes(ref.slice('media:'.length)))).map(({ deck }) => deck);

/** 덱마다 애셋의 매체 가운데 쓰는 것이다. 대표가 아닌 매체도 든다. 제목을 아직 모르면 id로 적는다. */
export const usedMedia = ({ deckMedia }: Pick<AssetCatalog, 'deckMedia'>, titles: ReadonlyMap<string, string>) =>
	deckMedia.map(({ deck, hashes }) => ({ title: titles.get(deck) ?? deck, hashes }));

/** 화면이 아는 쓰는 곳이다. 없으면 null이다. 끝나지 않은 요청은 서버만 알아 삭제할 때 답한다. */
export function assetUsers(catalog: AssetCatalog, asset: Asset, titles: ReadonlyMap<string, string>): string | null {
	const { items, sets, statements, links } = catalog;
	return usersOf({ items, sets, statements, themes: [], ...links?.origins, decks: usedMedia(catalog, titles) }, { item: asset.id });
}

/** 선택한 목록과 요청한 원본을 섞지 않는다. 입력 화면은 이 응답의 원문만 표시한다. */
export async function loadOriginal(api: string, id: string, signal: AbortSignal) {
	const response = await fetch(api + '/items/' + encodeURIComponent(id), { signal, cache: 'no-store' });
	const tag = readTag(response.headers.get('etag'));
	if (!response.ok || !tag) return null;
	const read = readItems([{ file: 'library/items/' + id + '.json', raw: await response.json() }], null);
	const item = read.ok && read.value[0];
	return item && original(item) && choices(item).available.length ? { item, tag } : null;
}

export type Snapshot = NonNullable<Awaited<ReturnType<typeof loadOriginal>>>;

/** 응답이 끊겨도 같은 이름만 다시 보낸다. 기존 항목을 성공으로 간주하거나 덮어쓰지 않는다. */
export async function saveAsset(api: string, id: string, source: Snapshot, title: string, selection: Selection, signal: AbortSignal) {
	const response = await fetch(api.slice(0, -'/library'.length) + '/assets/' + encodeURIComponent(id), {
		method: 'POST', signal, headers: { 'content-type': 'application/json', 'if-none-match': '*' },
		body: JSON.stringify({ source: source.item.id, etag: source.tag, title, selection })
	});
	const raw: unknown = await response.json();
	if (response.status === 412) return '원본이 바뀌었거나 같은 이름이 이미 있습니다. 목록과 원본을 다시 확인하세요.';
	if (response.status !== 201) return errorMessage(raw, '애셋을 저장하지 못했습니다.');
	const checked = readItems([{ file: 'library/items/' + id + '.json', raw }], null, [source.item.id]);
	const asset = checked.ok && checked.value[0];
	if (!asset || asset.kind !== 'asset' || asset.from !== source.item.id || !readTag(response.headers.get('etag'))) {
		return '저장 결과를 확인할 수 없습니다. 목록에서 확인하세요.';
	}
	return null;
}

/** 예제를 내 자료로 가져온다. 저장했으면 null, 아니면 화면에 보일 까닭이다. */
export async function adoptExample(api: string, id: string, signal: AbortSignal) {
	const response = await fetch(api.slice(0, -'/library'.length) + '/assets/' + encodeURIComponent(id) + '/example', {
		method: 'POST', signal, headers: { 'content-type': 'application/json', 'if-none-match': '*' }, body: '{}'
	});
	if (response.status === 201) return null;
	if (response.status === 412) return '같은 이름의 애셋이 이미 있습니다. 애셋 목록에서 확인하세요.';
	return errorMessage(await response.json(), '예제를 가져오지 못했습니다.');
}

/** 역방향으로 끌어도 좌상단과 너비·높이를 원본 화소로 돌려준다. */
export function cropRect(a: { x: number; y: number }, b: { x: number; y: number }) {
	return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}
