// 두 덱에서 달라진 것. 덮어쓰기 확인 창처럼 브라우저가 쓰고 서버의 비교 화면도 함께 쓸 수 있게 순수 함수로 둔다.
import { canonical } from './edit.values.ts';

/** DeckJson을 그대로 받는다. wire 파일은 같은 슬라이스의 wire를 import할 수 없어 견주는 데 쓰는 칸만 적는다 */
type Segment = { id: string; take?: unknown; takes?: unknown };
type Deck = { segments: readonly Segment[] };

export type DeckSetting = keyof typeof SETTINGS;
/** changed 는 어디든 달라진 구간이다. 그 가운데 버전이 달라진 구간이 있을 때만 takes 를 둔다. look 은 쓰는 버전의 모습도 달라졌는지다 */
export type DeckDifference = {
	added: string[]; removed: string[]; changed: string[]; moved: string[]; settings: DeckSetting[]; takes?: { id: string; look: boolean }[];
};

/** 덱 파일의 차례와 확인 창에 적는 이름 */
const SETTINGS = {
	title: '덱 제목', canvas: '화면 비율', theme: '테마', derivedFrom: '원본 덱', pageFrame: '쪽 번호와 출처 표시', type: '덱 전체 글자',
	language: '언어', sections: '구역', runs: '발표 구성', footer: '바닥글', firstPage: '첫 쪽 번호'
};
const isSetting = (key: string): key is DeckSetting => Object.hasOwn(SETTINGS, key);
const keys = Object.keys(SETTINGS).filter(isSetting);
/** 덱 설정 하나를 부르는 이름. 모르는 설정은 받은 그대로다 */
export const settingName = (key: string): string => isSetting(key) ? SETTINGS[key] : key;
/** 그 이름을 이어 적는다 */
export const settingNames = (settings: readonly DeckSetting[], by: string) => settings.map(settingName).join(by);
const LINES = 5;

/** 버전을 뗀 나머지. 화면에 보이는 것은 이 안에 다 있다 */
const lookOnly = (segment: Segment) => canonical({ ...segment, take: undefined, takes: undefined });
const takesOnly = ({ take, takes }: Segment) => canonical({ take, takes });

const longer = (kept: number[], run: number[]) => (run.length > kept.length ? run : kept);

/** 앞 덱의 번호를 뒤 덱의 차례로 받아, 가장 긴 오름차순 줄에 들지 못한 번호를 고른다 */
function outOfOrder(order: number[]) {
	const runs: number[][] = [];
	for (const at of order) runs.push([...runs.filter((run) => (run.at(-1) ?? at) < at).reduce(longer, []), at]);
	const kept = new Set(runs.reduce(longer, []));
	return new Set(order.filter((at) => !kept.has(at)));
}

/** 구간을 id로 견준다. 앞이 늘거나 줄어 번호만 밀린 구간은 옮긴 것으로 세지 않는다. 앞 덱이 없으면 모두 더한 구간이다 */
export function deckDifference(before: Deck | null, after: Deck): DeckDifference {
	if (!before) return { added: after.segments.map(({ id }) => id), removed: [], changed: [], moved: [], settings: [] };
	const old = new Map(before.segments.map((segment, at) => [segment.id, { at, segment }]));
	const ids = new Set(after.segments.map(({ id }) => id));
	const stayed = after.segments.flatMap((segment) => {
		const from = old.get(segment.id);
		if (!from) return [];
		const look = lookOnly(from.segment) !== lookOnly(segment);
		const takes = takesOnly(from.segment) !== takesOnly(segment);
		return [{ id: segment.id, at: from.at, changed: look || takes, look, takes }];
	});
	const moved = outOfOrder(stayed.map(({ at }) => at));
	const takes = stayed.filter((row) => row.takes).map(({ id, look }) => ({ id, look }));
	return {
		added: after.segments.filter(({ id }) => !old.has(id)).map(({ id }) => id),
		removed: before.segments.filter(({ id }) => !ids.has(id)).map(({ id }) => id),
		changed: stayed.filter((row) => row.changed).map(({ id }) => id),
		moved: stayed.filter(({ at }) => moved.has(at)).map(({ id }) => id),
		// Deck은 구간만 적은 꼴이라 덱의 설정은 이름으로 읽는다
		settings: keys.filter((key) => canonical(Reflect.get(before, key)) !== canonical(Reflect.get(after, key))),
		...(takes.length ? { takes } : {})
	};
}

const isDeck = (raw: unknown): raw is Deck =>
	typeof raw === 'object' && raw !== null && 'segments' in raw && Array.isArray(raw.segments) &&
	raw.segments.every((segment: unknown) => typeof segment === 'object' && segment !== null && 'id' in segment && typeof segment.id === 'string');

/** 이력의 원문은 지금 형식보다 오래됐을 수 있다. 구간의 id까지만 확인하고, 읽을 수 없는 원문이 있으면 견주지 않는다 */
export function textDifference(before: string | null, after: string): DeckDifference | null {
	const decks = [before ?? after, after].map((text): unknown => {
		try {
			return JSON.parse(text);
		} catch {
			return null;
		}
	});
	const [old, now] = decks;
	return isDeck(old) && isDeck(now) ? deckDifference(before === null ? null : old, now) : null;
}

/** 확인 창에 적는 말. 구간 하나에 한 줄이고 다섯 줄 뒤는 수만 센다 */
export function differenceLines(found: DeckDifference, name: (id: string) => string) {
	const moved = new Set(found.moved);
	const changed = new Set(found.changed);
	const looks = new Map(found.takes?.map(({ id, look }) => [id, look]));
	const line = (word: string) => (id: string) => '「' + name(id) + '」 ' + word;
	const words = (id: string) => [
		looks.get(id) === false ? '' : '고침', looks.has(id) ? '버전 바뀜' : '', moved.has(id) ? '옮김' : '',
		looks.get(id) === false ? '보이는 모습은 그대로' : ''
	].filter(Boolean).join(' · ');
	const lines = [
		...found.changed.map((id) => line(words(id))(id)),
		...found.added.map(line('더함')),
		...found.removed.map(line('뺌')),
		...found.moved.filter((id) => !changed.has(id)).map(line('옮김'))
	];
	return {
		lines: lines.slice(0, LINES), more: Math.max(0, lines.length - LINES),
		settings: settingNames(found.settings, ' · ')
	};
}
