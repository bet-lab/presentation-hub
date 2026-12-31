/** 저장·열기·복제에서 같은 덱 판독기와 판 1의 출력 순서를 쓴다. */
import { deckIdIssue, duplicateDeck, openDeckText, readDeckShape, validateDeck } from './deck.wire.ts';
import { textDifference } from './deck-difference.wire.ts';
import { formatDeck } from './format.wire.ts';
import type { SceneMetaListJson } from './ports.ts';
import { SaveStep } from './save-state.values.ts';

/** 커밋에 제목·노트나 요청 헤더 원문을 옮기지 않는다. */
function summary(header: string | null) {
	if (header === null) return '';
	if (header.length > 2048) return null;
	const counts = new Map<string, number>();
	for (const op of header.split(',')) {
		const step = SaveStep.parse(op);
		if (!step) return null;
		counts.set(step.name, (counts.get(step.name) ?? 0) + 1);
	}
	return ' (' + [...counts].map(([op, n]) => n === 1 ? op : op + ' ×' + n).join(', ') + ')';
}

type Input = { id: string; text: string; create: boolean; from?: string; title?: string; renamed?: string; previous?: string };

/**
 * 저장 경계에서 중복 키와 요청 형식을 검사한 원문이다. 복제할 때는 커밋에서 읽은 원본과, 정해 보냈으면 새 제목을 받는다.
 * 이름을 바꿀 때는 이전 이름(renamed)으로 읽은 덱에서 id만 바꾼다.
 */
function encodeDeckSave({ id, text, create, from, title, renamed, previous }: Input, scenes: SceneMetaListJson) {
	// 태그가 맞아도 이 허브로 읽지 못한 새 항목이 있는 파일을 옛 탭의 내용으로 덮지 않는다.
	if (previous !== undefined) {
		const old = readDeckShape(previous, { id });
		if (!old.ok && (old.unsupported || old.errors.some(({ rule }) => rule === 'deck-version-newer'))) {
			return { ok: false as const, issues: old.errors };
		}
	}
	const read = create && from === undefined
		? validateDeck(JSON.parse(text).deck, { id, scenes })
		: openDeckText({ id: from ?? renamed ?? id, text }, scenes);
	const copied = read.ok && from !== undefined ? duplicateDeck(read.deck, id, scenes) : read;
	const changed = { ...(title !== undefined && { title }), ...(renamed !== undefined && { id }) };
	const result = copied.ok && Object.keys(changed).length ? validateDeck({ ...copied.deck, ...changed }, { id, scenes }) : copied;
	if (!result.ok) return { ok: false as const, issues: result.errors };
	return { ok: true as const, bytes: new TextEncoder().encode(formatDeck(result.deck)) };
}

/** 쓰기 차례를 얻어 원문 해시가 맞은 뒤 해당 작업 공간의 장면 선언으로 검사한다. */
export function deckSaveApi(live: () => Promise<SceneMetaListJson>, workspace: (name: string) => Promise<SceneMetaListJson>) {
	return {
		idIssue: deckIdIssue,
		summary,
		difference: textDifference,
		encode: async (input: Input, name?: string) => encodeDeckSave(input, await (name === undefined ? live() : workspace(name)))
	};
}
