import { mediaReady } from '@presentation-hub/scene-kit/core';
import { objectUrls, type MediaResolver } from './media.client.ts';
import type { Mode } from './scene-input.values.ts';
import { readSource, videoBindings, type Source } from './video-source.client.ts';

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

	const prepare = async (entry: Entry, url: string, direct: Source | null): Promise<void> => {
		const { signal } = entry.stop;
		const targets = () => entry.users.values();
		const videos = videoBindings(doc, url, signal);
		if (!direct) {
			entry.refresh = () => videos.refresh(targets());
			entry.refresh();
		}
		try {
			entry.source = direct ?? await readSource(url, signal, address, videos.drawn);
		} finally {
			// 형식이나 전송에 실패해도 장면의 원래 요소가 오류를 받아 자리 표시를 그릴 수 있게 한다.
			if (!signal.aborted) videos.select(entry.source?.url ?? url, targets());
		}
		if (signal.aborted) return;
		if (entry.source.video) {
			entry.refresh = () => videos.refresh(targets());
			return videos.ready(entry.source.preview);
		}
		entry.refresh = () => {};
		// 장면에 붙은 그림은 그 요소로 해독한다. CSS 배경은 같은 주소의 그림으로 해독을 확인한다.
		const href = new URL(url, doc.baseURI).href;
		for (const target of targets()) {
			const drawn = [...target.querySelectorAll('img')].find((el) => el.src === href || el.currentSrc === href);
			if (drawn) return drawn.decode?.();
		}
		const image = doc.createElement('img');
		signal.addEventListener('abort', () => image.removeAttribute('src'), { once: true });
		image.src = url;
		return image.decode();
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
				const clips = [...target.querySelectorAll<HTMLVideoElement | HTMLSourceElement>('video,video source')]
					.filter((el) => el.src === href);
				// 장면 하나가 이미 읽는 주소는 그대로 쓴다. 여러 요소가 쓸 영상만 크기를 확인한다.
				const clip = clips[0]?.closest('video');
				// 대기 요소만 있으면 장면의 차례를 기다린다. 같은 구간에서 먼저 연결한 요소가
				// 있다면 대기 중인 요소도 함께 쓸 주소를 첫 요청부터 고른다.
				const queued = [...target.querySelectorAll<HTMLVideoElement>('video[data-ph-queued-src]')].some((item) =>
					new URL(item.dataset.phQueuedSrc ?? '', doc.baseURI).href === href
				);
				if (!image && !clip && queued) continue;
				const reads = clip && clip.getAttribute('preload') !== 'none' && clip.getAttribute('preload') !== 'metadata';
				const direct = image ? { video: false, url } : clips.length === 1 && !queued && reads && !shared(url) ? { video: true, url } : null;
				entry = { users: new Map([[signal, target]]), stop: new AbortController(), source: null, ready: Promise.resolve(), refresh: () => {} };
				entries.set(url, entry);
				entry.ready = prepare(entry, url, direct);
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
		const observer = new MutationObserver(() => {
			for (const entry of watching) entry.refresh();
		});
		observer.observe(target, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
		signal.addEventListener('abort', () => observer.disconnect(), { once: true });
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
		resolve(ref: string, owner?: AbortSignal): string {
			const url = resolve(ref, owner);
			return entries.get(url)?.source?.url ?? url;
		}
	});
}
