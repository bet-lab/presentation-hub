import { inHubScenes } from './pinned-scenes.server.ts';
import { comparisonInput } from './comparison-input.server.ts';
import {
	deckIsMissing, isJsonValue, missingDeckText, noGenerationText, readOpenedDeck,
	type DerivedMediaJson, type GenerationsJson, type OpenedDeckJson
} from './generation.wire.ts';
import type { ExpandThumbnail } from './ports.ts';
import { deckCaptureDocument, plainText, withCaptureTheme } from './serve.server.ts';

export type ComparisonPorts = {
	hubRoot?: string;
	inspection?(id: string): Promise<{ opened: OpenedDeckJson; derived: DerivedMediaJson }>;
	open(id: string): Promise<{ opened: OpenedDeckJson; derived: DerivedMediaJson }>;
	/** 이력에 든 그 덱의 판을 연다. dropped는 지금의 장면으로 읽을 수 없어 뺀 구간의 id다. */
	openVersion?(id: string, commit: string): Promise<{ opened: OpenedDeckJson; derived: DerivedMediaJson; dropped: string[] }>;
	specimen?(height: 720 | 800, language: 'ko' | 'en'): OpenedDeckJson;
	expand: ExpandThumbnail;
};

type Source = {
	opened: OpenedDeckJson; derived: DerivedMediaJson; dropped: string[];
	/** 주소의 comparison과 맞출 입력 */
	input: string;
};
type Issue = { status: number; message: string };
const invalid = (status: number, message: string): Issue => ({ status, message });

export function generationIssue(query: URLSearchParams, id: string): Issue | null {
	const versions = query.getAll('generation');
	if (versions.length > 1) return invalid(400, '세대는 하나만 지정합니다.');
	if (versions.length && versions[0] !== id) return invalid(409, '세대가 바뀌었습니다.');
	return null;
}

/** null은 견본 전용 경로에서만 받는다. 같은 이름의 내용 덱을 찾거나 없을 때 대신 열지 않는다. */
export async function openComparison(
	id: string | null, query: URLSearchParams, ports: ComparisonPorts
): Promise<Source | Issue> {
	const commits = query.getAll('at');
	if (commits.length > 1 || (id === null && commits.length)) return invalid(400, '판은 내용 덱에 하나만 지정합니다.');
	const read = (raw: OpenedDeckJson) => {
		const opened = readOpenedDeck(raw);
		if (opened === null) throw new Error('덱을 연 결과의 꼴이 맞지 않다');
		return opened;
	};
	let source: { opened: OpenedDeckJson; derived: DerivedMediaJson; dropped?: string[] };
	let versions: OpenedDeckJson[] | undefined;
	if (id === null) {
		const heights = query.getAll('height');
		const height = heights[0] ?? '720';
		if (heights.length > 1 || (height !== '720' && height !== '800')) return invalid(400, '견본 높이는 720 또는 800입니다.');
		if (!ports.specimen) throw new Error('견본을 여는 함수가 없다');
		const languages = query.getAll('lang');
		const language = languages[0] ?? 'ko';
		if (languages.length > 1 || (language !== 'ko' && language !== 'en')) return invalid(400, '견본의 언어는 ko 또는 en입니다.');
		const specimen = { ko: ports.specimen(height === '720' ? 720 : 800, 'ko'), en: ports.specimen(height === '720' ? 720 : 800, 'en') };
		versions = [read(specimen.ko), read(specimen.en)];
		source = { opened: specimen[language], derived: [] };
	} else if (commits.length) {
		if (!ports.openVersion) throw new Error('지난 판을 여는 함수가 없다');
		source = await ports.openVersion(id, commits[0]);
	} else {
		source = await ports.open(id);
	}
	const opened = read(source.opened);
	const missing = deckIsMissing(opened);
	if (missing !== null) return invalid(404, missingDeckText(missing));
	const inputs = query.getAll('comparison');
	if (inputs.length > 1) return invalid(400, '견주기 입력은 하나만 지정합니다.');
	const { derived } = source;
	const input = comparisonInput(id, versions ?? opened, derived);
	if (inputs.length && inputs[0] !== input) return invalid(409, '견줄 덱이 바뀌었습니다.');
	return { opened, derived, dropped: source.dropped ?? [], input };
}

