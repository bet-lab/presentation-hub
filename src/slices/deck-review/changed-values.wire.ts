/** 한 구간의 앞뒤를 견줘 달라진 값을 사람이 읽는 말로 적는다. 칸의 이름은 장면의 선언과 편집기의 것을 쓴다. */

type Table = Readonly<Record<string, unknown>>;
type Field = { kind: string; label?: string; unit?: string | null; item?: Field; tag?: string; cases?: Record<string, Record<string, Field>> };
export type SceneMeta = { id: string; name: string; fields: Record<string, Field> };
type Canvas = { w: number; h: number };
type Beat = { at: number; dur?: number; ease?: string; auto?: number; notes?: string };
export type AdjustItem = {
	at: string; text?: string; tag?: string; of?: number; font?: string; size?: number; weight?: number;
	align?: 'left' | 'center' | 'right'; move?: [number, number]; width?: number; cols?: [number, number]; swap?: true;
};
/** 버전의 이름표다. 쓰지 않는 버전의 내용은 오지 않는다. */
type Take = { id: string; name: string; use?: true };
/** 덱 파일에 적힌 구간이다. 서버가 이미 읽어 확인했다. */
export type ValueSegment = {
	id: string; scene: string; sceneVersion?: number; seed?: number; props: Table; beats: readonly Beat[]; range?: [number, number];
	enter?: { kind: string; dur?: number; ease?: string; [key: string]: unknown }; part?: string; notes?: string; source?: string;
	pageFrame?: boolean; canvas?: Canvas & { fit?: string }; adjust?: readonly AdjustItem[]; take?: string; takes?: readonly Take[];
	section?: string; skip?: true;
	links?: readonly { at: string; text?: string; tag?: string; of?: number; to?: { segment: string } | { url: string } }[];
	marks?: readonly { at: string; text: string; nth?: number; bold?: true; accent?: true }[];
};
type DeckType = { scale?: number; title?: { font?: string; weight?: number }; body?: { font?: string; weight?: number } };
export type ValueDeck = {
	title: string; canvas: Canvas; theme: string; derivedFrom?: string; pageFrame?: boolean; type?: DeckType;
	language?: 'ko' | 'en' | 'mixed'; sections?: { id: string; name: string }[]; runs?: { id: string; name: string; segments: string[] }[];
	footer?: { text?: string; date?: string }; firstPage?: number;
};
type Side = { number: number; segment: ValueSegment };

/** 편집기가 같은 것을 부르는 이름이다. 두 화면이 다르게 부르지 않게 배선이 편집기의 함수를 넘긴다. */
export type EditorNames = {
	title(segment: { scene: string; props: Table }, meta: SceneMeta | undefined): string;
	/** 덧씌운 요소의 이름과 값 */
	element(segment: ValueSegment, scenes: readonly SceneMeta[], item: AdjustItem): { name: string; values: string };
	option(value: string): string;
	entrance(kind: string): string;
	setting(key: string): string;
	ratio(canvas: Canvas): string;
	/** 「16:9로 만든」 */
	madeWith(canvas: Canvas): string;
	letters(type: DeckType | undefined): string;
};
/** 한쪽에 값이 없으면 null이다. */
export type ChangedValue = { label: string; before: string | null; after: string | null };

/** 열쇠를 적은 차례만 다른 값은 같은 글이 된다. */
const canonical = (value: unknown) => JSON.stringify(value, (_, entry: unknown) =>
	entry && typeof entry === 'object' && !Array.isArray(entry)
		? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1))) : entry) ?? '';
/** 비교한 구간과 저장한 표시 모두 칸의 순서가 달라질 수 있다. */
export const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const isTable = (value: unknown): value is Table => typeof value === 'object' && value !== null && !Array.isArray(value);
const percent = (value: number) => Number((value * 100).toFixed(2)) + '%';
const seconds = (ms: number) => ms / 1000 + '초';
const labelOf = (field: Field | undefined): string => field?.label ?? (field?.item ? labelOf(field.item) : '내용');

