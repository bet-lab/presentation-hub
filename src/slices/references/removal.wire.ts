/** 참고, 애셋, 묶음을 지워도 되는지와 함께 지울 항목을 정한다. 화면은 받은 목록으로, 서버는 저장할 판으로 같은 판정을 한다. */
/** 항목 파일에서 판정에 쓰는 칸이다. */
type Item = {
	id: string; kind: string; title: string; from?: string; media: readonly string[]; collected: { at: string; how: string };
	url?: string; tags: readonly string[]; favorite?: boolean; notes?: string; rights: { note: string; license?: string }; detail?: object;
	marks?: { like?: boolean | null; reasons?: readonly string[]; note?: string };
};
export type RemovalTarget = { item: string } | { set: string };
/** 쓰는 곳을 찾을 목록이다. 덱과 요청은 서버만 안다. */
export type RemovalCatalog = {
	items: readonly Item[];
	sets: readonly { id: string; name: string; members: readonly { item: string }[] }[];
	statements: readonly { text: string; from?: string; scope?: string }[];
	themes: readonly { name: string; set?: string; sources: readonly { item: string }[] }[];
	/** 허브 토큰의 근거로 적은 참고다. */
	tokens?: readonly { item: string }[];
	decks?: readonly { title: string; hashes: readonly string[] }[];
	requests?: readonly { text: string; target: unknown }[];
};

/** 허브 토큰의 근거를 적는 파일이다. 화면이 없으므로 고칠 수 있게 경로로 부른다. */
export const TOKENS = 'library/hub-tokens.json';
/** 알림 한 줄에 종류마다 적는 이름의 수. 나머지는 개수만 적는다. */
const NAMES = 3;
const EXCERPT = 24;

/** 여러 줄로 적은 글은 첫 줄의 앞부분으로 부른다. */
export function excerpt(text: string) {
	const first = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
	const letters = [...first];
	return letters.length > EXCERPT ? letters.slice(0, EXCERPT).join('') + '…' : first;
}

/** 파일을 올릴 때 원본과 애셋에 적는 가져온 방법이다. 출처가 웹 주소가 아니면 이 뒤에 출처를 붙인다. */
export const UPLOADED = '파일 올리기';
/** 올릴 때 허브가 짓는 원본의 id다. 사람이 붙인 이름은 이 꼴이 아니다. */
const UPLOAD_ID = /^site-[0-9a-f]{24}$/;

/**
 * 파일을 올릴 때 애셋과 한꺼번에 만든 원본이다. 이미 있던 참고에서 뽑은 애셋은 시각이 다르다. 사람이 따로 모은 원본은 값이 모두 같아도 올린 것이
 * 아니므로 가져온 방법과 id까지 본다.
 */
export function uploadedSource(items: readonly Item[], asset: Item): Item | null {
	if (asset.kind !== 'asset') return null;
	const source = items.find(({ id }) => id === asset.from);
	const how = asset.collected.how;
	if (!source || source.kind !== 'site' || !UPLOAD_ID.test(source.id) || (how !== UPLOADED && !how.startsWith(UPLOADED + ' · '))) return null;
	return source.collected.at === asset.collected.at && source.collected.how === how &&
		source.media.join() === asset.media.join() ? source : null;
}

/** 올린 애셋과 같은 그림이라 목록에서 거를 원본이다. */
export const uploadedSources = (items: readonly Item[]): ReadonlySet<string> => new Set(items.flatMap((item) => uploadedSource(items, item)?.id ?? []));

/** 같은 매체를 가진 애셋이 남으면 덱의 출처와 이용 조건도 남는다. */
function decksUsing({ items, decks = [] }: RemovalCatalog, id: string) {
	const asset = items.find((item) => item.id === id && item.kind === 'asset');
	const others = new Set(items.flatMap((item) => item.kind === 'asset' && item.id !== id ? item.media : []));
	const own = asset?.media.filter((ref) => !others.has(ref)).map((ref) => ref.slice('media:'.length)) ?? [];
	return decks.filter(({ hashes }) => own.some((hash) => hashes.includes(hash)));
}

/** 쓰는 곳을 제목으로 적는다. 없으면 null이다. */
export function usersOf(catalog: RemovalCatalog, target: RemovalTarget): string | null {
	const { items, sets, statements, themes, tokens = [], requests = [] } = catalog;
	const from = (kind: string, id: string) => items.filter((item) => item.kind === kind && item.from === id).map(({ title }) => title);
	const asked = (key: string, id: string) => requests
		.filter(({ target: aim }) => aim && typeof aim === 'object' && Reflect.get(aim, key) === id).map(({ text }) => excerpt(text));
	const uses: [string, string[]][] = 'set' in target ? [
		['테마', themes.filter(({ set }) => set === target.set).map(({ name }) => name)],
		['취향 메모', statements.filter(({ scope }) => scope === target.set).map(({ text }) => excerpt(text))],
		['끝나지 않은 요청', asked('set', target.set)]
	] : [
		['테마', themes.filter(({ sources }) => sources.some(({ item }) => item === target.item)).map(({ name }) => name)],
		['허브 토큰', tokens.some(({ item }) => item === target.item) ? [TOKENS] : []],
		['묶음', sets.filter(({ members }) => members.some(({ item }) => item === target.item)).map(({ name }) => name)],
		['애셋', from('asset', target.item)],
		['취향 캔버스', from('taste', target.item)],
		['취향 메모', statements.filter((statement) => statement.from === target.item).map(({ text }) => excerpt(text))],
		['덱', decksUsing(catalog, target.item).map(({ title }) => title)],
		['끝나지 않은 요청', asked('item', target.item)]
	];
	return uses.filter(([, names]) => names.length).map(([kind, all]) => {
		const names = [...new Set(all)];
		const rest = names.length > NAMES ? ` 외 ${names.length - NAMES}개` : '';
		return `${kind} ${names.slice(0, NAMES).map((name) => `「${name}」`).join(', ')}${rest}`;
	}).join(' · ') || null;
}

/** 올릴 때 허브가 적은 것 말고 사람이 더하거나 고친 것이 있는지. 이름과 이용 조건은 올릴 때 애셋과 같게 적는다. */
function annotated(source: Item, asset: Item): boolean {
	const { favorite, notes, marks, tags, title, url, rights, detail = {} } = source;
	return !!favorite || !!notes || (marks?.like ?? null) !== null || !!marks?.reasons?.length || !!marks?.note || tags.length > 0 ||
		title !== asset.title || url !== asset.url || rights.note !== asset.rights.note || rights.license !== asset.rights.license ||
		Object.keys(detail).some((key) => key !== 'captures');
}

/** 올릴 때 함께 생긴 원본은 다른 곳에서 쓰지 않고 사람이 더 적은 것도 없으면 애셋과 한 커밋에서 지운다. */
export function removedItems(catalog: RemovalCatalog, id: string): string[] {
	const asset = catalog.items.find((item) => item.id === id);
	const source = asset && uploadedSource(catalog.items, asset);
	if (!asset || !source || annotated(source, asset)) return [id];
	const rest = { ...catalog, items: catalog.items.filter((item) => item.id !== id) };
	return usersOf(rest, { item: source.id }) ? [id] : [id, source.id];
}
