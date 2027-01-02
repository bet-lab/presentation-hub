// 구간 하나가 갖는 여러 모습(테이크)을 다룬다. 화면에서는 「버전」이라고 부른다. 쓰는 버전의 모습은 구간 자신이 갖고 takes 에는 그 자리만
// 남으므로, 테이크를 모르는 코드는 지금 쓰는 모습만 본다. 모두 순수 함수이고 받은 값을 바꾸지 않는다. 화면·명령·서버가 함께 쓴다.
import { UNSUPPORTED } from './deck.wire.ts';
import type { DeckJson, KeptTakeJson, LookJson, SegmentJson, TakeJson, TakeLabelJson } from './format.wire.ts';

/** 장면 코드가 바뀌어도 남겨 둔 버전을 그때의 코드로 그리는 데 쓴다 */
export type TakeCode = {
	/** 그 모습을 지금 세대에서 그릴 장면 이름. 그릴 수 없으면 null 이다 */
	sceneOf(look: { scene: string; at?: string }): string | null;
	/** 지금 세대의 장면 코드와 내용이 같은 커밋. 커밋하지 않은 변경이 있으면 null 이다 */
	commit: string | null;
};

/** gone 은 그 구간이나 버전이 없다는 뜻이고, undrawable 은 그 버전의 장면을 지금 그릴 수 없다는 뜻이다 */
export type TakeRefusal = { refused: 'gone' | 'undrawable'; segment: string };
/** 구간의 버전 하나 */
export type TakeAt = { segment: string; take: string };
export type TakePartner = { segment: string; take: string; index: number };

/** 그 커밋의 장면 코드로 그리는 이름(`<장면>@<커밋>`)인지 */
export const isPinned = (scene: string): boolean => scene.includes('@');

/** 적지 않은 선택 열쇠는 undefined 로도 두지 않는다 */
export function written<T extends object>(value: T): T {
	const copy = { ...value };
	for (const key in copy) if (copy[key] === undefined) delete copy[key];
	return copy;
}

/** 구간이나 버전에서 버전마다 다른 것만 뽑는다. 구간의 id·part·section·skip·take·takes 와 버전의 이름표·at 은 모습이 아니다 */
export function lookOf(from: LookJson): LookJson {
	const { scene, sceneVersion, seed, props, range, beats, enter, notes, source, pageFrame, canvas, adjust, links, marks } = from;
	return written({
		scene, sceneVersion, seed, props, range, beats, enter, notes, source, pageFrame, canvas, adjust, links, marks
	} satisfies { [K in keyof Required<LookJson>]: LookJson[K] });
}

export const labelOf = ({ id, name, made, why, pair }: TakeJson): TakeLabelJson => written({ id, name, made, why, pair });

/** 그 버전의 모습. 쓰는 버전이면 구간 자신의 것이다. 그런 버전이 없으면 null 이다 */
export function takeLook(segment: SegmentJson, id: string): LookJson | null {
	const take = segment.takes?.find((row) => row.id === id);
	if (!take) return null;
	return lookOf(take.use ? segment : take);
}

/** 쓰지 않는 버전의 수. 구간을 덱 밖으로 옮기거나 지우면 이만큼이 함께 사라진다 */
export const keptCount = (segments: readonly { takes?: readonly unknown[] }[]): number =>
	segments.reduce((sum, { takes }) => sum + (takes ? takes.length - 1 : 0), 0);

/** 이 버전과 짝이라 함께 쓰는 다른 구간의 버전 */
export function partnersOf(segments: readonly SegmentJson[], segment: string, id: string): TakePartner[] {
	const pair = segments.find((row) => row.id === segment)?.takes?.find((take) => take.id === id)?.pair;
	if (pair === undefined) return [];
	return segments.flatMap((row, index) => {
		const take = row.id === segment ? undefined : row.takes?.find((other) => other.pair === pair);
		return take ? [{ segment: row.id, take: take.id, index }] : [];
	});
}

