// WebKit은 같은 주소의 video 둘도 범위 응답을 다시 받는다. 여러 요소가 읽을 작은 영상만
// 바이트를 함께 쓰고, 큰 영상과 길이를 모르는 영상의 탐색·범위 요청은 브라우저에 맡긴다.
const SHARED_BYTES = 4 * 1024 * 1024;
// 큰 영상은 앞에 색인이 있으면 이 범위만으로 첫 프레임을 읽을 수 있다. 장면에는 잘린 주소를 주지 않는다.
const FIRST_FRAME_BYTES = 512 * 1024;

export type Source = { video: boolean; url: string; preview?: string };
type ObjectUrl = (key: string, create: () => Blob, owner: AbortSignal) => string;

async function range(url: string, signal: AbortSignal, size: number, start: number, end: number): Promise<Blob> {
	signal.throwIfAborted();
	const length = end - start + 1;
	const response = await fetch(url, { headers: { Range: `bytes=${start}-${end}` }, signal });
	const valid = response.status === 206
		? response.headers.get('content-range') === `bytes ${start}-${end}/${size}`
		: response.status === 200 && length === size;
	if (!valid || !response.headers.get('content-type')?.startsWith('video/') ||
		Number(response.headers.get('content-length')) !== length || response.headers.has('content-encoding')) {
		await response.body?.cancel();
		throw new Error(`영상 범위를 읽지 못했다 (${response.status})`);
	}
	const bytes = await response.blob();
	if (bytes.size !== length) throw new Error('영상의 크기가 달라졌다');
	return bytes;
}

// 파생본과 달리 MP4 원본은 색인(moov)이 영상 데이터(mdat) 뒤에 있을 수도 있다.
// 그때는 첫 프레임 확인용 사본에만 뒤의 색인을 붙인다. 앞쪽 표본의 파일 내 위치는 그대로다.
async function firstFrame(url: string, signal: AbortSignal, size: number): Promise<Blob> {
	const prefix = await range(url, signal, size, 0, FIRST_FRAME_BYTES - 1);
	if (prefix.type !== 'video/mp4') return prefix;
	const bytes = await prefix.arrayBuffer();
	const header = new DataView(bytes);
	for (let at = 0; at + 8 <= prefix.size;) {
		const length = header.getUint32(at);
		const type = header.getUint32(at + 4);
		if (length < 8 || type === 0x6d6f6f76 /* moov */) break;
		const next = at + length;
		if (type === 0x6d646174 /* mdat */ && next > prefix.size && size - next >= 8 && size - next <= FIRST_FRAME_BYTES) {
			const tail = await range(url, signal, size, next, size - 1);
			const index = new DataView(await tail.arrayBuffer());
			if (index.getUint32(4) !== 0x6d6f6f76 || index.getUint32(0) !== tail.size) break;
			header.setUint32(at, prefix.size - at);
			return new Blob([bytes, tail], { type: prefix.type });
		}
		at = next;
	}
	return prefix;
}

/** 구운 문서에서는 네트워크를 쓰지 않는다. 허브 해시 주소의 형식과 크기는 본문을 받기 전에 확인한다. */
export async function readSource(url: string, signal: AbortSignal, address: ObjectUrl, drawn: () => boolean): Promise<Source> {
	if (url.startsWith('blob:') || url.startsWith('data:')) return { video: url.startsWith('blob:') || url.startsWith('data:video/'), url };
	if (url.startsWith('media/')) return { video: /\.(mp4|webm|mov|bin)$/.test(url), url };
	const head = await fetch(url, { method: 'HEAD', signal });
	if (!head.ok) throw new Error(`매체 형식을 읽지 못했다 (${head.status})`);
	const video = head.headers.get('content-type')?.startsWith('video/') === true;
	const size = Number(head.headers.get('content-length'));
	if (!video || !Number.isSafeInteger(size) || size <= 0) return { video, url };
	const partial = size > SHARED_BYTES;
	if (partial && drawn()) return { video, url };
	const bytes = partial ? await firstFrame(url, signal, size) : await range(url, signal, size, 0, size - 1);
	const blob = address(url, () => bytes, signal);
	return partial ? { video, url, preview: blob } : { video, url: blob };
}

type VideoSource = HTMLVideoElement | HTMLSourceElement;
type Binding = { clip: HTMLVideoElement; source: VideoSource };

/** 원본 주소를 먼저 속성에 건 장면과, 나중에 source를 붙이는 장면 모두 같은 바이트를 쓴다.
 * 장면이 만든 요소·이벤트·탐색 위치는 구간별로 독립이다. 주소가 정해질 때까지만 자동 요청을 보류한다. */
