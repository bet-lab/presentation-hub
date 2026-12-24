import { openDeckText } from './deck.wire.ts';
import { copySegments } from './edit.client.ts';
import type { EditorPart, EditorView } from './editor.client.ts';
import { formatDeck, type SegmentJson } from './format.wire.ts';
import { deckUrl } from './save-api.wire.ts';
import { readPositions } from './segment-list.wire.ts';

export type Row = {
	id: string;
	title: string;
	scene: string;
	missing: boolean;
	index: number;
	first: number;
	segment: SegmentJson;
};

/** 목록과 확인 창이 구간을 부르는 말. 제목도 첫 상자의 글도 없으면 null이다 */
export function segmentLabel({ props }: SegmentJson) {
	const box: unknown = Array.isArray(props.boxes) ? props.boxes[0] : undefined;
	const label = box && typeof box === 'object' && 'text' in box ? box.text : null;
	return [props.title, label].find((value): value is string => typeof value === 'string' && !!value.trim()) ?? null;
}

/** 덱의 원래 순서로 그림 주소를 부여한 뒤 검색한다. 시간과 전환의 짝은 무대에서 받는다. */
export function segmentRows({ deck, generation }: EditorView) {
	const names = new Map(generation.sceneMetas.scenes.map((meta) => [meta.id, meta.name]));
	let count = 0;
	const rows = deck.segments.map((segment, index): Row => {
		const { id } = segment;
		const first = count;
		count += 1 + segment.beats.length;
		const title = segmentLabel(segment) ?? id;
		return { id, title, index, first, segment, missing: !names.has(segment.scene), scene: names.get(segment.scene) ?? segment.scene };
	});
	return { rows, count };
}

export function matchesSearch(query: string, ...values: string[]) {
	const find = query.trim().normalize().toLocaleLowerCase();
	return values.some((value) => value.normalize().toLocaleLowerCase().includes(find));
}

const names = new Map([
	['cut', '자르기'], ['continue', '이어 가기'], ['morph', '모핑'], ['crossfade', '교차'],
	['fade', '페이드'], ['push', '밀기'], ['zoom', '확대']
]);

export function entrance({ preview, generation }: EditorView, { id, enter }: SegmentJson) {
	const kind = enter?.kind ?? 'cut';
	const result = preview?.result;
	const current = result?.generation === generation.id ? result : null;
	const report = current?.transition?.segment === id && current.transition.requested === kind ? current.transition : null;
	const issues = current?.warnings.filter((warning) => warning.segment === id).map((warning) => warning.message) ?? [];
	const warning = report?.reason || issues.join('\n');
	const crossfade = report ? report.actual === 'crossfade' : !!warning && (kind === 'morph' || kind === 'continue');
	const name = names.get(kind) ?? kind;
	return { visible: kind !== 'cut' || !!warning, title: crossfade ? name + ' · 교차로 재생' : name, warning };
}

export function insertScene({ view, actions }: EditorPart, scene: string, index: number) {
	if (!view.writable || !Object.hasOwn(view.previews, scene) || !view.generation.sceneMetas.scenes.some((meta) => meta.id === scene)) return false;
	const props = view.previews[scene];
	if (!props || index < 0 || index > view.deck.segments.length) return false;
	const id = actions.freshId();
	const seed = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
	return actions.commit({ kind: 'insert', scene, id, index, seed, props }, { segment: id, beat: 0 }, true);
}

export function afterSelection(view: EditorView) {
	const index = view.deck.segments.findIndex(({ id }) => id === view.segment?.id);
	return index < 0 ? view.deck.segments.length : index + 1;
}

export function duplicateSelection({ view, actions }: EditorPart) {
	if (!view.writable || !view.segment) return false;
	const copied = copySegments(view.deck, [view.segment.id]);
	if (!copied.ok) return false;
	const id = actions.freshId();
	return actions.commit(
		{ kind: 'duplicate', clip: copied.clip, index: afterSelection(view), ids: [id], parts: [] },
		{ segment: id, beat: 0 }, true
	);
}

