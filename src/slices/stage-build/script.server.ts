import { segmentsOf } from './deck-check-stops.server.ts';
import type { ScriptJson } from './export-selection.wire.ts';

/** 발표자 보기의 첫 화면은 장면 1이다. 빈 멈춤점에서 다시 보이는 슬라이드 노트는 옮기지 않는다. */
function noteText(row: ReturnType<typeof segmentsOf>[number]) {
	const notes = typeof row.raw.notes === 'string' ? row.raw.notes : '';
	const parts = notes.trim() ? [notes] : [];
	for (const [at, beat] of row.beats.entries()) {
		if (!beat || typeof beat !== 'object' || !('notes' in beat) || typeof beat.notes !== 'string') continue;
		const text = beat.notes.trim();
		if (text && text !== notes.trim()) parts.push(`장면 ${at + 2}\n${beat.notes}`);
	}
	return parts.join('\n\n').replace(/\r\n?/g, '\n').trimEnd();
}

/** 미리보기에는 원문 대신 본문 한 줄(약 30em)에 들어갈 분량만 보낸다. */
export function scriptLengths(deck: unknown) {
	return segmentsOf(deck).map(row => {
		const text = noteText(row);
		if (!text) return 0;
		let lines = 0;
		for (const paragraph of text.split('\n')) {
			let width = 0;
			for (const char of paragraph) width += char === ' ' ? 0.25 : char <= '~' ? 0.48 : 0.88;
			lines += Math.max(1, Math.ceil(width / 29));
		}
		return lines;
	});
}

export const noScript = '노트가 있는 슬라이드가 없습니다. 노트 범위나 슬라이드 범위를 바꿔 주세요.';

/** 구성과 제외를 반영한 순서에서 표시 번호를 먼저 붙인다. 촬영과 대본이 이 목록 하나를 따른다. */
export function scriptSlides(deck: Record<string, unknown>, scope: ScriptJson['notes'], selected?: ReadonlySet<string>) {
	const first = typeof deck.firstPage === 'number' ? deck.firstPage : 1;
	return segmentsOf(deck).flatMap((row, index) => {
		if (selected && !selected.has(row.id)) return [];
		const text = noteText(row);
		return text || scope === 'all' ? [{ id: row.id, number: first + index, text }] : [];
	});
}