/** 읽는 말이 같은데 값이 다르면 무엇인가 바뀌었다는 것만은 알린다. */
function row(label: string, a: unknown, b: unknown, before: string, after: string, kind = '값'): ChangedValue[] {
	if (same(a, b)) return [];
	if (before !== after) return [{ label, before: before || null, after: after || null }];
	const [old, made] = ['이전 ' + kind, '새 ' + kind];
	return [{ label, before: [before, old].filter(Boolean).join(' · '), after: [after, made].filter(Boolean).join(' · ') }];
}

type Row = { now: Side | null; next: Side | null; moved: boolean; both: boolean; causes: readonly string[] };

/** 까닭에 없는 차이는 라이브에서 고친 것이라 승인해도 그대로 남는다. 양쪽에서 고친 구간에는 어느 쪽을 쓸지 정하도록 모두 적는다. */
export function changedValues({ now, next, moved, both, causes }: Row, scenes: readonly SceneMeta[], names: EditorNames): ChangedValue[] {
	if (!now || !next) return [];
	const [a, b] = [now.segment, next.segment];
	const metaOf = (id: string) => scenes.find((scene) => scene.id === id);
	const scene = (id: string) => metaOf(id)?.name ?? id;
	const [old, made] = [metaOf(a.scene)?.fields, metaOf(b.scene)?.fields];
	const tell = (cause: string, found: () => ChangedValue[]) => both || causes.includes(cause) ? found() : [];
	return [
		...tell('scene', () => [
			...row('모양', a.scene, b.scene, scene(a.scene), scene(b.scene)),
			...(a.scene === b.scene ? row('컴포넌트 버전', a.sceneVersion, b.sceneVersion, String(a.sceneVersion ?? ''), String(b.sceneVersion ?? '')) : []),
			...row('무작위 값', a.seed, b.seed, String(a.seed ?? ''), String(b.seed ?? ''))
		]),
		// 장면을 바꾸면 앞 장면에만 있던 칸도 뺀 값으로 나온다.
		...tell('props', () => tableValues('', { ...made, ...old, ...made }, a.props, b.props, names)),
		...tell('adjust', () => elementValues(a, b, scenes, names)),
		...tell('canvas', () => fitValues(a, b, names)),
		...(moved ? row('순서', now.number, next.number, now.number + '번째', next.number + '번째') : []),
		...tell('enter', () => enterValues(a, b, names)),
		...tell('beats', () => beatValues(a, b)),
		...tell('source', () => row('출처', a.source, b.source, a.source ?? '', b.source ?? '')),
		...tell('pageFrame', () => row('쪽 번호와 출처', a.pageFrame, b.pageFrame, frame(a), frame(b))),
		...tell('skip', () => row('발표 제외', a.skip, b.skip, a.skip ? '제외' : '포함', b.skip ? '제외' : '포함')),
		...tell('section', () => row('구역', a.section, b.section, a.section ?? '', b.section ?? '')),
		...tell('links', () => row('링크', a.links, b.links, linksOf(a), linksOf(b))),
		...tell('marks', () => row('글 강조', a.marks, b.marks, marksOf(a), marksOf(b))),
		...tell('notes', () => noteValues(a, b)),
		...tell('takes', () => takeValues(a, b, causes.includes('takes')))
	];
}

const linksOf = ({ links = [] }: ValueSegment) => links.map(({ at, text, to }) =>
	(text ?? at) + ' → ' + (!to ? '대상 없음' : 'url' in to ? to.url : '슬라이드 ' + to.segment)).join('\n');
const marksOf = ({ marks = [] }: ValueSegment) => marks.map(({ text, nth, bold, accent }) =>
	['「' + text + '」', nth && nth + '번째', bold && '굵게', accent && '강조색'].filter(Boolean).join(' · ')).join('\n');

const frame = ({ pageFrame }: ValueSegment) => pageFrame === false ? '이 슬라이드만 끔' : '덱 설정을 따름';

function word(field: Field | undefined, value: unknown, names: EditorNames): string {
	if (value === undefined || value === null || value === '') return '';
	if (typeof value === 'boolean') return value ? '켜짐' : '꺼짐';
	if (Array.isArray(value)) return value.map((item: unknown) => word(field?.item, item, names)).filter(Boolean).join(', ');
	if (isTable(value)) {
		const inner = field?.cases?.[String(value[field.tag ?? ''])];
		return Object.entries(value).filter(([key]) => key !== field?.tag).map(([key, item]) => word(inner?.[key], item, names)).filter(Boolean).join(' · ');
	}
	const text = String(value);
	if (field?.kind === 'media' || text.startsWith('media:')) return '그림·영상';
	if (field?.kind === 'beat') return value === 0 ? '첫 장면' : Number(value) + 1 + '번째 장면';
	if (field?.kind === 'color' || field?.kind === 'select') return names.option(text);
	return field?.unit ? text + (field.unit === '%' ? '' : ' ') + field.unit : text;
}

