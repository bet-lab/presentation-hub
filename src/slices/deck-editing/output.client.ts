import { writeOrder, type RunOrder } from './run-order.wire.ts';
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
	const order = fixed ? resumedGroups(run, deck).flatMap(group => group.ids) : run && deck.runs?.find(({ id }) => id === run)?.segments;
	const result = { ...deck };
	delete result.runs;
	if (run && !order) return { ...result, segments: [] };
	if (!order && !deck.segments.some(row => row.skip)) {
		const plain = deck.runs ? result : deck;
		if (!deck.segments.some(row => row.links)) return plain;
		const ids = new Set(deck.segments.map(row => row.id));
		if (!deck.segments.some(row => row.links?.some(({ to }) => to && 'segment' in to && !ids.has(to.segment)))) return plain;
	}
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

// 테마 비교에서 제외한 장까지 직접 살필 때만 쓴다. 그림에 필요 없는 발표자 노트와 발표 구성은 보내지 않는다.
export function forInspection(opened: OpenDeckJson): OpenDeckJson {
	if (!opened.ok) return opened;
	const segments = opened.deck.segments.map((segment) => {
		const row = { ...segment, beats: segment.beats.map((beat) => ({ ...beat })) };
		delete row.notes;
		for (const beat of row.beats) delete beat.notes;
		return row;
	});
	const deck = { ...opened.deck, segments };
	delete deck.runs;
	return { ...opened, deck };
}

/** 원본의 진단 위치도 함께 옮긴다. 제외한 장의 경고는 편집기에만 남는다. */
export function forOutput(opened: OpenDeckJson, run?: string | RunOrder): OpenDeckJson {
	if (!opened.ok) return opened;
	if (typeof run === 'string' && run && !opened.deck.runs?.some(row => row.id === run)) {
		return { ok: false, errors: [{ rule: 'deck-empty', path: '/runs', message: MISSING_RUN }] };
	}
	const deck = outputDeck(opened.deck, run);
	if (deck === opened.deck) return opened;
	// 삭제된 대상의 링크만 껐을 때는 발표 순서와 요청 범위를 바꾸지 않는다.
	if (deck.segments === opened.deck.segments || (!run && deck.segments.length === opened.deck.segments.length)) return { ...opened, deck };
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
	const stops = Array.isArray(run) ? resumedStops(run, opened.deck) : { sourceStops: originalStops(opened.deck, deck) };
	return { ok: true, deck, warnings, sourceIndices, ...stops };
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

// 나누기는 같은 part 안에 맞닿는 범위를 만든다. 원래 범위 끝을 넘어 다음 장까지 끌어오지 않는다.
function resumedGroups(order: RunOrder, deck: DeckJson) {
	const positions = new Map(deck.segments.map((row, index) => [row.id, index]));
	const reserved = new Set(order.map(row => row.id));
	return order.map(item => {
		const at = positions.get(item.id);
		const ids: string[] = [];
		if (at !== undefined) {
			ids.push(item.id);
			let head = deck.segments[at];
			for (let i = at + 1; i < deck.segments.length; i++) {
				const next = deck.segments[i];
				if (!head.part || !head.range || head.range[1] >= item.end || reserved.has(next.id) ||
					head.part !== next.part || !next.range || head.range[1] !== next.range[0] || next.range[1] > item.end ||
					head.beats.at(-1)?.at !== head.range[1] || head.scene !== next.scene || head.seed !== next.seed) break;
				ids.push(next.id);
				reserved.add(next.id);
				head = next;
			}
		}
		return { item, ids };
	});
}

/** 주소에는 처음의 번호를 쓴다. 지금은 없어진 번호만 따로 현재 발표 순번에 대응시킨다. */
function resumedStops(order: RunOrder, deck: DeckJson) {
	const groups = resumedGroups(order, deck);
	const rows = new Map(deck.segments.map(row => [row.id, row]));
	const sourceStops: number[] = [];
	const fallbackStops: [number, number][] = [];
	let extra = Math.max(...order.map(({ start, beats }) => start + beats.length));
	let previous = 0;
	for (const { item, ids } of groups) {
		const { start, beats } = item;
		if (!ids.length) {
			// 다음 장이 있으면 지금까지 센 자리 수가 그 장의 시작이다. 끝에서 지워졌으면 바로 앞 장으로 간다.
			for (let i = 0; i <= beats.length; i++) fallbackStops.push([start + i, sourceStops.length]);
			continue;
		}
		const points: number[] = [];
		const first = sourceStops.length;
		const original = new Map(beats.map((at, i) => [at, start + i + 1]));
		for (const id of ids) {
			const row = rows.get(id);
			if (!row) throw new Error('발표 순서에 없는 슬라이드입니다.');
			previous = sourceStops.length;
			points.push(row.range?.[0] ?? 0);
			sourceStops.push(id === item.id ? start : ++extra);
			for (const { at } of row.beats) {
				points.push(at);
				sourceStops.push(original.get(at) ?? ++extra);
				original.delete(at);
			}
		}
		let index = 0;
		for (const [point, old] of original) {
			while (index + 1 < points.length && points[index + 1] <= point) index++;
			fallbackStops.push([old, first + index]);
		}
	}
	for (const pair of fallbackStops) if (pair[1] === sourceStops.length) pair[1] = previous;
	return fallbackStops.length ? { sourceStops, fallbackStops } : { sourceStops };
}

export function runAddressOf(deck: DeckJson, shown: DeckJson) {
	const starts = originalStops(deck, shown);
	let at = 0;
	const order = shown.segments.map(row => {
		const start = starts[at];
		at += row.beats.length + 1;
		return { id: row.id, start, end: row.range?.[1] ?? 1, beats: row.beats.map(beat => beat.at) };
	});
	const { text, count } = writeOrder(order);
	const warning = count === order.length ? '' : '발표 주소가 너무 깁니다. 이 순서로는 앞에서 ' + count + '장까지 담을 수 있습니다. 슬라이드나 멈춤점을 줄여 주세요.';
	return { text, warning };
}

export function runWarning(deck: DeckJson, run: string) {
	return run ? runAddressOf(deck, outputDeck(deck, run)).warning : '';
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

export const runOutput = { runAddressOf, forOutput, outputDeck, runCount, missing: MISSING_RUN, empty: EMPTY_RUN };
