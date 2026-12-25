/** 멈춘 그림을 차례대로 받는다. 서버가 한꺼번에 두 장만 찍으므로 더 청하면 지금 보는 그림이 뒤로 밀린다. */
const LIMIT = 2;
const TRIES = 4;
const PAUSE = 1200;

export type Picture = { url: string; blob: Blob };
/** changed는 견준 뒤에 장면이 새로 빌드됐다는 뜻이다. 덱을 다시 열어야 한다. */
export type PictureResult = Picture | 'changed' | 'failed';
type Want = { rank: number; done: (result: PictureResult) => void };
type Entry = { wants: Set<Want>; state: 'waiting' | 'running' | 'resting'; tries: number; picture: Picture | null };
export type Pictures = ReturnType<typeof createPictures>;

export function createPictures({ request = fetch, keep = 80, draw = (blob: Blob) => URL.createObjectURL(blob), drop = (url: string) => URL.revokeObjectURL(url) }: {
	request?: typeof fetch; keep?: number; draw?: (blob: Blob) => string; drop?: (url: string) => void;
} = {}) {
	const entries = new Map<string, Entry>();
	const over = new AbortController();
	let running = 0;
	let planned = false;

	const rankOf = ({ wants }: Entry) => Math.min(...[...wants].map(({ rank }) => rank));

	/** 한 화면이 청할 그림을 모두 청한 뒤에 고른다. */
	function plan() {
		if (planned) return;
		planned = true;
		queueMicrotask(() => { planned = false; fill(); });
	}

	function fill() {
		while (running < LIMIT && !over.signal.aborted) {
			const next = [...entries].filter(([, { state, picture }]) => state === 'waiting' && !picture)
				.sort(([, a], [, b]) => rankOf(a) - rankOf(b))[0];
			if (!next) return;
			void receive(...next);
		}
	}

	async function receive(url: string, entry: Entry) {
		entry.state = 'running';
		running += 1;
		const result = await read(url);
		running -= 1;
		if (over.signal.aborted) return;
		if (result === 'busy' && ++entry.tries < TRIES) {
			entry.state = 'resting';
			setTimeout(() => {
				if (!entry.wants.size) entries.delete(url);
				entry.state = 'waiting';
				plan();
			}, PAUSE);
		} else if (typeof result === 'string') {
			entries.delete(url);
			for (const { done } of entry.wants) done(result === 'changed' ? 'changed' : 'failed');
		} else {
			entry.picture = { url: draw(result), blob: result };
			for (const { done } of entry.wants) done(entry.picture);
			trim();
		}
		plan();
	}

	async function read(url: string): Promise<Blob | 'busy' | 'changed' | 'failed'> {
		try {
			const response = await request(url, { signal: over.signal });
			if (response.ok) return await response.blob();
			return response.status === 409 ? 'changed' : response.status === 503 ? 'busy' : 'failed';
		} catch {
			return 'busy';
		}
	}

	function trim() {
		const idle = [...entries].filter(([, { picture, wants }]) => picture && !wants.size);
		for (const [url, { picture }] of idle.slice(0, Math.max(0, idle.length - keep))) {
			entries.delete(url);
			if (picture) drop(picture.url);
		}
	}

	return {
		/** 받아 둔 그림이면 바로 준다. 돌려준 함수를 부르면 더 알리지 않고, 아직 시작하지 않았으면 줄에서 뺀다. */
		want(url: string, rank: number, done: Want['done']): () => void {
			const entry: Entry = entries.get(url) ?? { wants: new Set(), state: 'waiting', tries: 0, picture: null };
			const want = { rank, done };
			// 다시 찾은 그림은 버리는 차례의 맨 뒤로 간다.
			entries.delete(url);
			entries.set(url, entry);
			entry.wants.add(want);
			if (entry.picture) done(entry.picture);
			else plan();
			return () => {
				entry.wants.delete(want);
				if (!entry.wants.size && entry.state === 'waiting' && !entry.picture) entries.delete(url);
				trim();
			};
		},
		dispose() {
			over.abort();
			for (const { picture } of entries.values()) if (picture) drop(picture.url);
			entries.clear();
		}
	};
}
