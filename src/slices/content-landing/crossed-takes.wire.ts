/**
 * 두 쪽이 한 구간에서 서로 다른 버전을 쓰는 동안 한쪽이 그 모습을 고쳤으면, 줄로 합친 덱에서는 고친 것이 다른 버전에 붙는다.
 * 쓰는 버전의 모습은 늘 구간 자신의 칸에 있기 때문이다. 그런 구간을 찾고, 그 구간이 통째로 충돌하게 합칠 글을 만든다.
 */
import * as v from 'valibot';

const take = v.looseObject({ id: v.string(), use: v.optional(v.boolean()) });
const segment = v.looseObject({ id: v.string(), takes: v.optional(v.array(take)) });
const deck = v.looseObject({ segments: v.array(segment) });
type Segment = v.InferInput<typeof segment>;
type Deck = v.InferInput<typeof deck>;

/** 공통 조상과 합칠 두 쪽이다. */
type Sides<T> = { base: T; ours: T; theirs: T };

/** texts를 줄로 합치면 엇갈린 구간의 자리마다 충돌한다. whole은 그 표시 안의 한 줄을 그쪽의 구간 전체로 되돌린다. */
export type CrossedDeck = { texts: Sides<string>; whole(merged: string): string };

/** 원문의 열쇠 차례를 지키려고 읽은 값을 그대로 쓴다. 덱의 꼴이 아니면 null이고, 그런 덱은 합친 뒤의 검사가 거절한다. */
function open(text: string): Deck | null {
	try {
		const value: unknown = JSON.parse(text);
		return v.is(deck, value) ? value : null;
	} catch {
		return null;
	}
}

const used = ({ takes }: Segment) => takes?.find(({ use }) => use)?.id;

/** 버전마다 다른 칸이다. 구간의 id와 part, 버전 목록은 어느 버전을 쓰든 같다. */
const look = (segment: Segment) => JSON.stringify({ ...segment, id: undefined, part: undefined, takes: undefined });

function isCrossed({ base, ours, theirs }: Sides<Segment>): boolean {
	const [before, own, other] = [used(base), used(ours), used(theirs)];
	if (own === other) return false;
	if (own !== before && other !== before) return true;
	const [moved, stayed] = own === before ? [theirs, ours] : [ours, theirs];
	if (look(stayed) === look(base)) return false;
	// 버전이 하나도 없는 쪽이 있으면 이름으로는 견줄 수 없다. 옮겨 간 쪽의 모습이 그대로면 같은 모습을 고친 것이다.
	return (before !== undefined && used(moved) !== undefined) || look(moved) !== look(base);
}

/** 구간은 덱 파일에서 네 칸 들어간 자리에 놓인다. */
const placed = (value: unknown) => '    ' + JSON.stringify(value, null, 2).replaceAll('\n', '\n    ');

/** 엇갈린 구간이 없거나 어느 쪽이든 덱으로 읽을 수 없으면 null이다. */
export function crossedDeck(texts: Sides<string>): CrossedDeck | null {
	const [base, ours, theirs] = [open(texts.base), open(texts.ours), open(texts.theirs)];
	if (!base || !ours || !theirs) return null;
	const crossed = new Set(base.segments.flatMap((before) => {
		const [own, other] = [ours, theirs].map(({ segments }) => segments.find(({ id }) => id === before.id));
		return own && other && isCrossed({ base: before, ours: own, theirs: other }) ? before.id : [];
	}));
	if (!crossed.size) return null;
	const blocks = new Map<string, string>();
	/** 세 쪽에서 모두 다른 한 줄을 구간 대신 세운다. */
	const lined = (side: keyof typeof texts, deck: Deck) => JSON.stringify({
		...deck, segments: deck.segments.map((segment) => {
			if (!crossed.has(segment.id)) return segment;
			const line = side + ' ' + segment.id;
			blocks.set(placed(line), placed(segment));
			return line;
		})
	}, null, 2) + '\n';
	return {
		texts: { base: lined('base', base), ours: lined('ours', ours), theirs: lined('theirs', theirs) },
		whole: (merged) => merged.split('\n').map((line) => {
			const bare = line.endsWith(',') ? line.slice(0, -1) : line;
			const block = blocks.get(bare);
			return block === undefined ? line : block + line.slice(bare.length);
		}).join('\n')
	};
}
