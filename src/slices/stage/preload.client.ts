import { mediaReady } from '@presentation-hub/scene-kit/core';
import { objectUrls, type MediaResolver } from './media.client.ts';
import type { Mode, Phase } from './scene-input.values.ts';
import { choosingSource, collectVideos, readSource, videoBindings, type Source } from './video-source.client.ts';

type Entry = {
	users: Map<AbortSignal, HTMLElement>;
	stop: AbortController;
	ready: Promise<void>;
	source: Source | null;
	refresh(): void;
};

/** 한 화면에서 장면이 그린 매체와 조건부 매체의 준비·수명을 실제 주소별로 공유한다. */
export function createPreloads(doc: Document, resolve: MediaResolver) {
	const entries = new Map<string, Entry>();
	const address = objectUrls();
	const sceneUrls = new WeakMap<AbortSignal, Map<string, string>>();
	const detached = new WeakMap<HTMLElement, Set<HTMLVideoElement>>();
	const idle = new WeakSet<HTMLElement>();
	const pauseDetached = (target: HTMLElement) => {
		for (const clip of detached.get(target) ?? []) if (!clip.paused) clip.pause();
	};
	const drawing = new WeakMap<HTMLElement, { watching: Set<Entry>; observe(clip: HTMLVideoElement): void }>();
	function* clips(targets: Iterable<HTMLElement>) {
		for (const target of targets) {
			yield* target.querySelectorAll('video');
			const offscreen = detached.get(target);
			if (!offscreen) continue;
			for (const clip of offscreen) {
				if (target.contains(clip)) offscreen.delete(clip);
				else yield clip;
			}
		}
	}

	const prepare = async (entry: Entry, url: string, direct: Source | null, use: 'single' | 'shared' | 'later', mode: Mode): Promise<void> => {
		const { signal } = entry.stop;
		const elements = () => clips(entry.users.values());
		const videos = videoBindings(doc, url, signal);
		if (!direct) {
			entry.refresh = () => videos.refresh(elements());
			videos.refresh(elements(), use === 'shared');
		}
		try {
			const pending = AbortSignal.any([signal, videos.native]);
			entry.source = direct ?? await readSource(url, pending, address, videos.drawn, use === 'single');
		} catch (error) {
			if (!videos.native.aborted || signal.aborted) throw error;
			entry.source = { video: true, url };
		} finally {
			// 형식이나 전송에 실패해도 장면의 원래 요소가 오류를 받아 자리 표시를 그릴 수 있게 한다.
			if (!signal.aborted) videos.select(entry.source?.url ?? url, elements());
		}
		if (signal.aborted) return;
		if (entry.source.video) {
			entry.refresh = () => videos.refresh(elements());
			return videos.ready(entry.source.preview);
		}
		entry.refresh = () => {};
		// 장면은 내려갈 때 자기 img의 주소를 지울 수 있다. 공유 해독은 마지막 구간까지 살아 있는
		// 별도 요소가 맡고 같은 주소의 전송은 브라우저가 합친다. 장면 자체의 그리기는 따로 기다린다.
		const image = doc.createElement('img');
		signal.addEventListener('abort', () => image.removeAttribute('src'), { once: true });
		image.src = url;
		try {
			await image.decode();
		} catch (error) {
			// 캡처 창구가 실패를 알리기 전에 장면이 내려간다. 장면 검사에 해독한 허브 주소를 남긴다.
			if (!signal.aborted && mode.name === 'capture' && url.startsWith('/media/')) {
				doc.dispatchEvent(new CustomEvent('ph:image-decode-failed', { detail: image.src }));
			}
			throw error;
		}
	};

	const preload = async (
		target: HTMLElement, refs: readonly string[], mode: Mode, signal: AbortSignal,
		shared: (url: string) => boolean = () => false
	): Promise<void> => {
		if (signal.aborted) return;
		const urls = new Set(refs.map((ref) => resolve(ref, signal)));
		const pending: Promise<boolean>[] = [];
		const watching = new Set<Entry>();
		for (const url of urls) {
			let entry = entries.get(url);
			if (!entry) {
				const href = new URL(url, doc.baseURI).href;
				const image = [...target.querySelectorAll('img')].some((el) => el.src === href || el.currentSrc === href);
				const elements = [...clips([target])];
				const drawn = elements.filter((clip) => clip.src === href ||
					[...clip.querySelectorAll<HTMLSourceElement>('source[src]')].some((el) => el.src === href));
				// 보일 때만 만드는 요소는 재진입 때 다시 필요하다. 첫 자원 선택 전인
				// 작은 영상만 보존한다. 숨은 상태에서도 이미 그리는 단독 영상은 그대로 둔다.
				const clip = drawn[0];
				// 대기 요소만 있으면 장면의 차례를 기다린다. 같은 구간에서 먼저 연결한 요소가
				// 있다면 대기 중인 요소도 함께 쓸 주소를 첫 요청부터 고른다.
				const queued = elements.some((item) =>
					item.dataset.phQueuedSrc && new URL(item.dataset.phQueuedSrc, doc.baseURI).href === href
				);
				if (!image && !clip && queued) continue;
				const reads = clip && clip.getAttribute('preload') !== 'none' && clip.getAttribute('preload') !== 'metadata';
				const use = drawn.length > 1 || (clip && (queued || shared(url))) ? 'shared' : reads ? 'single' : 'later';
				const canReuse = clip && !idle.has(target) && url.startsWith('/media/') && clip.paused && !clip.autoplay && choosingSource(clip);
				const direct = image ? { video: false, url } : use === 'single' && !canReuse ? { video: true, url } : null;
				entry = { users: new Map([[signal, target]]), stop: new AbortController(), source: null, ready: Promise.resolve(), refresh: () => {} };
				entries.set(url, entry);
				entry.ready = prepare(entry, url, direct, use, mode);
			} else {
				entry.users.set(signal, target);
				entry.refresh();
			}
			watching.add(entry);
			signal.addEventListener('abort', () => {
				entry.users.delete(signal);
				if (entry.users.size > 0) return entry.refresh();
				entries.delete(url);
				entry.stop.abort();
			}, { once: true });
			pending.push(mediaReady(entry.ready, mode.name));
		}
		// 명령형 장면이 mount 뒤에 주소를 걸거나 미리 구한 주소를 나중에 다시 쓸 수도 있다.
		const refresh = () => {
			for (const entry of watching) entry.refresh();
		};
		const observer = new MutationObserver(refresh);
		const observe = (node: HTMLElement) => observer.observe(node, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
		observe(target);
		// 분리한 영상의 play는 무대까지 전파되지 않는다. 장면이 뒤늦게 붙인 뒤에는
		// 무대의 이벤트 처리가 맡고, 구간을 거두면 이 수신도 끝난다.
		const observeClip = (clip: HTMLVideoElement) => {
			observe(clip);
			const pause = () => {
				if (idle.has(target) && detached.get(target)?.has(clip) && !clip.paused) clip.pause();
			};
			clip.addEventListener('play', pause, { signal });
			pause();
		};
		for (const clip of detached.get(target) ?? []) observeClip(clip);
		drawing.set(target, { watching, observe: observeClip });
		signal.addEventListener('abort', () => {
			observer.disconnect();
			pauseDetached(target);
			detached.delete(target);
			idle.delete(target);
			drawing.delete(target);
		}, { once: true });
		// 다른 구간이 여전히 기다리는 주소도 이 구간의 대기에서는 바로 놓는다.
		const left = Promise.withResolvers<void>();
		const done = () => left.resolve();
		signal.addEventListener('abort', done, { once: true });
		try {
			await Promise.race([Promise.all(pending), left.promise]);
		} finally {
			signal.removeEventListener('abort', done);
		}
	};
	return Object.assign(preload, {
		draw<T>(target: HTMLElement, phase: Phase, run: () => T, mounting = false): T {
			const prior = drawing.get(target);
			if (!mounting && !prior) return run();
			if (phase.name === 'idle') {
				idle.add(target);
				pauseDetached(target);
			} else idle.delete(target);
			if (prior && ![...prior.watching].some((item) => !item.source)) return run();
			return collectVideos(doc, run, (clip) => {
				const set = detached.get(target) ?? new Set();
				set.add(clip);
				detached.set(target, set);
				prior?.observe(clip);
				if (prior) for (const entry of prior.watching) entry.refresh();
			});
		},
		resolve(ref: string, owner?: AbortSignal): string {
			const url = resolve(ref, owner);
			const selected = entries.get(url)?.source?.url ?? url;
			if (!owner || !url.startsWith('/media/')) return selected;
			// 준비가 끝나 실제 영상이 Blob을 쓰더라도 같은 구간에 새 주소를 돌려주면
			// 다음 입력 때 장면이 src를 다시 걸어 재생과 탐색을 처음으로 돌린다.
			let urls = sceneUrls.get(owner);
			if (!urls) sceneUrls.set(owner, urls = new Map());
			const first = urls.get(url);
			if (first !== undefined) return first;
			urls.set(url, selected);
			return selected;
		}
	});
}