/** 물러나는 모습에 그때의 장면 코드를 적어 둔다. 장면 이름이 이미 커밋에 묶였으면 적을 것이 없다 */
export const kept = (label: TakeLabelJson, look: LookJson, commit: string | null): KeptTakeJson => {
	const { scene, ...rest } = look;
	return { ...label, scene, ...(commit === null || isPinned(scene) ? {} : { at: commit }), ...rest };
};

/** 구간 하나에서 쓰는 버전을 바꾼다. 앞에 쓰던 것은 고친 채로 제자리에 남는다. 이미 쓰는 버전이면 그대로다 */
function useTake(segment: SegmentJson, id: string, code: TakeCode): SegmentJson | TakeRefusal {
	const { takes, part, section } = segment;
	const wanted = takes?.find((take) => take.id === id);
	if (!takes || !wanted) return { refused: 'gone', segment: segment.id };
	if (wanted.use) return segment;
	const scene = code.sceneOf(wanted.at === undefined ? { scene: wanted.scene } : { scene: wanted.scene, at: wanted.at });
	if (scene === null) return { refused: 'undrawable', segment: segment.id };
	return written({
		id: segment.id, ...lookOf(wanted), scene, part, section, skip: segment.skip,
		takes: takes.map((take): TakeJson => {
			if (take.id === id) return { ...labelOf(take), use: true };
			return take.use ? kept(labelOf(take), lookOf(segment), code.commit) : take;
		})
	});
}

/** 쓰는 버전을 짝까지 함께 바꾼다. 하나라도 바꿀 수 없으면 아무것도 바꾸지 않고 까닭을 준다 */
export const useTakes = (segments: readonly SegmentJson[], segment: string, take: string, code: TakeCode): SegmentJson[] | TakeRefusal =>
	useAll(segments, [{ segment, take }], code);

/** 구간마다 쓸 버전을 한꺼번에 정한다. 짝 때문에 두 버전을 써야 하는 구간은 적은 것이 짝보다 앞서고, 짝끼리는 뒤에 적은 것을 따른다 */
function useAll(segments: readonly SegmentJson[], asked: readonly TakeAt[], code: TakeCode): SegmentJson[] | TakeRefusal {
	const lost = asked.find(({ segment }) => !segments.some(({ id }) => id === segment));
	if (lost) return { refused: 'gone', segment: lost.segment };
	const wanted = new Map([...asked.flatMap(({ segment, take }) => partnersOf(segments, segment, take)), ...asked].map(({ segment, take }) => [segment, take]));
	const next: SegmentJson[] = [];
	for (const row of segments) {
		const take = wanted.get(row.id);
		const changed = take === undefined ? row : useTake(row, take, code);
		if ('refused' in changed) return changed;
		next.push(changed);
	}
	return next;
}

/** 붙여 준 이름. 사람이 지은 이름과 가른다 */
const NUMBERED = /^버전 (\d+)$/;

/**
 * 지금 쓰는 버전의 id. 버전 목록이 없는 구간의 모습도 버전 하나이고, 따로 적지 않았으면 구간의 id 를 쓴다. 갈라진 실험이 고친 것이 어느
 * 버전의 것인지를 합칠 때 이 id 로 가린다
 */
export const usedId = ({ id, take, takes }: SegmentJson): string => takes?.find(({ use }) => use)?.id ?? take ?? id;

/** 목록이 없던 구간이면 지금 모습 하나를 「버전 1」로 본 목록 */
export const takesOf = (segment: SegmentJson, made: string): TakeJson[] => segment.takes ?? [{ id: usedId(segment), name: '버전 1', made, use: true }];

/** 목록을 끼운다. 하나만 남으면 목록 대신 그 버전의 id 를 적는다. 구간의 id 와 같으면 적을 것이 없다 */
export const withTakes = (segment: SegmentJson, takes: TakeJson[]): SegmentJson => {
	const [only, ...others] = takes;
	const alone = only !== undefined && !others.length;
	return written({ ...segment, take: alone && only.id !== segment.id ? only.id : undefined, takes: alone ? undefined : takes });
};

