import type { OpenDeckJson } from './deck.wire.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';

export const presentationOf = (opened: OpenDeckJson) => opened.ok ? outputDeck(opened.deck) : null;

export const ALL_SKIPPED = '모든 슬라이드가 제외되어 발표하거나 내보낼 수 없습니다.';

/** 파일과 편집 이력은 그대로 두고, 발표·촬영·굽기와 요청 대조에 쓰는 순서만 만든다. */
export function outputDeck(deck: DeckJson): DeckJson {
	const skipped = new Set(deck.segments.filter((row) => row.skip).map((row) => row.id));
	if (!skipped.size) return deck;
	const segments: SegmentJson[] = [];
	const broken = new Set<string>();
	const parts = new Map<string, string>();
	const names = new Set(deck.segments.map((row) => row.part));
	for (const [index, row] of deck.segments.entries()) {
		if (row.skip) {
			// part는 다른 장을 사이에 두고도 이어진다. 빠진 조각 뒤에는 기준 시각을 다시 센다.
			if (row.part) {
				broken.add(row.part);
				let name = row.part + '-' + index;
				while (names.has(name)) name += '-';
				parts.set(row.part, name);
				names.add(name);
			}
			continue;
		}
		const next = { ...row };
		if (row.part) next.part = parts.get(row.part) ?? row.part;
		const restart = row.part && broken.delete(row.part);
		if ((restart || deck.segments[index - 1]?.skip) && row.enter?.kind === 'continue') delete next.enter;
		if (index > 0 && !segments.length && row.enter?.kind === 'morph') delete next.enter;
		if (row.links) next.links = row.links.map((link) => {
			const { to, ...off } = link;
			return to && 'segment' in to && skipped.has(to.segment) ? off : link;
		});
		segments.push(next);
	}
	const result = { ...deck, segments };
	if (deck.runs) {
		result.runs = deck.runs.flatMap((run) => {
			const ids = run.segments.filter((id) => !skipped.has(id));
			return ids.length ? [{ ...run, segments: ids }] : [];
		});
		if (!result.runs.length) delete result.runs;
	}
	if (deck.sections) {
		const used = new Set(segments.map(({ section }) => section));
		result.sections = deck.sections.filter(({ id }) => used.has(id));
		if (!result.sections.length) delete result.sections;
	}
	return result;
}

// 편집기에서 직접 고른 제외 슬라이드만 한 장으로 연다. JSON에 undefined가 있으면 캡처가 거절한다.
export function previewDeckFor(deck: DeckJson, id: string): DeckJson {
	const row = deck.segments.find((row) => row.id === id);
	if (!row?.skip) return outputDeck(deck);
	const single = { ...row };
	delete single.enter;
	delete single.part;
	return { ...deck, segments: [single] };
}

// 테마 비교에서 제외한 장까지 직접 살필 때만 쓴다. 그림에 필요 없는 발표자 노트는 보내지 않는다.
export function forInspection(opened: OpenDeckJson): OpenDeckJson {
	if (!opened.ok) return opened;
	const segments = opened.deck.segments.map((segment) => {
		const row = { ...segment, beats: segment.beats.map((beat) => ({ ...beat })) };
		delete row.notes;
		for (const beat of row.beats) delete beat.notes;
		return row;
	});
	return { ...opened, deck: { ...opened.deck, segments } };
}

/** 원본의 진단 위치도 함께 옮긴다. 제외한 장의 경고는 편집기에만 남는다. */
export function forOutput(opened: OpenDeckJson): OpenDeckJson {
	if (!opened.ok) return opened;
	const deck = outputDeck(opened.deck);
	if (deck === opened.deck) return opened;
	if (!deck.segments.length) return { ok: false, errors: [{ rule: 'deck-empty', path: '/segments', message: ALL_SKIPPED }] };
	const positions = new Map(deck.segments.map(({ id }, at) => [id, at]));
	const warnings = opened.warnings.flatMap((issue) => {
		const place = /^\/segments\/(\d+)(?=\/|$)/.exec(issue.path);
		if (!place) return [issue];
		const at = positions.get(opened.deck.segments[Number(place[1])]?.id);
		return at === undefined ? [] : [{ ...issue, path: '/segments/' + at + issue.path.slice(place[0].length) }];
	});
	const sourceIndices = opened.deck.segments.flatMap(({ id }, index) => positions.has(id) ? [index] : []);
	const sourceStops = originalStops(opened.deck);
	return { ok: true, deck, warnings, sourceIndices, sourceStops };
}

/** 발표 순서에서 파일에 적힌 정지 자리로 돌아가는 표 */
export function originalStops(deck: DeckJson): number[] {
	let first = 0;
	return deck.segments.flatMap(({ skip, beats }) => {
		const start = first;
		first += beats.length + 1;
		return !skip ? Array.from({ length: beats.length + 1 }, (_, offset) => start + offset) : [];
	});
}
