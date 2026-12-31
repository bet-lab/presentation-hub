// 덱 검사(hub deck check)가 내는 보고의 꼴과 글. hub check 와 hub land 가 읽지 못한 덱을 알리는 줄도 여기서 짓는다.

export type ClearanceStopJson = { segment: number; stop: number } & (
	{ status: 'pass' | 'warning'; gap: number; minimum: number }
	| { status: 'not-applicable'; reason: 'no-subtitle' | 'intentional-overlap' | 'no-figure' | 'disabled' }
	| { status: 'unmeasured'; reason?: 'uncertain-subtitle' }
);

/** --json 이 내는 꼴이다. stops 는 도착을 넣은 정지 자리의 수이고 drawn 은 그 가운데 그려 본 수다 */
export type DeckCheckJson = {
	deck: string;
	segments: number;
	excluded?: number;
	stops: number;
	drawn: number;
	clearance: ClearanceStopJson[];
	issues: {
		level: 'error' | 'warning';
		rule: string;
		message: string;
		/** number 는 1부터다. 덱 전체의 문제는 null 이다 */
		segment: { number: number; id: string; title: string; scene: string } | null;
		/** 편집기의 멈춤점 번호. 0은 도착이고 1부터 멈춤점이다. 구간 전체의 문제는 null 이다 */
		stop: number | null;
		/** 구간(없으면 덱)에서 시작하는 JSON 포인터 */
		path: string | null;
	}[];
};

export type SegmentNameJson = { id: string; title: string; scene: string };

/** 찾은 것 하나. segment 와 stop 은 0부터 센다(stop 0 은 도착이다). 멈춤점마다 잰 값이 달라 글이 다른 같은 문제는 key 로 묶는다 */
export type DeckFindingJson = {
	level: 'error' | 'warning';
	rule: string;
	message: string;
	segment: number | null;
	stop: number | null;
	path: string | null;
	key?: string;
};

type IssueJson = { rule: string; path: string; message: string };

const LINES_PER_DECK = 5;
const TITLE_LIMIT = 40;

const clean = (text: string): string => text.replace(/\p{Cc}/gu, ' ');

/** 덱에서 시작하는 경로를 구간 번호(0부터)와 그 구간에서 시작하는 경로로 가른다 */
export function placeOf(path: string): { segment: number | null; path: string | null } {
	const found = /^\/segments\/(\d+)(\/.*)?$/s.exec(path);
	return found ? { segment: Number(found[1]), path: found[2] ?? null } : { segment: null, path: path || null };
}

/** 같은 구간에서 되풀이한 문제는 첫 멈춤점에 한 번만 남긴다. 한 멈춤점에 똑같은 문제가 둘이면 둘로 센다 */
function merged(findings: readonly DeckFindingJson[]): DeckFindingJson[] {
	const groups = new Map<string, { first: DeckFindingJson; more: number }>();
	const seen = new Map<string, number>();
	for (const finding of findings) {
		const same = JSON.stringify([finding.level, finding.rule, finding.segment, finding.path, finding.key ?? finding.message]);
		const nth = seen.get(`${finding.stop} ${same}`) ?? 0;
		seen.set(`${finding.stop} ${same}`, nth + 1);
		const group = groups.get(`${nth} ${same}`);
		if (group) group.more += 1;
		else groups.set(`${nth} ${same}`, { first: finding, more: 0 });
	}
	return [...groups.values()].map(({ first, more }) => more ? { ...first, message: `${first.message} · 외 ${more}곳` } : first);
}

/** 그려 보지 못했다는 줄은 앞의 오류를 가리키므로 멈춤점의 오류 뒤에 둔다 */
const stopOrder = ({ rule, stop }: DeckFindingJson): number => rule === 'stops-not-drawn' ? Number.MAX_SAFE_INTEGER : stop ?? -1;

/** 덱 전체의 문제, 구간 차례, 구간 안에서는 오류와 멈춤점 차례로 늘어놓는다 */
const byPlace = (a: DeckFindingJson, b: DeckFindingJson): number =>
	(a.segment ?? -1) - (b.segment ?? -1) || Number(a.level === 'warning') - Number(b.level === 'warning') || stopOrder(a) - stopOrder(b);