/** 새로 더하는 버전의 이름. 앞의 번호를 다시 쓰지 않는다 */
const nextName = (takes: readonly TakeJson[]): string =>
	`버전 ${Math.max(takes.length, ...takes.map(({ name }) => Number(NUMBERED.exec(name)?.[1] ?? 0))) + 1}`;

/**
 * 지금 모습을 남기고 이어서 고친다. 이름·메모·짝은 남긴 쪽을 따라가고, 이어서 고치는 버전은 그 바로 뒤에서 다음 번호를 받는다. 버전이 없던
 * 구간이면 남긴 것이 「버전 1」이다. id 는 반대로 이어서 고치는 쪽이 갖고 남긴 쪽이 새로 받는다(copy). 그래야 같은 구간을 고치던 실험을
 * 합칠 때 고친 것이 남긴 모습이 아니라 이어진 버전에 들어간다. 이어진 구간(part)이거나 id 가 겹치면 null 이다
 */
export function keepTake(segment: SegmentJson, copy: string, made: string, commit: string | null): SegmentJson | null {
	const before = takesOf(segment, made);
	if (segment.part !== undefined || before.some((take) => take.id === copy)) return null;
	return withTakes(segment, before.flatMap((take): TakeJson[] => take.use
		? [kept({ ...labelOf(take), id: copy }, lookOf(segment), commit), { id: take.id, name: nextName(before), made, use: true }] : [take]));
}

/**
 * 다른 데서 가져온 모습을 쓰지 않는 버전으로 맨 뒤에 더한다. 쓰는 버전은 그대로다. commit 은 그 모습의 장면 코드가 있던 커밋이다.
 * 버전이 없던 구간이면 지금 모습이 today 에 만든 「버전 1」이 된다. 이어진 구간(part)이거나 id 가 겹치면 null 이다
 */
export function addTake(
	segment: SegmentJson, look: LookJson, added: { id: string; made: string; commit: string }, today: string
): SegmentJson | null {
	const before = takesOf(segment, today);
	if (segment.part !== undefined || before.some((take) => take.id === added.id)) return null;
	const { id, made, commit } = added;
	return withTakes(segment, [...before, kept({ id, name: nextName(before), made }, lookOf(look), commit)]);
}

/** 이름과 메모를 바꾼다. 빈 이름은 바꾸지 않은 것으로 보고, 빈 메모는 열쇠를 지운다. 줄을 바꾼 이름은 한 줄로 잇는다. 그런 버전이 없으면 null 이다 */
export function labelTake(segment: SegmentJson, id: string, label: { name?: string; why?: string }): SegmentJson | null {
	const { takes } = segment;
	if (!takes?.some((take) => take.id === id)) return null;
	const name = label.name?.replace(/[\n\r\u2028\u2029]+/g, ' ').trim();
	const why = label.why?.trim();
	return {
		...segment,
		takes: takes.map((take) => take.id === id
			? written({ ...take, name: name || take.name, why: why === undefined ? take.why : why || undefined }) : take)
	};
}

export type RemovalRefusal = TakeRefusal | { refused: 'in-use'; segment: string };

/** 지울 버전을 짝에서 뺀 덱. 남는 버전끼리만 함께 바뀐다 */
export const unpaired = (segments: readonly SegmentJson[], gone: readonly TakeAt[]): SegmentJson[] => segments.map((segment) => {
	const mine = gone.filter((row) => row.segment === segment.id).map(({ take }) => take);
	return mine.length && segment.takes ? {
		...segment, takes: segment.takes.map((take): TakeJson => mine.includes(take.id) ? written({ ...take, pair: undefined }) : take)
	} : segment;
});

