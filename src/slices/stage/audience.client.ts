// 청중이 보는 자리. 재생이 가는 자리와 다를 수 있다: 그 자리의 그림이 나오기 전이거나, 불러오지 못해 앞 그림이 남았다. 발표자 보기에는
// 이 자리를 알린다(번호와 노트가 청중 화면보다 앞서가지 않는다).
// 나오지 못한 자리 뒤에 가던 쪽으로 다시 누르면 청중이 보는 자리에서 다시 센다. 재생은 이미 그 자리로 갔으므로 그대로 넣으면 한 장을
// 건너뛴다. 반대쪽은 재생에 그대로 넣는다. 한 칸 가다 못 그렸으면 보던 자리로 돌아온다. 뒤로 멀리 가다 못 그렸으면 다음은 보던 자리다.

/** 이보다 오래 그림이 나오지 않으면 불러오는 중이라고 알린다(ms). 보통의 이동과 전환 준비는 이 안에 끝난다 */
export const LATE_MS = 1000;
/**
 * 같은 구간을 이어서 이만큼 불러오지 못하면 가던 쪽으로 누를 때 그 구간을 통째로 지나간다. 한 구간의 정지 자리는 같은 장면이 그리므로
 * 자리마다 세지 않는다. 고장 난 장면 하나가 발표를 막지 않게 한다
 */
const TRIES = 2;

/**
 * 그림이 아직 나오지 않은 자리. failed 가 거짓이면 불러오는 중이다. next 는 가던 쪽으로 다시 눌렀을 때(보던 자리보다 앞이면 이전, 아니면
 * 다음) 갈 자리이고, 덱의 끝이면 null 이다. blank 면 청중 화면에 남은 그림도 없다
 */
export type Unseen = { readonly at: number; readonly failed: boolean; readonly next: number | null; readonly blank: boolean };

/** 다음이나 이전을 넣기 전에 할 일: 먼저 설 자리(없으면 그대로 넣는다)와, 선 뒤에 그 사건을 넣을지 */
export type Reroute = { readonly stand: number; readonly then: boolean };

export type Audience = {
	/** 그 자리로 가는 새 이동을 시작했다 */
	began(at: number): void;
	/** 가는 자리의 그림이 나오기 시작했다. 알리던 자리(at)가 바뀌었으면 true 다 */
	appeared(): boolean;
	/** 가는 자리에 닿았다 */
	arrived(): void;
	/** 가는 자리를 그리지 못했다. visible 은 지금 화면에 보이는 구간의 번호이고, 아무것도 없으면 null 이다 */
	failed(visible: number | null): void;
	/** 청중이 보는 자리. 아직 아무 그림도 나오지 않았으면 가는 자리다 */
	at(): number;
	unseen(): Unseen | null;
	/** 다음이나 이전을 눌렀다. 재생에 그대로 넣으면 되면 null 이다 */
	reroute(way: 'next' | 'prev'): Reroute | null;
};

/** segments 는 정지 자리마다의 구간 번호다 */
export function createAudience(first: number, segments: readonly number[], now: () => number): Audience {
	let going = first;
	let since = now();
	/** 그림이 나온 마지막 자리. 아직 없으면 null 이다 */
	let seen: number | null = null;
	/** 지금 이동을 시작하기 전에 보던 자리와, 마지막으로 닿은 자리 */
	let before: number | null = null;
	let reached: number | null = null;
	let missed: { readonly at: number; readonly blank: boolean } | null = null;
	/** 마지막으로 닿은 뒤 불러오지 못한 횟수(구간마다) */
	const tries = new Map<number | undefined, number>();
	const worth = (at: number): boolean => (tries.get(segments[at]) ?? 0) < TRIES;

	/**
	 * 그리지 못한 자리 뒤에 다음을 누르면 갈 자리. 본 자리의 바로 다음부터 찾고, 처음 연 자리를 못 그렸으면 그 자리부터 찾는다. 남은 자리를
	 * 모두 거듭 못 그렸으면 바로 다음 자리를 다시 부른다
	 */
	const following = (at: number): number | null => {
		const from = seen === null ? at : seen + 1;
		for (let to = from; to < segments.length; to++) {
			if (worth(to)) return to;
		}
		return from < segments.length ? from : null;
	};

	/** 뒤로 가다 못 그린 뒤에 이전을 누르면 갈 자리. 본 자리의 바로 앞부터 찾는다 */
	const preceding = (from: number): number => {
		for (let to = from - 1; to >= 0; to--) {
			if (worth(to)) return to;
		}
		return from - 1;
	};

	/** 못 그린 자리가 보던 자리보다 앞이다(뒤로 가다 못 그렸다) */
	const backward = (at: number): boolean => seen !== null && at < seen;

	return {
		began: (at) => {
			before = seen;
			going = at;
			since = now();
			missed = null;
		},
		appeared: () => {
			const changed = (seen ?? going) !== going;
			seen = going;
			return changed;
		},
		arrived: () => {
			seen = going;
			reached = going;
			missed = null;
			tries.clear();
		},
		failed: (visible) => {
			// 이어서 넘기던 중이면 바로 앞 자리도 그림이 나오기 전이었을 수 있다. 화면에 남은 구간의 자리를 고른다
			seen = [before, reached].find((at) => at !== null && segments[at] === visible) ?? before;
			missed = { at: going, blank: visible === null };
			const segment = segments[going];
			tries.set(segment, (tries.get(segment) ?? 0) + 1);
		},
		at: () => seen ?? going,
		unseen: () => {
			if (missed !== null) {
				const next = seen !== null && backward(missed.at) ? preceding(seen) : following(missed.at);
				return { at: missed.at, failed: true, next, blank: missed.blank };
			}
			return seen !== going && now() - since >= LATE_MS ? { at: going, failed: false, next: null, blank: seen === null } : null;
		},
		reroute: (way) => {
			if (missed === null) return null;
			if (seen !== null && backward(missed.at)) {
				if (way === 'next') return missed.at + 1 === seen ? null : { stand: seen, then: false };
				const to = preceding(seen);
				if (to === seen - 1) return { stand: seen, then: true };
				return to === going - 1 ? null : { stand: to, then: false };
			}
			if (way === 'prev') return null;
			const to = following(missed.at);
			if (to === null) return null;
			if (seen !== null && to === seen + 1) return { stand: seen, then: true };
			return to === going + 1 ? null : { stand: to, then: false };
		}
	};
}