/** 목록은 같은 줄을 맞춘 뒤 남은 줄만, 상자는 달라진 칸까지 내려가 적는다. */
function fieldValues(label: string, field: Field | undefined, a: unknown, b: unknown, names: EditorNames): ChangedValue[] {
	if (same(a, b)) return [];
	if (Array.isArray(a) && Array.isArray(b)) {
		return paired(a, b).flatMap(([from, to]) => {
			const place = label + ' ' + ((to ?? from ?? 0) + 1);
			return fieldValues(place, field?.item, from === null ? undefined : a[from], to === null ? undefined : b[to], names);
		});
	}
	if (field?.tag !== undefined && isTable(a) && isTable(b) && a[field.tag] === b[field.tag]) {
		return tableValues(label, field.cases?.[String(a[field.tag])] ?? {}, a, b, names);
	}
	const [before, after] = [word(field, a, names), word(field, b, names)];
	if (before !== '그림·영상' || after !== '그림·영상') return row(label, a, b, before, after);
	return [{ label, before: '이전 파일', after: '새 파일' }];
}

/** 장면이 선언한 차례로 적고, 선언에 없는 칸은 뒤에 둔다. */
function tableValues(place: string, fields: Record<string, Field>, a: Table, b: Table, names: EditorNames) {
	return [...new Set([...Object.keys(fields), ...Object.keys(a), ...Object.keys(b)])].flatMap((key) =>
		fieldValues([place, labelOf(fields[key])].filter(Boolean).join(' · '), fields[key], a[key], b[key], names));
}

/** 가장 긴 같은 줄기를 빼고, 그 사이에 남은 앞뒤 줄을 차례대로 짝짓는다. 짝이 없으면 null이다. */
function paired(a: readonly unknown[], b: readonly unknown[]): [number | null, number | null][] {
	const [left, right] = [a.map(canonical), b.map(canonical)];
	const longest = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
	for (let i = a.length - 1; i >= 0; i--) {
		for (let j = b.length - 1; j >= 0; j--) {
			longest[i][j] = left[i] === right[j] ? longest[i + 1][j + 1] + 1 : Math.max(longest[i + 1][j], longest[i][j + 1]);
		}
	}
	const pairs: [number | null, number | null][] = [];
	let old: number[] = [];
	let made: number[] = [];
	const flush = () => {
		for (let n = 0; n < Math.max(old.length, made.length); n++) pairs.push([old[n] ?? null, made[n] ?? null]);
		[old, made] = [[], []];
	};
	for (let i = 0, j = 0; i < a.length || j < b.length;) {
		if (i < a.length && j < b.length && left[i] === right[j]) {
			flush();
			i++;
			j++;
		} else if (j >= b.length || (i < a.length && longest[i + 1][j] >= longest[i][j + 1])) old.push(i++);
		else made.push(j++);
	}
	flush();
	return pairs;
}

/** 편집기는 빈칸을 줄이고 앞 80자만 적어 둔다. 여러 줄 글이면 한 줄만 적기도 한다. */
const noted = (text: string) =>
	[...text.replace(/[\u00AD\u200B-\u200D\u2060]+/g, '').replace(/\s+/g, ' ').trim()].slice(0, 80).join('').trimEnd();
/** 칸의 자리에 적어 둔 글이 그대로 있는지. 자식 차례로 적은 자리는 어느 칸인지 알 수 없다. */
function stays({ at, text }: AdjustItem, props: Table): boolean {
	if (!at.startsWith('/')) return false;
	const value = at.slice(1).split('/').map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'))
		.reduce<unknown>((inner, key) => typeof inner === 'object' && inner !== null ? Reflect.get(inner, key) : undefined, props);
	return typeof value === 'string' && [value, ...value.split('\n')].some((line) => noted(line) === text);
}