export type Lift = {
	kind: 'move' | 'insert';
	id: string;
	revision: number;
};

export function drop({ view, actions }: EditorPart, lift: Lift, index: number) {
	if (!view.writable || lift.revision !== view.revision || !Number.isSafeInteger(index) || index < 0) return false;
	const { id } = lift;
	if (lift.kind === 'insert') return insertScene({ view, actions }, id, index);
	const from = view.deck.segments.findIndex((item) => item.id === id);
	if (from < 0 || from === index || index >= view.deck.segments.length) return false;
	return actions.commit({ kind: 'move', id, index }, { segment: id, beat: 0 }, true);
}

/** 구간 이동의 목적지는 뺀 뒤의 차례다. 새 장면은 가리킨 구간의 위·아래 중 가까운 틈에 넣는다. */
export function destination(lift: Lift, node: HTMLElement, point: { x: number; y: number }): number | null {
	const { left, right, top, bottom } = node.getBoundingClientRect();
	if (point.x < left || point.x >= right || point.y < top || point.y >= bottom) return null;
	for (const element of node.querySelectorAll<HTMLElement>('[data-segment-index]')) {
		const rect = element.getBoundingClientRect();
		if (point.y < rect.top || point.y >= rect.bottom) continue;
		const index = Number(element.dataset.segmentIndex);
		return lift.kind === 'insert' && point.y >= (rect.top + rect.bottom) / 2 ? index + 1 : index;
	}
	return lift.kind === 'insert' && node.hasAttribute('data-empty') ? 0 : null;
}

/** stale은 밖에서 덱이나 장면이 바뀌어 읽지 못한 것이다 */
export type Pictures = { state: 'loading' | 'saving' } | { state: 'failed'; stale?: true } | { state: 'ready'; url(index: number): string };

/** 그림과 정지 자리의 답이 밖에서 덱이나 장면이 바뀌었다는(409) 것이나 덱이 지워졌다는(404) 것인지 */
export const isStale = ({ status }: Response): boolean => status === 409 || status === 404;

/** 저장 중에는 서버의 같은 번호가 다른 구간일 수 있다. 세대와 덱 판을 대조하고 촬영 입력까지 고정한다. */
export async function readPictures(
	view: EditorView, count: number, signal: AbortSignal, request: typeof fetch = fetch
): Promise<Pictures> {
	const { savedTag, deck, generation, workspace } = view;
	if (!savedTag) return { state: 'saving' };
	const api = deckUrl({ id: deck.id, ...(workspace === undefined ? {} : { workspace }) });
	const failed = { state: 'failed' } as const;
	const stale = { state: 'failed', stale: true } as const;
	if (!api) return failed;
	const path = api.slice('/api'.length);
	const query = '?generation=' + encodeURIComponent(generation.id);
	const options = { signal, cache: 'no-store' } as const;
	try {
		const response = await request(path + '/stops' + query, options);
		if (isStale(response)) return stale;
		const input = response.ok ? readPositions(await response.json(), generation.id, count) : null;
		if (signal.aborted) return failed;
		// 정지 자리를 읽지 못하거나 그 수가 다른 것도 밖에서 덱이 바뀐 까닭일 수 있어 판부터 본다
		const file = await request(api, options);
		if (isStale(file) || (file.ok && file.headers.get('etag') !== savedTag)) return stale;
		if (!file.ok || !input) return failed;
		const opened = openDeckText({ id: deck.id, text: await file.text() }, generation.sceneMetas);
		if (signal.aborted || !opened.ok || formatDeck(opened.deck) !== formatDeck(deck)) return failed;
		return { state: 'ready', url: (index) => path + '/thumbnails/' + index + query + '&comparison=' + input };
	} catch {
		return failed;
	}
}
