import { mediaReady } from '@presentation-hub/scene-kit/core';
import type { MediaResolver } from './media.client.ts';
import type { Mode } from './scene-input.values.ts';

// 허브의 해시 주소에는 확장자가 없다. 본문을 두 번 받지 않도록 종류만 묻는다. 구운 문서에서는
// 주소 자체가 종류를 알려 준다. 영상만 blob이 되고, 옆 파일 중 확장자 표에 없는 mov는 bin이다.
async function isVideo(url: string, signal: AbortSignal): Promise<boolean> {
	if (url.startsWith('blob:') || url.startsWith('data:video/')) return true;
	if (url.startsWith('data:')) return false;
	if (url.startsWith('media/')) return /\.(mp4|webm|mov|bin)$/.test(url);
	const response = await fetch(url, { method: 'HEAD', signal });
	if (!response.ok) throw new Error(`매체 형식을 읽지 못했다 (${response.status})`);
	return response.headers.get('content-type')?.startsWith('video/') === true;
}

/** 무대에 붙이지 않는다. 마지막 구간이 내려갈 때까지 해독한 요소를 살려 두고, 기다리는 중에도 바로 놓는다. */
async function prepare(doc: Document, url: string, signal: AbortSignal): Promise<void> {
	const video = await isVideo(url, signal);
	if (signal.aborted) return;
	if (!video) {
		const image = doc.createElement('img');
		signal.addEventListener('abort', () => image.removeAttribute('src'), { once: true });
		image.src = url;
		return image.decode();
	}
	const clip = doc.createElement('video');
	clip.muted = true;
	clip.playsInline = true;
	clip.preload = 'auto';
	await new Promise<void>((resolve, reject) => {
		const done = (): void => {
			clip.removeEventListener('loadeddata', done);
			clip.removeEventListener('error', done);
			if (clip.error !== null && !signal.aborted) reject(clip.error);
			else resolve();
		};
		signal.addEventListener('abort', () => {
			done();
			clip.pause();
			clip.removeAttribute('src');
			clip.load();
		}, { once: true });
		clip.addEventListener('loadeddata', done);
		clip.addEventListener('error', done);
		clip.src = url;
	});
}

type Entry = { users: number; stop: AbortController; ready: Promise<void> };

/** 한 화면에서 선언했지만 아직 그리지 않는 매체를 실제 주소별로 한 번만 준비한다. */
export function createPreloads(doc: Document, resolve: MediaResolver) {
	const entries = new Map<string, Entry>();
	return async (target: HTMLElement, refs: readonly string[], mode: Mode, signal: AbortSignal): Promise<void> => {
		// 이미 장면이 붙인 요소의 해독·시각 탐색은 장면의 ready와 update가 기다린다.
		const drawn = new Set([...target.querySelectorAll<HTMLImageElement | HTMLVideoElement>('img,video')]
			.flatMap((el) => [el.getAttribute('src'), el.src, el.currentSrc]));
		const urls = new Set(refs.map((ref) => resolve(ref, signal)));
		const pending: Promise<boolean>[] = [];
		for (const url of urls) {
			if (drawn.has(url) || drawn.has(new URL(url, doc.baseURI).href)) continue;
			let entry = entries.get(url);
			if (!entry) {
				const stop = new AbortController();
				entry = { users: 0, stop, ready: prepare(doc, url, stop.signal) };
				entries.set(url, entry);
			}
			entry.users++;
			signal.addEventListener('abort', () => {
				if (--entry.users !== 0) return;
				entries.delete(url);
				entry.stop.abort();
			}, { once: true });
			// 발표에서 한 파일을 읽지 못해도 다른 파일의 준비를 앞당겨 끝내지 않는다.
			pending.push(mediaReady(entry.ready, mode.name));
		}
		await Promise.all(pending);
	};
}