export function deckCheckJson(o: {
	deck: string; segments: readonly SegmentNameJson[]; excluded?: number; stops: number; drawn: number; clearance: ClearanceStopJson[]; findings: readonly DeckFindingJson[];
}): DeckCheckJson {
	return {
		deck: o.deck,
		segments: o.segments.length,
		...(o.excluded && { excluded: o.excluded }),
		stops: o.stops,
		drawn: o.drawn,
		clearance: o.clearance,
		issues: merged(o.findings.toSorted(byPlace)).map(({ level, rule, message, segment, stop, path }) => {
			const named = segment === null ? undefined : o.segments[segment];
			return {
				level, rule, message,
				segment: segment === null ? null : {
					number: segment + 1, id: named?.id ?? '', title: named?.title ?? '', scene: named?.scene ?? ''
				},
				stop,
				path
			};
		})
	};
}

function nameOf(segment: DeckCheckJson['issues'][number]['segment']): string {
	if (segment === null) return '덱 전체';
	const title = clean(segment.title).trim();
	if (!title) return `${segment.number}번 구간`;
	const letters = [...title];
	return `${segment.number}번 「${letters.length > TITLE_LIMIT ? `${letters.slice(0, TITLE_LIMIT).join('')}…` : title}」`;
}

/** 한 줄에 문제 하나다. 내용에서 온 글의 줄바꿈과 제어 문자는 빈칸으로 바꾼다 */
export function deckCheckText(report: DeckCheckJson): string[] {
	const uncertain = report.clearance.filter((stop) => stop.status === 'unmeasured' && stop.reason === 'uncertain-subtitle').length;
	const count = (level: 'error' | 'warning') => report.issues.filter((issue) => issue.level === level).length;
	return [
		[
			`덱 ${report.deck}`, `구간 ${report.segments}개`, ...(report.excluded ? [`제외 ${report.excluded}개`] : []), `정지 자리 ${report.stops}개`,
			...(report.drawn < report.stops ? [`그려 본 정지 자리 ${report.drawn}개`] : [])
		].join(' · '),
		...report.issues.map((issue) => [
			issue.level === 'error' ? '오류' : '경고',
			nameOf(issue.segment),
			...(issue.stop === null ? [] : [issue.stop === 0 ? '도착' : `멈춤점 ${issue.stop}`]),
			...(issue.path === null ? [] : [issue.path]),
			issue.message
		].join(' · ')),
		`오류 ${count('error')}개 · 경고 ${count('warning')}개`,
		...(uncertain ? [`부제인지 확실하지 않아 간격을 재지 않은 자리 ${uncertain}곳(자세한 내용은 --json)`] : [])
	].map(clean);
}

/** 읽지 못한 덱 하나의 줄. 구간 번호는 경로에서 읽는다 */
export function deckIssueLines(id: string, errors: readonly IssueJson[]): string[] {
	const lines = errors.slice(0, LINES_PER_DECK).map((error) => {
		const { segment, path } = placeOf(error.path);
		return [
			`덱 ${id}`, ...(segment === null ? [] : [`${segment + 1}번 구간`]), ...(path === null ? [] : [path]), error.message
		].join(' · ');
	});
	if (errors.length > LINES_PER_DECK) lines.push(`덱 ${id} · 외 ${errors.length - LINES_PER_DECK}건은 hub deck check ${id}로 보세요.`);
	return lines.map(clean);
}

/** 그림 위와 아래의 빈자리가 이만큼(px)까지 달라도 알리지 않는다. 눈으로 보고 정한 값이다 */
const UNEVEN = 32;

/** 가운데에서 벗어난 그림의 글. 틀을 벗어난 장이 좋을 때도 있어, 고치라고 하지 않고 그대로 둘 길을 함께 적는다 */
export function offCenter({ above, below }: { above: number; below: number }): string | null {
	if (Math.abs(above - below) <= UNEVEN) return null;
	const by = Math.round(Math.abs(above - below) / 2);
	return `본문 위 ${Math.round(above)}px, 아래 ${Math.round(below)}px로 ${above < below ? '위' : '아래'}로 ${by}px 쏠렸습니다. `
		+ '의도한 배치면 그대로 두세요. 장면의 요소에 data-off-center를 달면 다시 알리지 않습니다.';
}

/** 부제와 그림 사이가 테마의 최솟값보다 좁을 때의 글 */
export const tooClose = ({ gap, minimum }: { gap: number; minimum: number }): string | null =>
	gap < minimum ? `부제와 그림 사이가 ${gap}px로 최소 간격 ${minimum}px보다 좁습니다.` : null;