export function videoBindings(doc: Document, url: string, signal: AbortSignal) {
	const original = new URL(url, doc.baseURI).href;
	const paused = new Map<HTMLVideoElement, string | null>();
	let selected: string | null = null;
	let current: Binding | undefined;
	let check = (): void => {};

	const resume = (clip: HTMLVideoElement): void => {
		const preload = paused.get(clip);
		paused.delete(clip);
		if (preload === undefined || clip.preload !== 'none') return;
		if (preload === null) clip.removeAttribute('preload');
		else clip.setAttribute('preload', preload);
	};

	const match = (clip: HTMLVideoElement): VideoSource | undefined => {
		// 첫 프레임 읽기 순서를 기다리는 장면도 이미 열린 준비의 사용자다. 주소는 장면이 연결한다.
		const queued = clip.dataset.phQueuedSrc;
		if (queued && [original, selected].includes(new URL(queued, doc.baseURI).href)) return clip;
		const sources = clip.hasAttribute('src') ? [clip] : [...clip.querySelectorAll<HTMLSourceElement>('source[src]')];
		const source = sources.find((item) => item.src === clip.currentSrc) ?? sources[0];
		return source && (source.src === original || source.src === selected) ? source : undefined;
	};

	const refresh = (targets: Iterable<HTMLElement>): void => {
		const held = new Set(paused.keys());
		let found: Binding | undefined;
		for (const target of targets) {
			for (const clip of target.querySelectorAll('video')) {
				const source = match(clip);
				if (!source) continue;
				// 읽지 않도록 명시한 요소는 그대로 두고, 첫 프레임은 별도로 확인한다.
				const preload = paused.has(clip) ? paused.get(clip) : clip.getAttribute('preload');
				if (preload !== 'none' && preload !== 'metadata') found ??= { clip, source };
				if (selected === null) {
					if (!paused.has(clip)) {
						paused.set(clip, clip.getAttribute('preload'));
						clip.preload = 'none';
					}
					held.delete(clip);
				} else if (selected !== url && clip.dataset.phQueuedSrc && clip.dataset.phQueuedSrc !== selected) {
					// 차례가 왔을 때 원래 주소를 잠깐이라도 열지 않도록 대기 주소만 바꾼다.
					clip.dataset.phQueuedSrc = selected;
				} else if (selected !== url && source.src === original) {
					const time = clip.currentTime;
					source.setAttribute('src', selected);
					// source의 속성 변경은 부모가 자동으로 다시 선택하지 않는다.
					if (source !== clip) clip.load();
					if (time > 0 && clip.currentTime !== time) clip.currentTime = time;
				}
			}
		}
		for (const clip of held) resume(clip);
		current = found;
		check();
	};

	signal.addEventListener('abort', () => paused.clear(), { once: true });

	/** 장면이 먼저 읽고 있으면 그 첫 프레임을 기다린다. 기다리던 요소를 거두면 남은 사용자에게 넘긴다. */
	const ready = (preview?: string): Promise<void> => new Promise((resolve, reject) => {
		let listening: Binding | undefined;
		let separate: HTMLVideoElement | undefined;
		const clear = (): void => {
			listening?.clip.removeEventListener('loadeddata', success);
			listening?.clip.removeEventListener('error', failure);
			listening?.source.removeEventListener('error', failure);
			listening = undefined;
		};
		const finish = (): void => {
			check = () => {};
			clear();
			signal.removeEventListener('abort', success);
		};
		const success = (): void => {
			finish();
			resolve();
		};
		const failure = (): void => {
			// 첫 프레임이나 색인이 준비한 범위보다 크면 원래 주소의 범위 탐색으로 확인한다.
			if (separate && preview) {
				preview = undefined;
				separate.src = url;
				return;
			}
			const error = listening?.clip.error;
			finish();
			reject(error ?? new Error('영상의 첫 프레임을 읽지 못했다'));
		};
		const release = (): void => {
			if (!separate) return;
			separate.pause();
			separate.removeAttribute('src');
			separate.load();
			separate = undefined;
		};
		check = () => {
			if (signal.aborted) return success();
			if (listening && (current ? current.clip === listening.clip && current.source === listening.source : !!separate)) return;
			clear();
			release();
			if (!current) {
				separate = doc.createElement('video');
				separate.muted = true;
				separate.playsInline = true;
				separate.preload = 'auto';
				separate.src = preview ?? selected ?? url;
				listening = { clip: separate, source: separate };
			} else listening = current;
			if (listening.clip.error) return failure();
			if (listening.clip.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return success();
			listening.clip.addEventListener('loadeddata', success);
			listening.clip.addEventListener('error', failure);
			listening.source.addEventListener('error', failure);
		};
		signal.addEventListener('abort', success, { once: true });
		signal.addEventListener('abort', release, { once: true });
		check();
	});

	return {
		refresh,
		drawn: () => current !== undefined,
		ready,
		select(next: string, targets: Iterable<HTMLElement>) {
			selected = next;
			refresh(targets);
		}
	};
}
