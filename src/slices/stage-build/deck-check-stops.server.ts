// 덱 검사가 멈춤점을 그려 보는 길. 구간마다 그 구간만 그리는 문서를 지어, 이웃 구간의 실패가 그 구간의 것으로 세어지지 않게 한다.
import type { TextSizesJson } from './deck-check-type.server.ts';
import type { ClearanceStopJson, DeckFindingJson } from './deck-check.wire.ts';
import type { JsonValue } from './generation.values.ts';

type Table = Record<string, unknown>;
type SegmentJson = { id: string; scene: string; props: Table; beats: unknown[]; adjust: unknown[]; raw: Table };
export type MissingValueJson = { segment: number | null; item: number | null; font: string | null };
/**
 * 그려 본 자리 하나의 결과. at 은 덱 전체에서 0부터 센 자리다. body 는 본문의 위아래 빈자리, clearance 는 부제 아래 간격이나
 * 제외 사유, type 은 글의 크기다
 */
export type DrawnStopJson = { at: number } & (
	{
		ok: true; findings: string[]; missing: MissingValueJson[]; unmigrated?: string;
		body?: { above: number; below: number };
		clearance?: { gap: number; minimum: number } | { reason: 'no-subtitle' | 'intentional-overlap' | 'no-figure' | 'disabled' | 'uncertain-subtitle' } | null;
		type?: TextSizesJson;
	} | { ok: false; message: string }
);

const isTable = (value: unknown): value is Table => typeof value === 'object' && value !== null && !Array.isArray(value);
const items = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown): string => typeof value === 'string' ? value : '';

/** 덱의 구간들. 꼴이 틀려 열지 못한 덱에서도 이름과 수를 알리도록 읽을 수 있는 칸만 읽는다 */
export function segmentsOf(deck: unknown): SegmentJson[] {
	return items(isTable(deck) ? deck.segments : null).map((value) => {
		const raw = isTable(value) ? value : {};
		return {
			id: text(raw.id), scene: text(raw.scene), props: isTable(raw.props) ? raw.props : {},
			beats: items(raw.beats), adjust: items(raw.adjust), raw
		};
	});
}

/** 어느 장면 목록에도 없는 id. 무대는 이 구간에 안내 상자만 그리고 아무것도 불러오지 않는다 */
const BLANK_SCENE = 'deck-check-blank';
/** 그릴 때만 쓰는 칸 */
const DRAWN_ONLY = new Set(['canvas', 'adjust', 'enter']);

/**
 * only 구간만 그리는 덱. 나머지는 자리와 멈춤점만 남긴다. 앞 구간의 이동 시간이 기준 시각에 들어가므로, 적지 않은 dur 는 원래 장면의
 * 값(beatDur)으로 채운다. 자리 번호, 쪽 번호와 기준 시각이 원래 덱과 같다
 */
export function onlySegment<T extends Table>(deck: T, only: number, beatDur: (scene: string) => number | undefined): T {
	const segments = segmentsOf(deck).map(({ raw, scene, beats }, index) => {
		if (index === only) return raw;
		const rest = Object.fromEntries(Object.entries(raw).filter(([key]) => !DRAWN_ONLY.has(key)));
		const dur = beatDur(scene);
		return {
			...rest, scene: BLANK_SCENE, sceneVersion: 1, props: {},
			beats: dur === undefined ? beats : beats.map((beat) => isTable(beat) ? { dur, ...beat } : beat)
		};
	});
	return { ...deck, segments };
}

