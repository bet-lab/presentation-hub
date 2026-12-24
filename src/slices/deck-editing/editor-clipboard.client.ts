// OS 클립보드로 창 사이를 건넌다. 일반 텍스트나 입력 칸의 복사·붙여넣기는 가로채지 않는다.
import { validateDeck } from './deck.wire.ts';
import { copySegments, type EditJson } from './edit.client.ts';
import type { EditorView } from './editor.client.ts';
import type { SegmentJson } from './format.wire.ts';
import { mediaRefs } from './media.client.ts';
import { isJsonObject } from './props.values.ts';

const prefix = 'presentation-hub/segments@1\n';

export function copyText({ deck, segment, workspace }: EditorView) {
	if (!segment) return null;
	const result = copySegments(deck, [segment.id]);
	// 작업 공간만으로는 허브를 가리지 못한다. 라이브는 어느 허브에서나 null이다.
	return result.ok ? prefix + JSON.stringify({ ...result.clip, origin: location.origin, workspace: workspace ?? null }) : null;
}

/** 붙이기 전에 이 작업 공간에 있는지 물어야 하는 매체 해시. 같은 허브의 같은 작업 공간의 것, 이 덱의 것, 이 탭에서 고른 것은 묻지 않는다. */
export function unknownMedia(text: string, segments: readonly SegmentJson[], view: EditorView, chosen: (ref: string) => boolean) {
	const value: unknown = JSON.parse(text.slice(prefix.length));
	if (isJsonObject(value) && value.origin === location.origin && value.workspace === (view.workspace ?? null)) return [];
	const known = mediaRefs(view.deck.segments);
	return [...mediaRefs(segments)].filter((ref) => !known.has(ref) && !chosen(ref)).map((ref) => ref.slice(6));
}

/** 넣을 수 없는 매체가 있으면 붙이지 않는 까닭을, 모두 있으면 null을 돌려준다. */
export async function mediaProblem(url: string, hashes: readonly string[], request: typeof fetch, signal: AbortSignal) {
	let count = 0;
	try {
		for (let at = 0; at < hashes.length; at += 64) {
			const query = hashes.slice(at, at + 64).map((hash) => 'ref=' + hash).join('&');
			const response = await request(url + '/media?' + query, { cache: 'no-store', redirect: 'error', signal });
			const value: unknown = response.ok ? await response.json() : null;
			if (!isJsonObject(value) || !Array.isArray(value.missing)) throw new Error('매체 확인 응답');
			count += value.missing.length;
		}
	} catch {
		return '그림이 이 작업 공간에 있는지 확인하지 못해 붙여넣지 않았습니다. 다시 붙여넣으세요.';
	}
	return count ? '이 작업 공간에 없는 그림이나 영상이 ' + count +
		'개 있어 붙여넣지 않았습니다. 원래 작업 공간을 라이브에 먼저 반영하거나 그 파일을 여기에 다시 넣으세요.' : null;
}

/** 읽기부터 판 1 검사를 거친다. 임의의 JSON을 명령으로 실행하지 않는다. */
export function pastedEdit(text: string, view: EditorView, freshId: () => string) {
	if (!text.startsWith(prefix)) return null;
	if (text.length > 1024 * 1024) return '복사한 구간이 너무 큽니다.';
	let value: unknown;
	try {
		value = JSON.parse(text.slice(prefix.length));
	} catch {
		return '복사한 구간을 읽지 못했습니다.';
	}
	if (!isJsonObject(value) || typeof value.deckId !== 'string') return '복사한 덱을 알 수 없습니다.';
	const { deck, segment, generation } = view;
	const read = validateDeck({ ...deck, id: value.deckId, segments: value.segments }, {
		id: value.deckId, scenes: generation.sceneMetas
	});
	if (!read.ok) return read.errors[0]?.message ?? '붙여넣을 수 없는 구간입니다.';
	const { segments, id: deckId } = read.deck;
	if (!segments.length) return '복사한 구간이 없습니다.';
	const groups = new Map<string, number>();
	for (const row of segments) {
		if (row.part !== undefined) groups.set(row.part, (groups.get(row.part) ?? 0) + 1);
	}
	const parts = [...groups.values()].filter((count) => count > 1 || deckId !== deck.id).map(freshId);
	return {
		kind: 'duplicate', clip: { deckId, segments },
		index: deck.segments.findIndex((row) => row.id === segment?.id) + 1,
		ids: segments.map(freshId), parts
	} satisfies EditJson;
}
