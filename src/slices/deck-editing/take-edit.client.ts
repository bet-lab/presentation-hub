/** 버전을 바꾸고 남기고 적고 지우는 연산이다. 결과가 덱으로 맞는지는 부르는 쪽이 덱을 읽는 검사로 본다. */
import type { DeckIssueJson } from './deck.wire.ts';
import type { DeckJson, SegmentJson } from './format.wire.ts';
import { mergedRuns, mergeSegments, splitTake, type MergeRefusal, type SplitRefusal } from './take-merge.client.ts';
import { keepTake, labelTake, removeTakes, useTakes, type RemovalRefusal, type TakeAt, type TakeCode } from './takes.client.ts';

/** drawn은 새로 쓸 버전과 짝이 적은 이름(`장면`이나 `장면@커밋`)마다 지금 세대에서 그릴 장면 이름이다. 없는 것은 지금 그릴 수 없다 */
type Drawing = { drawn: Readonly<Record<string, string>>; commit: string | null };
export type TakeEditJson =
	| ({ kind: 'useTake'; id: string; take: string } & Drawing)
	/** 지금 모습을 id가 kept인 버전으로 남기고, 쓰던 버전을 이어서 고친다 */
	| { kind: 'keepTake'; id: string; kept: string; made: string; commit: string | null }
	| { kind: 'labelTake'; id: string; take: string; name?: string; why?: string }
	/** 고른 버전을 한꺼번에 삭제한다. next는 쓰는 버전을 삭제하는 슬라이드에서 대신 쓸 버전이다 */
	| ({ kind: 'removeTake'; gone: TakeAt[]; next: TakeAt[] } & Drawing);
/** 구간의 수를 바꾸는 버전 연산 */
export type TakeMoveJson =
	/** ids의 구간을 id 구간의 버전으로 합친다. ids에 id가 들어 있어도 된다. made는 오늘이다 */
	| { kind: 'mergeTakes'; id: string; ids: string[]; made: string; commit: string | null }
	/** 쓰지 않는 버전을 바로 뒤의 새 구간으로 꺼낸다. drawn은 useTake의 것과 같다 */
	| { kind: 'splitTake'; id: string; take: string; newId: string; drawn: Readonly<Record<string, string>> };
type Failure = { ok: false; errors: DeckIssueJson[] };

/** 장면을 적은 그대로의 이름. drawn의 열쇠다 */
export const writtenScene = ({ scene, at }: { scene: string; at?: string }): string => at === undefined ? scene : `${scene}@${at}`;

const refuse = (rule: string, path: string, message: string): Failure => ({ ok: false, errors: [{ rule, path, message }] });
const gone = () => refuse('take-not-found', '/take', '그 버전이 없습니다. 이미 삭제했거나 덱이 바뀌었습니다.');

function changed(segment: SegmentJson, op: Extract<TakeEditJson, { kind: 'keepTake' | 'labelTake' }>): SegmentJson | Failure {
	if (op.kind === 'labelTake') return labelTake(segment, op.take, op) ?? gone();
	if (segment.part !== undefined) return refuse('take-linked', '/id', '이어진 슬라이드에는 버전을 남길 수 없습니다. 먼저 연결을 끊으세요.');
	return keepTake(segment, op.kept, op.made, op.commit) ?? refuse('take-repeated', '/kept', '새 버전의 id가 이미 있습니다. 다시 시도하세요.');
}

/** 받은 덱을 고치지 않고 새 덱을 준다 */
export function applyTakeEdit(deck: DeckJson, op: TakeEditJson): { ok: true; deck: DeckJson } | Failure {
	const { segments } = deck;
	const done = (next: SegmentJson[] | RemovalRefusal, asked: readonly TakeAt[]): { ok: true; deck: DeckJson } | Failure => {
		if (!('refused' in next)) return { ok: true, deck: { ...deck, segments: next } };
		if (next.refused === 'gone') return gone();
		const number = segments.findIndex(({ id }) => id === next.segment) + 1;
		if (next.refused === 'in-use') return refuse('take-in-use', '/gone', `${number}번이 쓰고 있는 버전은 대신 쓸 버전을 정해야 삭제할 수 있습니다.`);
		const own = asked.some(({ segment }) => segment === next.segment);
		return refuse('take-undrawable', '/take', `${!own ? `함께 바뀌는 ${number}번` : asked.length > 1 ? `${number}번` : '그 버전'}을 지금 그릴 수 없어 바꾸지 않았습니다.`);
	};
	const code = ({ drawn, commit }: Drawing): TakeCode => {
		const names = new Map(Object.entries(drawn));
		return { sceneOf: (look) => names.get(writtenScene(look)) ?? null, commit };
	};
	if (op.kind === 'removeTake') return done(removeTakes(segments, op.gone, op.next, code(op)), op.next);
	const at = segments.findIndex(({ id }) => id === op.id);
	if (at < 0) return refuse('segment-not-found', '/id', `슬라이드를 찾을 수 없다. ${op.id}`);
	if (op.kind === 'useTake') return done(useTakes(segments, op.id, op.take, code(op)), [{ segment: op.id, take: op.take }]);
	const next = changed(segments[at], op);
	return 'errors' in next ? next : { ok: true, deck: { ...deck, segments: segments.with(at, next) } };
}

const lost = () => refuse('segment-not-found', '/ids', '그 슬라이드가 없습니다. 이미 삭제했거나 덱이 바뀌었습니다.');

/** 구간을 합치거나 꺼낸다. 받은 덱을 고치지 않고 새 덱을 준다 */
export function applyTakeMove(deck: DeckJson, op: TakeMoveJson): { ok: true; deck: DeckJson } | Failure {
	const { segments } = deck;
	const done = (next: SegmentJson[] | MergeRefusal | SplitRefusal): { ok: true; deck: DeckJson } | Failure => {
		if (!('refused' in next)) {
			const changed = { ...deck, segments: next };
			return { ok: true, deck: op.kind === 'mergeTakes' ? mergedRuns(changed, op.id, op.ids) : changed };
		}
		const number = segments.findIndex(({ id }) => id === next.segment) + 1;
		switch (next.refused) {
			case 'gone': return op.kind === 'splitTake' && number ? gone() : lost();
			case 'few': return refuse('take-merge-few', '/ids', '버전으로 합칠 슬라이드를 두 장 이상 고르세요.');
			case 'linked': return refuse('take-linked', '/ids', `${number}번은 이어진 슬라이드라 버전으로 합칠 수 없습니다. 먼저 연결을 끊으세요.`);
			case 'in-use': return refuse('take-in-use', '/take', '쓰고 있는 버전은 꺼낼 수 없습니다. 다른 버전으로 바꾼 뒤에 꺼내세요.');
			case 'undrawable': return refuse('take-undrawable', '/take', '그 버전을 지금 그릴 수 없어 꺼내지 않았습니다.');
			case 'repeated': return refuse('segment-repeated', '/newId', '새 슬라이드의 id가 이미 있습니다. 다시 시도하세요.');
		}
	};
	if (op.kind === 'mergeTakes') return done(mergeSegments(segments, op.id, op.ids, op.made, () => op.commit));
	const drawn = new Map(Object.entries(op.drawn));
	return done(splitTake(segments, op.id, op.take, op.newId, (look) => drawn.get(writtenScene(look)) ?? null));
}
