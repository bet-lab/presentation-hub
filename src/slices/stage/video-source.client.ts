import { imageAddress } from './media.client.ts';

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
export async function readSource(url: string, signal: AbortSignal, address: ObjectUrl, drawn: () => boolean, single: boolean): Promise<Source> {
	if (imageAddress(url)) return { video: false, url };
	if (url.startsWith('blob:') || url.startsWith('data:')) return { video: url.startsWith('blob:') || url.startsWith('data:video/'), url };
	if (url.startsWith('media/')) return { video: /\.(mp4|webm|mov|bin)$/.test(url), url };
	const head = await fetch(url, { method: 'HEAD', signal });
	if (!head.ok) throw new Error(`매체 형식을 읽지 못했다 (${head.status})`);
	const video = head.headers.get('content-type')?.startsWith('video/') === true;
	const size = Number(head.headers.get('content-length'));
	if (!video || !Number.isSafeInteger(size) || size <= 0) return { video, url };
	const partial = size > SHARED_BYTES;
	// 단독 자동 읽기에서는 첫 프레임 범위에 본문이 다 들어올 때만 재사용한다.
	// 더 긴 영상은 첫 프레임을 그리기 위해 본문 전체를 기다리지 않는다.
	if ((partial || (single && size > FIRST_FRAME_BYTES)) && drawn()) return { video, url };
	const bytes = partial ? await firstFrame(url, signal, size) : await range(url, signal, size, 0, size - 1);
	const blob = address(url, () => bytes, signal);
	return partial ? { video, url, preview: blob } : { video, url: blob };
}

type VideoSource = HTMLVideoElement | HTMLSourceElement;
type Binding = { clip: HTMLVideoElement; source: VideoSource };

/** src를 걸었지만 아직 브라우저가 첫 자원을 고르기 전이다. */
export const choosingSource = (clip: HTMLVideoElement): boolean =>
	!clip.currentSrc && !clip.srcObject && clip.networkState === HTMLMediaElement.NETWORK_NO_SOURCE &&
	clip.readyState === HTMLMediaElement.HAVE_NOTHING && !clip.error && !clip.seeking && clip.currentTime === 0;

// 캔버스용 영상은 첫 프레임 뒤에 붙거나 아예 DOM에 붙지 않는다. 장면이 동기로
// 그리는 동안 그 문서에서 만든 실제 요소만 모은다. 원래 생성자·요소·프로토타입은
// 건드리지 않고, 약속을 기다리기 전에 문서의 원래 속성까지 되돌린다.
export function collectVideos<T>(doc: Document, draw: () => T, found: (clip: HTMLVideoElement) => void): T {
	const original = Object.getOwnPropertyDescriptor(doc, 'createElement');
	if (original ? !original.configurable : !Object.isExtensible(doc)) return draw();
	let created: HTMLVideoElement[] | null = [];
	const create = new Proxy(doc.createElement, {
		apply(method, receiver, args) {
			const element = Reflect.apply(method, receiver, args);
			if (receiver === doc && element instanceof HTMLVideoElement) created?.push(element);
			return element;
		}
	});
	Object.defineProperty(doc, 'createElement', { configurable: true, writable: true, value: create });
	try {
		return draw();
	} finally {
		if (original) Object.defineProperty(doc, 'createElement', original);
		else Reflect.deleteProperty(doc, 'createElement');
		const clips = created;
		created = null;
		for (const clip of clips) if (!clip.isConnected) found(clip);
	}
}

/** 원본 주소를 먼저 속성에 건 장면과, 나중에 source를 붙이는 장면 모두 같은 바이트를 쓴다.
 * 장면이 만든 요소·이벤트·탐색 위치는 구간별로 독립이다. 주소가 정해질 때까지만 자동 요청을 보류한다. */
