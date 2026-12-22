// OS 클립보드로 창 사이를 건넌다. 일반 텍스트나 입력 칸의 복사·붙여넣기는 가로채지 않는다.
import { validateDeck } from './deck.wire.ts';
import { copySegments, type EditJson } from './edit.client.ts';
import type { EditorView } from './editor.client.ts';
import { isJsonObject } from './props.values.ts';

const prefix = 'presentation-hub/segments@1\n';

export function copyText({ deck, segment }: EditorView) {
	if (!segment) return null;
	const result = copySegments(deck, [segment.id]);
	return result.ok ? prefix + JSON.stringify(result.clip) : null;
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
