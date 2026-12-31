import type { RunOrder } from './run-order.wire.ts';
import type { OpenDeckJson } from './deck.wire.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';

export const presentationOf = (opened: OpenDeckJson) => opened.ok ? outputDeck(opened.deck) : null;

export const ALL_SKIPPED = '모든 슬라이드가 제외되어 발표하거나 내보낼 수 없습니다.';

export type PresentationRun = NonNullable<DeckJson['runs']>[number];
export const EMPTY_RUN = '발표할 슬라이드가 없습니다. 슬라이드 메뉴에서 발표 구성을 편집하거나 제외한 장을 다시 포함하세요.';
export const MISSING_RUN = '이 발표 구성이 삭제되었거나 존재하지 않습니다. 다른 발표 구성을 고르세요.';

/** 파일과 편집 이력은 그대로 두고, 발표·촬영·굽기와 요청 대조에 쓰는 순서만 만든다. */
export function outputDeck(deck: DeckJson, run?: string | RunOrder): DeckJson {
	const fixed = Array.isArray(run);
	const order = fixed ? run.map(([id]) => id) : run && deck.runs?.find(({ id }) => id === run)?.segments;
	const result = { ...deck };
	delete result.runs;
	if (run && !order) return { ...result, segments: [] };
	if (!order && !deck.segments.some(row => row.skip)) return deck.runs ? result : deck;
	const indexed = deck.segments.map((row, index) => ({ row, index }));
	const byId = new Map(indexed.map(item => [item.row.id, item]));
	const rows = order ? order.flatMap(id => byId.get(id) ?? []) : indexed;
	const included = new Set(rows.filter(({ row }) => fixed || !row.skip).map(({ row }) => row.id));
	const segments: SegmentJson[] = [];
	const parts = new Map<string, string>();
	const names = new Set(deck.segments.map(row => row.part));
	const previous = new Map<string, string>();
	const predecessor = new Map<string, string | undefined>();
	for (const row of deck.segments) {
		if (!row.part) continue;
		predecessor.set(row.id, previous.get(row.part));
		previous.set(row.part, row.id);
	}
	previous.clear();
	for (const { row, index } of rows) {
		if (!fixed && row.skip) continue;
		const next = { ...row };
		if (fixed) delete next.skip;
		const changed = deck.segments[index - 1]?.id !== segments.at(-1)?.id;
		// part는 다른 장을 사이에 두고도 이어진다. 빠지거나 순서가 바뀐 조각 뒤에는 기준 시각을 다시 센다.
		const broken = row.part && previous.get(row.part) !== predecessor.get(row.id);
		if (row.part) {
			if (broken || (order && changed && row.enter?.kind === 'continue')) {
				let name = row.part + '-' + index;
				while (names.has(name)) name += '-';
				parts.set(row.part, name);
				names.add(name);
			}
			previous.set(row.part, row.id);
			next.part = parts.get(row.part) ?? row.part;
		}
		if ((broken || changed || (order && !segments.length)) && row.enter?.kind === 'continue') delete next.enter;
		if (index > 0 && !segments.length && row.enter?.kind === 'morph') delete next.enter;
		if (row.links) next.links = row.links.map((link) => {
			const { to, ...off } = link;
			return to && 'segment' in to && !included.has(to.segment) ? off : link;
		});
		segments.push(next);
	}
	result.segments = segments;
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

/** 원본의 진단 위치도 함께 옮긴다. 제외한 장의 경고는 편집기에만 남는다. */
export function forOutput(opened: OpenDeckJson, run?: string | RunOrder): OpenDeckJson {
	if (!opened.ok) return opened;
	const deck = outputDeck(opened.deck, run);
	if (deck === opened.deck) return opened;
	if (deck.segments === opened.deck.segments) return { ...opened, deck };
	if (!deck.segments.length) return { ok: false, errors: [{ rule: 'deck-empty', path: '/segments', message: run ? EMPTY_RUN : ALL_SKIPPED }] };
	const positions = new Map(deck.segments.map(({ id }, at) => [id, at]));
	const warnings = opened.warnings.flatMap((issue) => {
		const place = /^\/segments\/(\d+)(?=\/|$)/.exec(issue.path);
		if (!place) return [issue];
		const at = positions.get(opened.deck.segments[Number(place[1])]?.id);
		return at === undefined ? [] : [{ ...issue, path: '/segments/' + at + issue.path.slice(place[0].length) }];
	});
	const original = new Map(opened.deck.segments.map(({ id }, index) => [id, index]));
	const sourceIndices = deck.segments.map(({ id }) => {
		const index = original.get(id);
		if (index === undefined) throw new Error('발표할 슬라이드가 원본에 없습니다.');
		return index;
	});
	const sourceStops = Array.isArray(run) ? resumedStops(run, deck) : originalStops(opened.deck, deck);
	return { ok: true, deck, warnings, sourceIndices, sourceStops };
}

/** 발표 순서에서 파일에 적힌 정지 자리로 돌아가는 표 */
export function originalStops(deck: DeckJson, shown = outputDeck(deck)): number[] {
	let first = 0;
	const starts = new Map<string, number>();
	for (const row of deck.segments) {
		starts.set(row.id, first);
		first += row.beats.length + 1;
	}
	return shown.segments.flatMap(({ id, beats }) => {
		const start = starts.get(id);
		if (start === undefined) throw new Error('원본의 멈춤점을 찾을 수 없습니다.');
		return Array.from({ length: beats.length + 1 }, (_, offset) => start + offset);
	});
}

function resumedStops(order: RunOrder, deck: DeckJson) {
	const starts = new Map(order.map(([id, start, ...beats]) => [id, { start, beats }]));
	let extra = Math.max(...order.map(([, start, ...beats]) => start + beats.length));
	return deck.segments.flatMap(row => {
		const item = starts.get(row.id);
		if (!item) throw new Error('발표 순서에 없는 슬라이드입니다.');
		return [item.start, ...row.beats.map(({ at }) => {
			const i = item.beats.indexOf(at);
			return i < 0 ? ++extra : item.start + i + 1;
		})];
	});
}

export function runCount(deck: DeckJson, run: string) {
	const ids = run ? deck.runs?.find(row => row.id === run)?.segments : deck.segments.map(row => row.id);
	if (!ids) return MISSING_RUN;
	const all = new Set(deck.segments.map(row => row.id));
	const deleted = ids.filter(id => !all.has(id)).length;
	const shown = outputDeck(deck, run).segments.length;
	const excluded = ids.length - deleted - shown;
	return '발표 ' + shown + '장' + (excluded ? ' · ' + excluded + '장 제외' : '') + (deleted ? ' · ' + deleted + '장 삭제' : '');
}

export const runOutput = { forOutput, outputDeck, runCount, missing: MISSING_RUN, empty: EMPTY_RUN };