export function videoBindings(doc: Document, url: string, signal: AbortSignal) {
	const original = new URL(url, doc.baseURI).href;
	const paused = new Map<HTMLVideoElement, string | null>();
	const choosing = new WeakSet<HTMLVideoElement>();
	const emptied = new WeakSet<HTMLVideoElement>();
	const native = new AbortController();
	let selected: string | null = null;
	let current: Binding | undefined;
	let check = (): void => {};

	// play()는 재생 약속이 풀리기 전부터 paused를 내린다. 주소를 다시 걸면 그 약속을
	// 거절하고 탐색도 취소하므로 이미 시작한 요소 쪽에 첫 프레임과 전송을 맡긴다.
	const started = (clip: HTMLVideoElement): boolean =>
		!clip.paused || clip.autoplay || clip.seeking || clip.currentTime !== 0 ||
		clip.readyState > HTMLMediaElement.HAVE_NOTHING || !!clip.error;
	const useNative = (event: Event): void => {
		const clip = event.currentTarget;
		if (!(clip instanceof HTMLVideoElement) || !match(clip)) return;
		// WebKit은 최초 preload=none도 loadstart 순간에는 NETWORK_LOADING일 수 있다.
		// 명시적인 load()가 선택을 다시 시작하고 실제로 읽을 때만 전송을 넘긴다.
		if (event.type === 'emptied') {
			emptied.add(clip);
			return;
		}
		if (event.type === 'loadstart' && (!emptied.delete(clip) || clip.networkState !== HTMLMediaElement.NETWORK_LOADING)) return;
		native.abort();
	};
	const events = ['play', 'seeking', 'emptied', 'loadstart', 'loadedmetadata', 'error'];
	const resume = (clip: HTMLVideoElement): void => {
		const preload = paused.get(clip);
		paused.delete(clip);
		emptied.delete(clip);
		for (const name of events) clip.removeEventListener(name, useNative);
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

	const refresh = (clips: Iterable<HTMLVideoElement>, sharingAtMount = false): void => {
		const held = new Set(paused.keys());
		let found: Binding | undefined;
		for (const clip of clips) {
			// mount에서 바로 play()를 불렀지만 아직 브라우저가 첫 주소를 고르기 전이다.
			// src를 다시 대입하면 재생 약속이 취소된다. 원래 요청은 그대로 두고 첫 후보를
			// source로 연결해 이웃의 자동 읽기도 그 바이트를 쓰게 한다.
			if (sharingAtMount && !clip.paused && choosingSource(clip) && clip.src === original && !clip.querySelector('source')) {
				clip.removeAttribute('src');
				choosing.add(clip);
			}
			if (choosing.has(clip)) {
				if (clip.hasAttribute('src') || clip.querySelector('source')) choosing.delete(clip);
				else if (selected === null) {
					found ??= { clip, source: clip };
					continue;
				} else {
					choosing.delete(clip);
					const first = doc.createElement('source');
					first.src = selected;
					// source만 실패하면 브라우저는 다음 후보를 기다리고 video에는 오류를
					// 알리지 않는다. 이때는 장면이 원래 쓰던 src 방식으로 실패까지 전달한다.
					first.addEventListener('error', () => {
						if (signal.aborted || first.parentElement !== clip || clip.hasAttribute('src')) return;
						first.remove();
						clip.src = first.src;
					}, { once: true });
					clip.append(first);
				}
			}
			const source = match(clip);
			if (!source) continue;
			// 읽지 않도록 명시한 요소는 그대로 두고, 첫 프레임은 별도로 확인한다.
			const preload = paused.has(clip) ? paused.get(clip) : clip.getAttribute('preload');
			const reads = preload !== 'none' && preload !== 'metadata';
			if (started(clip)) {
				if (reads || !clip.paused || clip.autoplay || clip.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA || clip.error) {
					found ??= { clip, source };
				}
				if (selected === null) native.abort();
				continue;
			}
			if (reads) found ??= { clip, source };
			if (selected === null) {
				if (!paused.has(clip)) {
					paused.set(clip, clip.getAttribute('preload'));
					clip.preload = 'none';
					for (const name of events) clip.addEventListener(name, useNative);
				}
				held.delete(clip);
			} else if (selected !== url && clip.dataset.phQueuedSrc && clip.dataset.phQueuedSrc !== selected) {
				// 차례가 왔을 때 원래 주소를 잠깐이라도 열지 않도록 대기 주소만 바꾼다.
				clip.dataset.phQueuedSrc = selected;
			} else if (selected !== url && source.src === original) {
				source.setAttribute('src', selected);
				// source의 속성 변경은 부모가 자동으로 다시 선택하지 않는다.
				if (source !== clip) clip.load();
			}
		}
		for (const clip of held) resume(clip);
		current = found;
		check();
	};

	signal.addEventListener('abort', () => {
		for (const clip of paused.keys()) {
			for (const name of events) clip.removeEventListener(name, useNative);
		}
		paused.clear();
	}, { once: true });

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
		native: native.signal,
		drawn: () => current !== undefined,
		ready,
		select(next: string, clips: Iterable<HTMLVideoElement>) {
			selected = next;
			refresh(clips);
		}
	};
}