const pointer = (steps: readonly (string | number)[]): string =>
	steps.map((step) => `/${String(step).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');

/** 맞는 글이 든 칸들의 경로 */
function placesOf(value: unknown, matches: (text: string) => boolean, at: (string | number)[]): string[] {
	if (typeof value === 'string') return matches(value) ? [pointer(at)] : [];
	if (Array.isArray(value)) return value.flatMap((item, index) => placesOf(item, matches, [...at, index]));
	return isTable(value) ? Object.entries(value).flatMap(([key, item]) => placesOf(item, matches, [...at, key])) : [];
}

export const mediaPath = (segment: SegmentJson | undefined, sha256: string): string | null =>
	placesOf(segment?.props, (value) => value === `media:${sha256}`, ['props'])[0] ?? null;

/** 화면에서 넘친 글이 적힌 칸. 한 칸으로 정해지지 않으면 null 이다 */
function writtenAt(segment: SegmentJson | undefined, finding: string): string | null {
	const shown = /「(.+?)(…?)」/s.exec(finding);
	if (!segment || !shown?.[1]) return null;
	const [, words, cut] = shown;
	const matches = (value: string): boolean => {
		const line = value.trim().replace(/\s+/g, ' ');
		return cut ? line.startsWith(words ?? '') : line === words;
	};
	const places = [
		...placesOf(segment.props, matches, ['props']),
		...segment.adjust.flatMap((item, index) => isTable(item) ? placesOf(item.text, matches, ['adjust', index, 'text']) : [])
	];
	return places.length === 1 ? places[0] ?? null : null;
}

/**
 * 그려 본 수와 그려 보지 못한 자리의 줄. documents 는 그리려던 문서마다의 자리다. 안내 상자로 그린 자리는 까닭을 따로 적으므로
 * 어느 쪽에도 세지 않는다
 */
export function stopTally(
	stops: readonly { segment: number }[], documents: readonly (readonly number[])[], drawn: readonly DrawnStopJson[]
): { drawn: number; findings: DeckFindingJson[] } {
	const seen = new Set(drawn.map(({ at }) => at));
	const findings: DeckFindingJson[] = [];
	const notDrawn = (segment: number | null, message: string): void => {
		findings.push({ level: 'error', rule: 'stops-not-drawn', segment, stop: null, path: null, message });
	};
	let unopened = 0;
	for (const indices of documents) {
		const left = indices.filter((at) => !seen.has(at)).length;
		if (left === indices.length) unopened += left;
		else if (left > 0) {
			notDrawn(stops[indices[0] ?? 0]?.segment ?? 0, `이 구간의 정지 자리 ${left}개를 그려 보지 못했습니다. 앞의 오류를 먼저 고치고 다시 검사하세요.`);
		}
	}
	if (unopened > 0) notDrawn(null, `정지 자리 ${unopened}개를 그려 보지 못했습니다. 잇달아 실패한 구간을 먼저 고치고 다시 검사하세요.`);
	return { drawn: drawn.filter((stop) => stop.ok && stop.unmigrated === undefined).length, findings };
}

/** 그리지 못한 자리도 결과에서 빠지지 않게 한다. 보고의 구간 번호는 1부터, 도착은 0부터다 */
export function subtitleClearance(
	stops: readonly { segment: number }[], drawn: readonly DrawnStopJson[], contentScenes: ReadonlySet<number>
): {
	clearance: ClearanceStopJson[]; findings: DeckFindingJson[];
} {
	const screens = new Map(drawn.map((screen) => [screen.at, screen]));
	const counts = new Map<number, number>();
	const narrow = new Map<number, { gap: number; minimum: number; stop: number; count: number }>();
	const findings: DeckFindingJson[] = [];
	const clearance = stops.map(({ segment }, at): ClearanceStopJson => {
		const stop = counts.get(segment) ?? 0;
		counts.set(segment, stop + 1);
		const place = { segment: segment + 1, stop };
		const screen = screens.get(at);
		const reading = screen?.ok ? screen.clearance : null;
		if (!reading) {
			// 그리기 실패는 이미 오류로 알린다
			if (screen?.ok && screen.unmigrated === undefined) findings.push({
				level: 'warning', rule: 'subtitle-gap-unmeasured', segment, stop, path: null,
				message: '부제와 그림 사이의 간격을 재지 못했습니다. 화면에서 확인하세요.'
			});
			return { ...place, status: 'unmeasured' };
		}
		if ('reason' in reading) {
			const { reason } = reading;
			return reason === 'uncertain-subtitle' ? { ...place, status: 'unmeasured', reason } : { ...place, status: 'not-applicable', reason };
		}
		if (reading.gap >= reading.minimum) return { ...place, status: 'pass', ...reading };
		const previous = narrow.get(segment);
		if (previous && previous.gap <= reading.gap) previous.count += 1;
		else narrow.set(segment, { ...reading, stop, count: (previous?.count ?? 0) + 1 });
		return { ...place, status: 'warning', ...reading };
	});
	for (const [segment, { stop, gap, minimum, count }] of narrow) {
		findings.push({
			level: 'warning', rule: 'subtitle-gap', segment, stop, path: null,
			message: `부제와 그림 사이가 ${gap}px로 최소 간격 ${minimum}px보다 좁습니다.`
				+ (count > 1 ? ` 기준보다 좁은 ${count}곳 중 가장 좁은 자리입니다.` : '')
				+ (contentScenes.has(segment) ? ' 일부러 겹쳤다면 장면의 요소에 data-subtitle-overlap을 다세요.'
					: ' 편집기에서 배치를 확인하세요. 일부러 겹쳤다면 그대로 두세요.')
		});
	}
	return { clearance, findings };
}

/** 그림 위와 아래의 빈자리가 이만큼(px)까지 달라도 알리지 않는다. 눈으로 보고 정한 값이다 */
const UNEVEN = 32;

/** 가운데에서 벗어난 그림의 글. 틀을 벗어난 장이 좋을 때도 있어, 고치라고 하지 않고 그대로 둘 길을 함께 적는다 */
function offCenter({ above, below }: { above: number; below: number }): string | null {
	if (Math.abs(above - below) <= UNEVEN) return null;
	const by = Math.round(Math.abs(above - below) / 2);
	return `본문 위 ${Math.round(above)}px, 아래 ${Math.round(below)}px로 ${above < below ? '위' : '아래'}로 ${by}px 쏠렸습니다. `
		+ '의도한 배치면 그대로 두세요. 장면의 요소에 data-off-center를 달면 다시 알리지 않습니다.';
}

/**
 * 그려 본 자리에서 찾은 것을 구간과 그 구간의 멈춤점으로 옮긴다. stops 는 자리마다의 구간 번호이고, known 은 덱을 읽을 때 이미 알린
 * 항목의 경로다. 덧씌운 값은 구간의 멈춤점을 모두 그렸는데 어디에서도 걸리지 않았을 때만 잃은 것으로 본다
 */
export function drawnFindings(
	deck: unknown, stops: readonly { segment: number }[], drawn: readonly DrawnStopJson[], known: ReadonlySet<string>
): DeckFindingJson[] {
	const segments = segmentsOf(deck);
	const found: DeckFindingJson[] = [];
	const lost = new Map<string, number>();
	const fonts = new Set<string>();
	const boxes = new Map<number, string>();
	for (const stop of drawn) {
		const segment = stops[stop.at]?.segment ?? 0;
		const place = { segment, stop: stop.at - stops.findIndex((other) => other.segment === segment) };
		if (!stop.ok) {
			found.push({ level: 'error', rule: 'stop-not-ready', message: `이 화면을 준비하지 못했습니다. ${stop.message}`, path: null, ...place });
			continue;
		}
		if (stop.unmigrated !== undefined) {
			boxes.set(segment, stop.unmigrated);
			continue;
		}
		for (const message of stop.findings) {
			found.push({
				level: 'warning', rule: 'overflow', message, key: message.replace(/\([^()]*\)$/, ''),
				path: writtenAt(segments[segment], message), ...place
			});
		}
		const uneven = stop.body && offCenter(stop.body);
		if (uneven) found.push({ level: 'warning', rule: 'body-off-center', message: uneven, path: null, ...place });
		for (const { item, font } of stop.missing) {
			if (font !== null) fonts.add(JSON.stringify([item === null ? null : segment, item, font]));
			else if (item !== null) lost.set(`${segment} ${item}`, (lost.get(`${segment} ${item}`) ?? 0) + 1);
		}
	}
	for (const [segment, message] of boxes) {
		found.push({ level: 'error', rule: 'scene-not-migrated', message, segment, stop: null, path: '/props' });
	}
	for (const [key, times] of lost) {
		const [segment = 0, item = 0] = key.split(' ').map(Number);
		const path = `/adjust/${item}`;
		if (times < stops.filter((stop) => stop.segment === segment).length || known.has(`/segments/${segment}${path}/at`)) continue;
		const adjust = segments[segment]?.adjust[item];
		found.push({
			level: 'warning', rule: 'adjust-not-applied', segment, stop: null, path,
			message: isTable(adjust) && adjust.of === 0
				? '같은 글이 여러 곳에 있어 어느 글의 값인지 잃었습니다. 화면에는 테마의 값이 보입니다. 편집기의 「고친 요소」에서 되돌리고 다시 적으세요.'
				: '덧씌운 값을 걸 요소를 이 구간의 어느 화면에서도 찾지 못했습니다. 화면에는 테마의 값이 보입니다. at을 고치거나 이 항목을 지우세요.'
		});
	}
	for (const key of fonts) {
		const [segment, item, font]: [number | null, number | null, string] = JSON.parse(key);
		const message = `테마에 없는 글꼴 이름이라 테마의 글꼴로 보입니다(${font}). 테마에 있는 글꼴로 바꾸세요.`;
		const paths = segment === null
			? placesOf(isTable(deck) ? deck.type : null, (value) => value === font, ['type'])
			: [`/adjust/${item}/font`];
		for (const path of paths) found.push({ level: 'warning', rule: 'font-missing', segment, stop: null, path, message });
	}
	return found;
}

export type ExpandDeckForCheck<Scenes> = (deck: JsonValue, scenes: Scenes) =>
	{ segments: { warnings: string[]; continueFrom: number | null }[]; stops: { segment: number }[] } | { errors: { rule: string; path: string; message: string }[] };