/**
 * 버전들을 한꺼번에 지운다. next는 쓰는 버전을 지우는 구간에서 대신 쓸 버전이고, 짝까지 함께 바꾼다. 지울 버전의 짝은 먼저 풀리므로 바꾸기는
 * 남는 버전끼리만 본다. 구간에 하나만 남으면 목록이 없는 구간으로 돌아간다. 쓰는 버전을 지우는데 대신 쓸 것이 없거나 바꿀 수 없으면
 * 아무것도 지우지 않고 까닭을 준다
 */
export function removeTakes(
	segments: readonly SegmentJson[], gone: readonly TakeAt[], next: readonly TakeAt[], code: TakeCode
): SegmentJson[] | RemovalRefusal {
	const doomed = (segment: string, take: string) => gone.some((row) => row.segment === segment && row.take === take);
	const lost = gone.find(({ segment, take }) => !segments.some(({ id, takes }) => id === segment && takes?.some((row) => row.id === take)));
	if (lost) return { refused: 'gone', segment: lost.segment };
	const rows = useAll(unpaired(segments, gone), next, code);
	if ('refused' in rows) return rows;
	const done: SegmentJson[] = [];
	for (const row of rows) {
		const left = row.takes?.filter(({ id }) => !doomed(row.id, id));
		if (!left || left.length === row.takes?.length) done.push(row);
		else if (!left.some(({ use }) => use)) return { refused: 'in-use', segment: row.id };
		else done.push(withTakes(row, left));
	}
	return done;
}

/** 발표·발표자 보기·PDF·오프라인 파일처럼 밖으로 나가는 덱. 쓰지 않는 버전의 글과 노트를 남기지 않는다 */
export function withoutTakes(deck: DeckJson): DeckJson {
	const plain = ({ take, takes }: SegmentJson) => take === undefined && !takes;
	if (deck.segments.every(plain)) return deck;
	return { ...deck, segments: deck.segments.map((row) => (plain(row) ? row : written({ ...row, take: undefined, takes: undefined }))) };
}

/** 그 버전을 짝과 함께 끼운 덱. 저장하지 않고 그려서 견줄 때 쓰므로 나머지 버전은 뗀다 */
export function deckWithTake(deck: DeckJson, segment: string, take: string, code: TakeCode): DeckJson | TakeRefusal {
	const segments = useTakes(deck.segments, segment, take, code);
	return 'refused' in segments ? segments : withoutTakes({ ...deck, segments });
}

type Issue = { rule: string; path: string; message: string };
type Opened = { ok: true; deck: DeckJson; warnings: Issue[] } | { ok: false; errors: Issue[]; unsupported?: true };

const takePlace = (path: string): string | undefined => /^\/segments\/\d+\/takes(?:\/\d+)?(?=\/|$)/.exec(path)?.[0];

/** 그려서 검사할 덱. 쓰는 버전만 두되, 쓰지 않는 버전에서 찾은 잘못과 경고도 고칠 수 있게 그대로 알린다 */
export const openedToCheck = (opened: Opened): Opened => opened.ok ? { ...opened, deck: withoutTakes(opened.deck) } : opened;

/**
 * 덱을 연 결과에서 쓰지 않는 버전을 뗀다. 그 버전에서 찾은 경고는 빼고, 그 버전 때문에 덱을 열지 못했으면 자리만 알린다(장면 이름이나
 * 칸 이름을 옮기지 않는다)
 */
export function openedWithoutTakes(opened: Opened): Opened {
	if (opened.ok) {
		return { ok: true, deck: withoutTakes(opened.deck), warnings: opened.warnings.filter(({ path }) => takePlace(path) === undefined) };
	}
	const errors = new Map(opened.errors.map((error, index): [string, Issue] => {
		const path = takePlace(error.path);
		return path === undefined ? [String(index), error] : [path, {
			rule: error.rule, path, message: opened.unsupported ? UNSUPPORTED : '쓰지 않는 버전에 잘못이 있어 덱을 열지 못한다. hub deck check 로 까닭을 보고 고친다'
		}];
	}));
	return { ok: false, errors: [...errors.values()] };
}
