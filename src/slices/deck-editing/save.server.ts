/** 저장·열기·복제에서 같은 덱 판독기와 판 1의 출력 순서를 쓴다. */
import { deckIdIssue, duplicateDeck, openDeckText, validateDeck } from './deck.wire.ts';
import { formatDeck } from './format.wire.ts';
import type { SceneMetaListJson } from './ports.ts';

const operations = new Set([
	'insert', 'move', 'duplicate', 'remove', 'split', 'unlinkPart', 'setProps', 'swapScene',
	'setBeats', 'setRange', 'setEnter', 'setNotes', 'setFrame', 'setDeck', 'undo', 'redo'
]);

/** 커밋에 제목·노트나 요청 헤더 원문을 옮기지 않는다. */
function summary(header: string | null) {
	if (header === null) return '';
	if (header.length > 2048) return null;
	const counts = new Map<string, number>();
	for (const op of header.split(',')) {
		if (!operations.has(op)) return null;
		counts.set(op, (counts.get(op) ?? 0) + 1);
	}
	return ' (' + [...counts].map(([op, n]) => n === 1 ? op : op + ' ×' + n).join(', ') + ')';
}

type Input = { id: string; text: string; create: boolean; from?: string };

/** 저장 경계에서 중복 키와 요청 형식을 검사한 원문이다. 복제할 때는 커밋에서 읽은 원본을 받는다. */
function encodeDeckSave({ id, text, create, from }: Input, scenes: SceneMetaListJson) {
	const read = create && from === undefined
		? validateDeck(JSON.parse(text).deck, { id, scenes })
		: openDeckText({ id: from ?? id, text }, scenes);
	const result = read.ok && from !== undefined ? duplicateDeck(read.deck, id, scenes) : read;
	if (!result.ok) return { ok: false as const, issues: result.errors };
	return { ok: true as const, bytes: new TextEncoder().encode(formatDeck(result.deck)) };
}

/** 쓰기 차례를 얻어 원문 해시가 맞은 뒤 해당 작업 공간의 장면 선언으로 검사한다. */
export function deckSaveApi(live: () => Promise<SceneMetaListJson>, workspace: (name: string) => Promise<SceneMetaListJson>) {
	return {
		idIssue: deckIdIssue,
		summary,
		encode: async (input: Input, name?: string) => encodeDeckSave(input, await (name === undefined ? live() : workspace(name)))
	};
}
