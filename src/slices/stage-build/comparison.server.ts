import { createHash } from 'node:crypto';
import {
	deckIsMissing, isJsonValue, missingDeckText, noGenerationText, readOpenedDeck,
	type DerivedMediaJson, type GenerationsJson, type OpenedDeckJson
} from './generation.wire.ts';
import type { ExpandThumbnail } from './ports.ts';
import { deckCaptureDocument, plainText, withCaptureTheme } from './serve.server.ts';

export type ComparisonPorts = {
	open(id: string): Promise<{ opened: OpenedDeckJson; derived: DerivedMediaJson }>;
	/** 이력에 든 그 덱의 판을 연다. dropped는 지금의 장면으로 읽을 수 없어 뺀 구간의 id다. */
	openVersion?(id: string, commit: string): Promise<{ opened: OpenedDeckJson; derived: DerivedMediaJson; dropped: string[] }>;
	specimen?(height: 720 | 800): OpenedDeckJson;
	expand: ExpandThumbnail;
};

type Issue = { status: number; message: string };
const invalid = (status: number, message: string): Issue => ({ status, message });

export function generationIssue(query: URLSearchParams, id: string): Issue | null {
	const versions = query.getAll('generation');
	if (versions.length > 1) return invalid(400, '세대는 하나만 지정합니다.');
	if (versions.length && versions[0] !== id) return invalid(409, '세대가 바뀌었습니다.');
	return null;
}

/** 덱 목록의 input은 주소 구별용이다. 비교에서는 테마를 덮기 전 덱 전체와 파생본 표를 별도로 고정한다. */
function inputOf(id: string | null, opened: OpenedDeckJson, derived: DerivedMediaJson) {
	return createHash('sha256').update(JSON.stringify([id, opened, derived])).digest('hex');
}

/** null은 견본 전용 경로에서만 받는다. 같은 이름의 내용 덱을 찾거나 없을 때 대신 열지 않는다. */
export async function openComparison(
	id: string | null, query: URLSearchParams, ports: ComparisonPorts
): Promise<{ opened: OpenedDeckJson; derived: DerivedMediaJson; dropped: string[] } | Issue> {
	const commits = query.getAll('at');
	if (commits.length > 1 || (id === null && commits.length)) return invalid(400, '판은 내용 덱에 하나만 지정합니다.');
	let source: { opened: OpenedDeckJson; derived: DerivedMediaJson; dropped?: string[] };
	if (id === null) {
		const heights = query.getAll('height');
		const height = heights[0] ?? '720';
		if (heights.length > 1 || (height !== '720' && height !== '800')) return invalid(400, '견본 높이는 720 또는 800입니다.');
		if (!ports.specimen) throw new Error('견본을 여는 함수가 없다');
		source = { opened: ports.specimen(height === '720' ? 720 : 800), derived: [] };
	} else if (commits.length) {
		if (!ports.openVersion) throw new Error('지난 판을 여는 함수가 없다');
		source = await ports.openVersion(id, commits[0]);
	} else {
		source = await ports.open(id);
	}
	const opened = readOpenedDeck(source.opened);
	if (opened === null) throw new Error('덱을 연 결과의 꼴이 맞지 않다');
	const missing = deckIsMissing(opened);
	if (missing !== null) return invalid(404, missingDeckText(missing));
	const inputs = query.getAll('comparison');
	if (inputs.length > 1) return invalid(400, '견주기 입력은 하나만 지정합니다.');
	const { derived } = source;
	if (inputs.length && inputs[0] !== inputOf(id, opened, derived)) return invalid(409, '견줄 덱이 바뀌었습니다.');
	return { opened, derived, dropped: source.dropped ?? [] };
}

const failure = ({ status, message }: Issue) => plainText(status, message);

/** 정지 자리 수와 캡처 문서는 썸네일과 같은 세대에서 같은 덱 사본을 연다. */
export async function comparisonResponse(
	generations: GenerationsJson, id: string | null, query: URLSearchParams, view: 'capture' | 'stops', ports: ComparisonPorts
): Promise<Response> {
	const source = await openComparison(id, query, ports);
	if ('status' in source) return failure(source);
	if (!generations.generation) return failure(invalid(503, noGenerationText(generations.lastBuild)));
	const generation = generations.generation.manifest.id;
	const issue = generationIssue(query, generation);
	if (issue) return failure(issue);
	const themes = query.getAll('theme');
	if (view === 'capture') return deckCaptureDocument({ generations, ...source }, themes);
	const { opened, derived, dropped } = source;
	if (themes.length) {
		const selected = withCaptureTheme(generations.generation, opened, themes);
		if ('issue' in selected) return failure(invalid(400, selected.issue));
	}
	if (!opened.ok) return failure(invalid(422, opened.errors.map((e) => e.message).join('\n')));
	if (!isJsonValue(opened.deck)) throw new Error('덱이 JSON 값이 아니다');
	const timeline = ports.expand(opened.deck);
	if ('errors' in timeline) return failure(invalid(422, timeline.errors.map((e) => e.message).join('\n')));
	return Response.json({
		title: opened.deck.title, canvas: timeline.canvas, stops: timeline.stops.length, generation, input: inputOf(id, opened, derived),
		dropped
	}, { headers: { 'cache-control': 'no-store' } });
}
