// 합치기 창에서 보여 줄 두 모습. 보이는 값만 만들고, 고르거나 저장하는 일은 하지 않는다.
import type { MergePlan, MergeSide } from './conflict-plan.client.ts';
import { deckDifference, settingName } from './deck-difference.wire.ts';
import { canonical } from './edit.values.ts';
import type { DeckJson, LookJson, SegmentJson } from './format.wire.ts';
import type { SceneMetaJson } from './ports.ts';
import { segmentTitle } from './segment-title.wire.ts';
import { labelOf, lookOf, takeLook, usedId } from './takes.client.ts';

type Sides = { before: DeckJson; mine: DeckJson; after: DeckJson };
type Row = { name: string; mine: string; theirs: string };

const labels = new Map(Object.entries({
	title: '제목', body: '본문', text: '글', index: '번호', subtitle: '부제', boxes: '상자', items: '항목',
	notes: '발표자 노트', source: '출처', scene: '장면', sceneVersion: '장면 버전', seed: '시드',
	range: '범위', enter: '전환', beats: '멈춤점', pageFrame: '쪽 번호와 출처 표시', canvas: '화면 비율',
	links: '링크', marks: '글 강조', nth: '차례', bold: '굵게', accent: '강조색',
	to: '대상', segment: '슬라이드', url: '주소', tag: '태그', of: '같은 태그 수',
	adjust: '요소 조정', part: '연결', at: '위치', kind: '종류', dur: '시간(ms)', ease: '움직임',
	auto: '자동 넘김(ms)', font: '글꼴', size: '크기', weight: '굵기', name: '이름', made: '만든 날', pair: '짝', why: '메모'
}));
const text = (value: unknown): string => value === undefined ? '없음' :
	typeof value === 'string' ? (value.trim() ? value : JSON.stringify(value)) :
	typeof value === 'boolean' ? (value ? '켬' : '끔') : JSON.stringify(value);
const entries = (value: unknown) => new Map<string, unknown>(Object.entries(value ?? {}));
const used = (segment: SegmentJson) => segment.takes?.find((take) => take.use);
const meta = (scenes: SceneMetaJson[], scene: string) =>
	scenes.find(({ id }) => id === scene) ?? scenes.find(({ id }) => id === scene.split('@')[0]);

/** 많은 항목이나 긴 글은 처음에는 줄이고, 두 쪽을 한꺼번에 펼쳐서 비교한다. */
export function brief(value: string, full = false) {
	if (full) return value;
	const part = [...value].slice(0, 120).join('').split('\n', 3).join('\n');
	return part.length === value.length ? value : part + '…';
}
const long = (value?: string) => !!value && brief(value) !== value;

/** 한 칸만 고친 긴 목록도 그 자리의 값까지 내려가 견준다. 빠진 칸과 빈 글은 구별한다. */
function compare(rows: Row[], path: string, a: unknown, b: unknown, fields?: SceneMetaJson['fields']) {
	if (a === b) return;
	const table = (item: unknown) => typeof item === 'object' && item !== null;
	if ((table(a) || a === undefined) && (table(b) || b === undefined) &&
		(a === undefined || b === undefined || Array.isArray(a) === Array.isArray(b))) {
		const left = entries(a), right = entries(b);
		const keys = new Set([...left.keys(), ...right.keys()]);
		if (keys.size) {
			for (const key of keys) {
				const field = fields?.[key];
				const label = field && 'label' in field ? field.label : labels.get(key) ?? key;
				const name = Array.isArray(a ?? b) ? path + ' ' + (Number(key) + 1) : path ? path + ' · ' + label : label;
				compare(rows, name, left.get(key), right.get(key));
			}
			return;
		}
	}
	if (canonical(a) !== canonical(b)) rows.push({ name: path, mine: text(a), theirs: text(b) });
}

/** 양쪽 장면이 달라도 각 장면이 선언한 칸 이름과 장면 이름을 쓴다. */
function compareLooks(rows: Row[], path: string, a: LookJson, b: LookJson, scenes: SceneMetaJson[]) {
	const { props: left, ...mine } = lookOf(a), { props: right, ...theirs } = lookOf(b);
	const first = meta(scenes, a.scene), second = meta(scenes, b.scene);
	compare(rows, path, left, right, { ...second?.fields, ...first?.fields });
	const nameA = first?.name ?? mine.scene, nameB = second?.name ?? theirs.scene;
	if (nameA !== nameB) [mine.scene, theirs.scene] = [nameA, nameB];
	compare(rows, path, mine, theirs);
}

