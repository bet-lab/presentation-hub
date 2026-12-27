/**
 * 받은 작은 그림을 이름으로 들고 있는 곳. 이름이 같으면 차례가 밀리거나 버전을 바꿨다 되돌려도 다시 받지 않고, 저장하는 동안에도 남는다.
 * 한 탭의 목록과 버전 줄, 고르기 화면이 함께 쓴다.
 */
import { untrack } from 'svelte';
import type { Shot } from './take-view.client.ts';

/** 서버가 한꺼번에 찍는 두 장까지만 청해 저장과 알림이 쓸 연결을 남긴다 */
const LIMIT = 2;
/** 저장과 겹쳐 덱에 아직 없는 모습이라는 답(409)이면 쉬었다가 다시 청하는 횟수와 처음 쉬는 시간(ms) */
const TRIES = 8;
const REST = 600;
/** 화면에 놓이지 않은 그림을 이만큼까지 둔다 */
const SPARE = 300;

/** 보이는 자리의 그림을 먼저, 버전을 바꾸면 보일 그림을 그다음에, 목록에서 멀리 있는 그림을 나중에 받는다 */
const RANKS = ['seen', 'next', 'far'] as const;
type Rank = (typeof RANKS)[number];
/** by는 그 차례로 청한 곳의 수다 */
type Want = { url: string; by: Record<Rank, number>; tries: number; rest?: ReturnType<typeof setTimeout> };
const wanted = ({ by }: Want): boolean => RANKS.some((rank) => by[rank] > 0);
type Tools = {
	/** 이름마다 받은 그림의 주소와 받지 못한 이름. 화면이 따라 그리는 것은 이 둘뿐이다 */
	kept: Map<string, string>; failed: Set<string>;
	request?: typeof fetch; keep?(picture: Blob): string; drop?(url: string): void;
};

export function createPictureShelf({
	kept, failed, request = (...args) => fetch(...args), keep = (picture) => URL.createObjectURL(picture), drop = (url) => URL.revokeObjectURL(url)
}: Tools) {
	/** 받거나 화면에서 내린 차례. 오래된 것이 앞에 온다 */
	const order = new Set<string>();
	const holders = new Map<string, number>();
	const wants = new Map<string, Want>();
	const running = new Set<string>();
	/** 아직 받지 못한 그림의 이름마다, 그동안 대신 보일 그림의 이름 */
	const stands = new Map<string, string>();

	function fill() {
		while (running.size < LIMIT) {
			const open = [...wants].filter(([key, want]) => !running.has(key) && !failed.has(key) && !want.rest);
			const first = RANKS.map((rank) => open.find(([, { by }]) => by[rank] > 0)).find((found) => found);
			if (!first) return;
			const [key, want] = first;
			running.add(key);
			void load(key, want);
		}
	}

	async function load(key: string, want: Want) {
		const { url } = want;
		let picture: Blob | null = null;
		let early = false;
		try {
			const response = await request(url);
			if (response.ok) picture = await response.blob();
			else early = response.status === 409;
		} catch { /* 연결이 끊겼다. 다시 이어지거나 사람이 누르면 청한다. */ }
		running.delete(key);
		if (picture) put(key, picture);
		else if (wants.get(key) === want && want.url === url) {
			if (!wanted(want)) forget(key);
			else if (early && ++want.tries < TRIES) want.rest = setTimeout(() => { want.rest = undefined; fill(); }, REST * want.tries);
			else failed.add(key);
		}
		fill();
	}

	function put(key: string, picture: Blob) {
		kept.set(key, keep(picture));
		stands.delete(key);
		forget(key);
		touch(key);
		let spare = order.size - holders.size - SPARE;
		for (const old of order) {
			if (spare <= 0) break;
			if (holders.has(old) || old === key) continue;
			const url = kept.get(old);
			if (url !== undefined) drop(url);
			kept.delete(old);
			order.delete(old);
			spare--;
		}
	}

	function touch(key: string) {
		order.delete(key);
		order.add(key);
	}

	function forget(key: string) {
		clearTimeout(wants.get(key)?.rest);
		wants.delete(key);
		failed.delete(key);
	}

	/** 실패한 것과 쉬고 있는 것을 처음부터 다시 청한다 */
	function retry(key?: string) {
		for (const [name, want] of wants) {
			if (key !== undefined && name !== key) continue;
			clearTimeout(want.rest);
			Object.assign(want, { tries: 0, rest: undefined });
			failed.delete(name);
		}
		fill();
	}

	return {
		get: (key: string): string | undefined => kept.get(key),
		failed: (key: string): boolean => failed.has(key),
		/** 같은 모습이 다른 자리로 옮겨 이름만 달라졌다. 새 그림이 올 때까지 from에 보이던 그림을 대신 보인다 */
		stand(key: string, from: string) {
			const shown = kept.has(from) ? from : stands.get(from);
			if (shown !== undefined && !kept.has(key) && kept.has(shown)) stands.set(key, shown);
		},
		/** 처음 놓을 그림. 아직 받지 못했으면 대신 보일 그림이다 */
		first(key: string): { key: string; url: string } | null {
			for (const name of [key, stands.get(key)]) {
				const url = name === undefined ? undefined : kept.get(name);
				if (name !== undefined && url !== undefined) return { key: name, url };
			}
			return null;
		},
		retry,
		/** 화면에 놓은 그림은 거둘 때까지 버리지 않는다 */
		hold(key: string) {
			holders.set(key, (holders.get(key) ?? 0) + 1);
			return () => {
				const left = (holders.get(key) ?? 1) - 1;
				if (left > 0) return holders.set(key, left);
				holders.delete(key);
				if (order.has(key)) touch(key);
			};
		},
		/**
		 * 그림을 청한다. 아직 받을 수 없는 것은 두고, 돌려준 함수를 부르면 청하지 않은 것을 거둔다. 효과 안에서 불러도 다른 그림의 실패를
		 * 따라 다시 부르지 않는다
		 */
		want: ({ key, url }: Shot, rank: Rank) => untrack(() => {
			if (url === null || kept.has(key)) return () => {};
			const want = wants.get(key) ?? { url, by: { seen: 0, next: 0, far: 0 }, tries: 0 };
			// 저장을 마쳐 받을 곳이 바뀌었거나 아무도 청하지 않던 것이면 앞의 실패를 잊는다.
			if (want.url !== url || !wanted(want)) {
				clearTimeout(want.rest);
				Object.assign(want, { url, tries: 0, rest: undefined });
				failed.delete(key);
			}
			want.by[rank]++;
			wants.set(key, want);
			fill();
			return () => {
				want.by[rank]--;
				if (!wanted(want) && wants.get(key) === want && !running.has(key)) forget(key);
			};
		})
	};
}