/**
 * 목록의 줄이 밀리면 자리가 따라 바뀐다. 자리가 같은 것을 먼저, 나머지는 적어 둔 글과 태그로 짝짓는다. 앞의 칸에 그 글이 그대로 있으면
 * 밀린 것이 아니라 같은 글의 다른 칸에 옮겨 단 것이다.
 */
function elementValues(a: ValueSegment, b: ValueSegment, scenes: readonly SceneMeta[], names: EditorNames): ChangedValue[] {
	const rest = [...a.adjust ?? []];
	const take = (found: (item: AdjustItem) => boolean) => {
		const at = rest.findIndex(found);
		return at < 0 ? undefined : rest.splice(at, 1)[0];
	};
	const after = (b.adjust ?? []).map((item) => ({
		item, from: take((old) => old.at === item.at && old.of === item.of && (old.text === item.text || (b.adjust ?? []).every(({ text }) => text !== old.text)))
	}));
	const pairs = after.map(({ item, from }): [AdjustItem | undefined, AdjustItem | undefined] =>
		[from ?? take((old) => old.text !== undefined && old.text === item.text && old.tag === item.tag && !stays(old, b.props)), item]);
	return [...pairs, ...rest.map((item): [AdjustItem, undefined] => [item, undefined])].flatMap(([old, made]) => {
		const [before, now] = [old && names.element(a, scenes, old), made && names.element(b, scenes, made)];
		const label = now?.name ?? before?.name ?? '';
		return before?.values === now?.values ? [] : [{ label, before: before?.values ?? '손대지 않음', after: now?.values ?? '손대지 않음' }];
	});
}

function fitValues({ canvas: a }: ValueSegment, { canvas: b }: ValueSegment, names: EditorNames) {
	const fit = (canvas: ValueSegment['canvas']) =>
		!canvas ? '덱의 비율' : canvas.fit === 'redraw' ? '덱의 비율로 다시 그리기' : names.madeWith(canvas) + ' 모양 그대로';
	return row('화면 맞춤', a, b, fit(a), fit(b));
}

function enterValues(a: ValueSegment, b: ValueSegment, names: EditorNames) {
	const enter = ({ enter }: ValueSegment) => !enter ? names.entrance('cut')
		: [names.entrance(enter.kind), enter.dur === undefined ? '' : seconds(enter.dur), enter.ease].filter(Boolean).join(' · ');
	const part = ({ part }: ValueSegment) => part === undefined ? '' : '같은 그림에서 이어짐';
	return [...row('들어오는 전환', a.enter ?? { kind: 'cut' }, b.enter ?? { kind: 'cut' }, enter(a), enter(b), '설정'), ...row('이어진 슬라이드', a.part, b.part, part(a), part(b))];
}

/** 멈춤점은 진행도가 같은 것끼리 견준다. 수가 그대로면 차례로 견줘 옮긴 것까지 맞춘다. */
function beatPairs(a: ValueSegment, b: ValueSegment) {
	return b.beats.flatMap((beat, index) => {
		const old = a.beats.length === b.beats.length ? a.beats[index] : a.beats.find(({ at }) => at === beat.at);
		return old ? [{ label: index + 2 + '번째 장면', old, beat }] : [];
	});
}

function beatValues(a: ValueSegment, b: ValueSegment) {
	const range = ({ range: [from, to] = [0, 1] }: ValueSegment) => percent(from) + '–' + percent(to);
	const places = ({ beats }: ValueSegment) => beats.length ? beats.length + '개 · ' + beats.map(({ at }) => percent(at)).join(', ') : '없음';
	const timing = ({ dur, ease, auto }: Beat) => [
		dur === undefined ? '' : '이동 ' + seconds(dur), ease ? '이징 ' + ease : '', auto === undefined ? '' : '자동 넘김 ' + seconds(auto)
	].filter(Boolean).join(' · ') || '기본값';
	const at = ({ beats }: ValueSegment) => beats.map((beat) => beat.at);
	return [
		...row('슬라이드 범위', a.range, b.range, range(a), range(b)), ...row('멈춤 지점', at(a), at(b), places(a), places(b)),
		...beatPairs(a, b).flatMap(({ label, old, beat }) => row(label, timing(old), timing(beat), timing(old), timing(beat)))
	];
}