const failure = ({ status, message }: Issue) => plainText(status, message);

/** timeline.stops 의 0-기준 segment 로 슬라이드별 실제 장면 수(기본 장면 포함)를 센다. */
function slideStopsOf(stops: readonly { segment: number }[]): number[] {
	const counts: number[] = [];
	for (const { segment } of stops) {
		if (!Number.isSafeInteger(segment) || segment < 0) throw new Error('정지 자리의 구간 번호가 올바르지 않다');
		if (segment === counts.length - 1) counts[segment] += 1;
		else if (segment === counts.length) counts.push(1);
		else throw new Error('정지 자리의 구간 차례가 맞지 않다');
	}
	return counts;
}

/** 정지 자리 수와 캡처 문서는 썸네일과 같은 세대에서 같은 덱 사본을 연다. */
export async function comparisonResponse(
	generations: GenerationsJson, id: string | null, query: URLSearchParams, view: 'capture' | 'stops', ports: ComparisonPorts
): Promise<Response> {
	const scope = query.get('inspect');
	if (scope !== null && (id === null || query.has('at') || !ports.inspection ||
		query.getAll('inspect').length !== 1 || (scope !== 'show' && scope !== 'all'))) {
		return failure(invalid(400, '검사 범위를 확인해 주세요.'));
	}
	// 발표 대상은 제외를 반영한 실제 발표 순서로 잰다. 제외한 장에만 전체 사본을 쓴다.
	const found = await openComparison(id, query, scope === 'all' && ports.inspection ? { ...ports, open: ports.inspection } : ports);
	if ('status' in found) return failure(found);
	const { input, ...source } = found;
	if (!generations.generation) return failure(invalid(503, noGenerationText(generations.lastBuild)));
	const generation = generations.generation.manifest.id;
	const issue = generationIssue(query, generation);
	if (issue) return failure(issue);
	const themes = query.getAll('theme');
	if (view === 'capture') {
		const applied = query.getAll('applied');
		if (applied.length > 1 || (applied.length && (applied[0] !== '1' || id === null))) {
			return failure(invalid(400, '덱에 적용한 결과(applied)는 내용 덱에 1로 한 번만 지정합니다.'));
		}
		return deckCaptureDocument({ generations, ...source }, themes, applied.length === 1);
	}
	const { opened, dropped } = source;
	if (themes.length) {
		const selected = withCaptureTheme(generations.generation, opened, themes);
		if ('issue' in selected) return failure(invalid(400, selected.issue));
	}
	if (!opened.ok) return failure(invalid(422, opened.errors.map((e) => e.message).join('\n')));
	if (!isJsonValue(opened.deck)) throw new Error('덱이 JSON 값이 아니다');
	const timeline = ports.expand(opened.deck);
	if ('errors' in timeline) return failure(invalid(422, timeline.errors.map((e) => e.message).join('\n')));
	const balance: number[] = [];
	if (scope && ports.hubRoot) {
		const inHub = inHubScenes(ports.hubRoot);
		const own = new Set<string>();
		for (const scene of new Set(timeline.segments.map((row) => row.scene))) {
			if (!(await inHub(scene))) own.add(scene);
		}
		const continued = new Set(timeline.segments.map((row) => row.continueFrom));
		for (const [index, row] of timeline.segments.entries()) {
			if (own.has(row.scene) && !continued.has(index)) balance.push(index);
		}
	}
	return Response.json({
		...(scope && { balance }),
		title: opened.deck.title, canvas: timeline.canvas, stops: timeline.stops.length,
		slideStops: slideStopsOf(timeline.stops),
		generation, input,
		dropped, ...(opened.sourceStops && { sourceStops: opened.sourceStops }),
		...(timeline.type !== undefined && { withoutType: true })
	}, { headers: { 'cache-control': 'no-store' } });
}
