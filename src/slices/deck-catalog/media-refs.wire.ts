// 덱 파일의 글에서 구간마다 props 가 가리키는 매체(media:<sha256>)를 모은다. 쓰지 않는 버전(takes)의 props 도 본다: 나중에 그
// 버전으로 바꿀 때 매체가 있어야 하므로, 검사하고 옮기고 남길 매체에 함께 든다. 덱을 검사하지 않고 JSON 으로만 읽는다:
// 장면의 칸 선언과 견주지 않으므로 세대 없이도 돌고, 검사에 걸리는 덱이 가리키는 매체도 나온다. 매체 참조 꼴인 글이면
// 어느 칸에 있든(목록 안, 객체 안) 가리키는 것으로 센다.

/** 구간 하나가 가리키는 매체 하나. segment 는 구간 id(글로 적지 않았으면 null)다 */
export type DeckMediaRefJson = { segment: string | null; skipped?: true; sha256: string };

// 매체 참조 꼴. props.values.ts 와 scene-kit 의 것과 같다
const MEDIA_REF = /^media:([0-9a-f]{64})$/;

const isObject = (raw: unknown): raw is Record<string, unknown> => typeof raw === 'object' && raw !== null && !Array.isArray(raw);

/** 값 하나 안의 매체 참조. 처음 나온 차례이고 겹친 것은 한 번만 적는다. 깊이 겹친 값도 되부르지 않고 훑는다 */
export const mediaHashesIn = (value: unknown): string[] => {
	const found = new Set<string>();
	const open: unknown[] = [value];
	for (let next = open.pop(); open.length > 0 || next !== undefined; next = open.pop()) {
		if (typeof next === 'string') {
			const sha256 = MEDIA_REF.exec(next)?.[1];
			if (sha256 !== undefined) found.add(sha256);
		} else if (Array.isArray(next)) {
			// 뒤에서 꺼내므로 거꾸로 쌓아 적힌 차례로 본다
			for (let at = next.length - 1; at >= 0; at--) open.push(next[at]);
		} else if (isObject(next)) {
			const values = Object.values(next);
			for (let at = values.length - 1; at >= 0; at--) open.push(values[at]);
		}
	}
	return [...found];
};

/** 그 구간의 모든 버전의 props. 쓰는 버전의 것은 구간에 적혀 있어 맨 앞이다 */
const propsOf = (segment: Record<string, unknown>): unknown[] =>
	[segment, ...(Array.isArray(segment.takes) ? segment.takes : [])].map((look: unknown) => (isObject(look) ? look.props : undefined));

/** 덱(JSON 으로 읽은 값)이 가리키는 매체. 구간 차례다. 구간 목록이나 props 가 없는 덱은 가리키는 것이 없다 */
const refsOfDeck = (deck: unknown): DeckMediaRefJson[] => {
	const segments = isObject(deck) && Array.isArray(deck.segments) ? deck.segments : [];
	const refs: DeckMediaRefJson[] = [];
	for (const segment of segments) {
		if (!isObject(segment)) continue;
		const id = typeof segment.id === 'string' ? segment.id : null;
		for (const sha256 of mediaHashesIn(propsOf(segment))) refs.push({ segment: id, sha256, ...(segment.skip === true && { skipped: true }) });
	}
	return refs;
};

/** 덱 파일의 글이 가리키는 매체. 구간 차례다. 글이 JSON 이 아니면 null 이다 */
export function readDeckMediaRefs(text: string): DeckMediaRefJson[] | null {
	try {
		return refsOfDeck(JSON.parse(text));
	} catch {
		return null;
	}
}

/** 덱(JSON 으로 읽은 값)이 가리키는 매체의 sha256. 처음 나온 차례이고 여러 구간이 함께 가리키는 것은 한 번만 적는다 */
export function deckMediaHashes(deck: unknown): string[] {
	return [...new Set(refsOfDeck(deck).map((ref) => ref.sha256))];
}