/** 버전을 바꿀 때 쓰던 값이 보관 칸으로 옮겨간다. 두 번 나열하지 않고, 쓰지 않는 버전의 수정은 그 이름으로 따로 보인다. */
export function slideDifferences(a: SegmentJson, b: SegmentJson, scenes: SceneMetaJson[]): Row[] {
	const rows: Row[] = [];
	compareLooks(rows, '', a, b, scenes);
	compare(rows, '연결', a.part, b.part);
	compare(rows, '발표 제외', a.skip, b.skip);
	compare(rows, '구역', a.section, b.section);
	const list = (slide: SegmentJson) => slide.takes?.map(({ id }) => id);
	if (canonical(list(a)) !== canonical(list(b))) {
		const names = (slide: SegmentJson, other: SegmentJson) => slide.takes?.map((take) => {
			if (take.use || other.takes?.some(({ id }) => id === take.id)) return take.name;
			// 한쪽에만 있는 버전은 다른 쪽에서 같은 이름을 붙여 놓았을 수도 있다.
			const title = segmentTitle(take, meta(scenes, take.scene));
			return take.name + ' (' + title + ')';
		}).join(' · ') ?? '한 가지';
		const mine = names(a, b), theirs = names(b, a);
		rows.push({ name: '버전 목록', mine, theirs });
		if (mine === theirs) compare(rows, '버전 ID', list(a), list(b));
	}
	for (const take of a.takes ?? []) {
		const peer = b.takes?.find(({ id }) => id === take.id);
		if (!peer) continue;
		const prefix = '버전 「' + take.name + '」';
		compare(rows, prefix, labelOf(take), labelOf(peer));
		if (!take.use || !peer.use) compareLooks(rows, prefix, take.use ? a : take, peer.use ? b : peer, scenes);
		if (!take.use && !peer.use) compare(rows, prefix + ' · 장면 커밋', take.at, peer.at);
	}
	// 이름이 같은 두 버전도 고를 수 있다. 그때만 내부 이름까지 보인다.
	if (usedId(a) !== usedId(b) && used(a)?.name === used(b)?.name) compare(rows, '버전 ID', usedId(a), usedId(b));
	return rows;
}

export function mergeView(plan: MergePlan, { before, mine, after }: Sides, scenes: SceneMetaJson[]) {
	const nameOf = (segment: SegmentJson) => segmentTitle(segment, meta(scenes, segment.scene));
	const title = (id: string) => {
		const at = before.segments.findIndex((row) => row.id === id);
		const found = before.segments[at] ?? [...mine.segments, ...after.segments].find((row) => row.id === id);
		return (at < 0 ? '새 슬라이드' : (at + 1) + '번 슬라이드') + (found ? ' · ' + nameOf(found) : '');
	};
	// 미리보기 전용 두 덱. 버전을 고른 쪽의 원문과 실제 저장할 내용이 다를 수 있다. 사용자의 선택은 여전히 비어 있다.
	const preview = (side: MergeSide) => plan.resolve(new Map(plan.choices.map(({ key }) => [key, side])));
	const decks = { mine: preview('mine'), theirs: preview('theirs') };
	const choices = plan.choices.map((choice) => {
		const slides = choice.ids.map((id) => {
			const a = choice.mine.find((row) => row.id === id), b = choice.theirs.find((row) => row.id === id);
			const old = before.segments.find((row) => row.id === id);
			const left = a ?? old, right = b ?? old;
			const rows = left && right ? slideDifferences(left, right, scenes) : [];
			return { id, title: title(id), mine: a, theirs: b, rows };
		});
		const heading = choice.label ?? (choice.setting ? settingName(choice.setting) :
			slides.length === 1 ? slides[0].title : '함께 바뀌는 슬라이드 ' + slides.length + '장');
		const more = long(heading) || long(choice.mineValue) || long(choice.theirsValue) || slides.length > 2 ||
			slides.some(({ rows, title }) => long(title) || rows.length > 5 || rows.some((row) => long(row.mine) || long(row.theirs)));
		return { key: choice.key, heading, slides, selectionOnly: choice.selectionOnly, mine: choice.mineValue, theirs: choice.theirsValue, more };
	});
	// 이미 양쪽을 담은 구간은 어느 쪽을 고르든 결과가 같다.
	const combined = plan.combined.map((id) => {
		const slide = (decks.mine ?? decks.theirs)?.segments.find((row) => row.id === id);
		const original = before.segments.find((row) => row.id === id);
		const changes: Row[] = [];
		if (original && slide) {
			for (const take of slide.takes ?? []) {
				const old = takeLook(original, take.id);
				if (old) compareLooks(changes, '「' + take.name + '」', old, take.use ? slide : take, scenes);
			}
		}
		const at = (decks.mine ?? decks.theirs)?.segments.findIndex((row) => row.id === id);
		const result = slide && at !== undefined ? (at + 1) + '번 슬라이드 · ' + nameOf(slide) : title(id);
		return { title: result, version: slide && used(slide)?.name, changes: changes.map(({ name, theirs }) => ({ name, value: theirs })) };
	});
	const shown = new Set([...plan.combined, ...plan.choices.flatMap(({ ids }) => ids)]);
	const settings = new Set(plan.choices.map(({ setting }) => setting));
	function preserved(deck: DeckJson) {
		const changes = deckDifference(before, deck);
		for (const key of ['changed', 'added', 'removed', 'moved'] as const) changes[key] = changes[key].filter((id) => !shown.has(id));
		changes.settings = changes.settings.filter((setting) => !settings.has(setting));
		const rows = new Map([...before.segments, ...deck.segments].map((row) => [row.id, row]));
		const list = (ids: string[], action: string) => ids.map((id) => {
			const row = rows.get(id);
			return (row ? '「' + nameOf(row) + '」' : '슬라이드') + ' ' + action;
		});
		return [...list(changes.changed, '고침'), ...list(changes.added, '더함'), ...list(changes.removed, '뺌'),
			...list(changes.moved, '옮김'), ...changes.settings.map((key) => key === 'title' ? '덱 제목 「' + deck.title + '」' : settingName(key))].join(' · ');
	}
	const kept = { mine: preserved(mine), theirs: preserved(after) };
	const more = long(kept.mine) || long(kept.theirs) || combined.length > 3 ||
		combined.some((item) => long(item.title) || item.changes.length > 3 || item.changes.some((change) => long(change.value)));
	return { choices, decks, combined, kept, more };
}