function noteValues(a: ValueSegment, b: ValueSegment) {
	const pairs = beatPairs(a, b);
	const note = (label: string, before = '', after = '') => row(label, before, after, before, after);
	const placed = a.beats.length === b.beats.length ? pairs : pairs.filter(({ old, beat }) => old.notes !== beat.notes);
	const lost = a.beats.filter((beat) => beat.notes && !pairs.some(({ old }) => old === beat));
	const added = b.beats.flatMap((beat, index) => beat.notes && !pairs.some((pair) => pair.beat === beat) ? [{ label: index + 2 + '번째 장면', beat }] : []);
	return [
		...note('슬라이드 노트', a.notes, b.notes), ...placed.flatMap(({ label, old, beat }) => note(label + ' 노트', old.notes, beat.notes)),
		...added.flatMap(({ label, beat }) => note(label + ' 노트', '', beat.notes)), ...lost.flatMap(({ notes }) => note('뺀 장면의 노트', notes, ''))
	];
}

/** 이름표가 그대로인데 까닭이 버전이면 쓰지 않는 버전의 내용이 달라진 것이다. 양쪽에 목록이 없으면 하나만 남긴 버전이 서로 다른 것이다. */
function takeValues({ takes: a = [] }: ValueSegment, { takes: b = [] }: ValueSegment, edited: boolean): ChangedValue[] {
	const used = (takes: readonly Take[]) => takes.find(({ use }) => use);
	const names = (takes: readonly Take[]) => takes.map(({ name }) => name).join(', ');
	const found = [
		...row('쓰는 버전', used(a)?.id, used(b)?.id, used(a)?.name ?? '', used(b)?.name ?? '', '버전'), ...row('버전', names(a), names(b), names(a), names(b))
	];
	if (found.length || !edited) return found;
	return [a.length ? { label: '쓰지 않는 버전', before: '이전 내용', after: '새 내용' } : { label: '쓰는 버전', before: '이전 버전', after: '새 버전' }];
}

/** settings는 서버가 달라졌다고 한 덱 설정이다. */
export function deckValues(
	now: ValueDeck, next: ValueDeck, settings: readonly string[], names: EditorNames, themeName: (id: string) => string
): ChangedValue[] {
	const show: Record<string, (deck: ValueDeck) => string> = {
		title: ({ title }) => title, canvas: ({ canvas }) => names.ratio(canvas), theme: ({ theme }) => themeName(theme),
		derivedFrom: ({ derivedFrom = '' }) => derivedFrom, pageFrame: ({ pageFrame }) => pageFrame ? '켜짐' : '꺼짐',
		type: ({ type }) => names.letters(type),
		language: ({ language }) => language ? { ko: '한국어', en: '영어', mixed: '혼합' }[language] : '',
		sections: ({ sections }) => sections?.map(({ name }) => name).join(', ') ?? '',
		runs: ({ runs }) => runs?.map(({ name }) => name).join(', ') ?? '',
		footer: ({ footer }) => [footer?.text, footer?.date].filter(Boolean).join(' · '),
		firstPage: ({ firstPage }) => String(firstPage ?? '')
	} satisfies Record<keyof ValueDeck, (deck: ValueDeck) => string>;
	return settings.flatMap((key) => {
		const text = show[key] ?? (() => '');
		return row(names.setting(key), Reflect.get(now, key), Reflect.get(next, key), text(now), text(next));
	});
}

type Marked = [before: string, changed: string, after: string];
/** 앞뒤로 같은 낱말을 뺀 가운데만 달라진 곳으로 표시한다. */
export function wordMarks(before: string | null, after: string | null): { before: Marked; after: Marked } {
	if (!before || !after) return { before: [before ?? '', '', ''], after: [after ?? '', '', ''] };
	const [a, b] = [before.split(/(?<=\s)/), after.split(/(?<=\s)/)];
	let head = 0;
	while (head < a.length && head < b.length && a[head] === b[head]) head++;
	let tail = 0;
	while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
	const cut = (words: string[]): Marked => {
		const middle = words.slice(head, words.length - tail).join('');
		const kept = middle.trimEnd();
		return [words.slice(0, head).join(''), kept, middle.slice(kept.length) + words.slice(words.length - tail).join('')];
	};
	return { before: cut(a), after: cut(b) };
}
