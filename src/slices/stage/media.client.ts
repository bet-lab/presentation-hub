import type { DerivedMedia } from './boot.model.ts';
import { MediaHash } from './canvas.values.ts';
import { mediaHashOf, readBakedMedia } from './message.wire.ts';
import type { UnsavedFile } from './preview.model.ts';
import { InvalidValue } from './scene-input.values.ts';

// 장면의 media:<sha256> 를 실제 주소로 바꾸는 해석기. 장면 청크마다 configureMedia 로 건다.

export type MediaResolver = (ref: string, owner?: AbortSignal) => string;

/** 같은 청크의 장면은 해석기를 공유한다. 마지막으로 올린 구간 대신 지금 mount·update 하는 구간에 사용을 기록한다. */
export function sceneMedia(resolve: MediaResolver) {
	let owner: AbortSignal | undefined;
	return {
		resolve: (ref: string) => resolve(ref, owner),
		using<T>(signal: AbortSignal, draw: () => T): T {
			const previous = owner;
			owner = signal;
			try {
				return draw();
			} finally {
				owner = previous;
			}
		}
	};
}

/** 허브에서는 /media/<sha256> 다. 허브 서버가 내용 뿌리의 매체를 그 주소로 내준다. */
export function hubMediaResolver(): (ref: string) => string {
	return (ref) => `/media/${mediaHashOf(ref)}`;
}

/**
 * 서버가 고른 파생본으로 주소를 주는 해석기. 장면이 넘긴 참조가 재생용 파생본이 있는 영상 원본이면 그 파생본의 참조로 바꿔
 * inner 에 넘기고, 그 밖의 참조(그림, 파생본이 없는 영상, 꼴이 틀린 글)는 그대로 넘긴다. 장면은 언제나 원본을 가리킨다
 */
export function derivedMediaResolver(derived: DerivedMedia, inner: MediaResolver): MediaResolver {
	return (ref, owner) => {
		const original = MediaHash.parseRef(ref);
		return inner(original instanceof InvalidValue ? ref : derived.playable(original).ref, owner);
	};
}

// 재진입할 때마다 내장 영상을 다시 푼다. 바이트마다 배열 원소를 따로 만들지 않는다.
function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
	if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(text);
	const binary = atob(text);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

/** 한 주소는 한 구간이 여러 번 찾아도 한 번만 쥔다. 창을 떠난 뒤 옛 구간의 해제가 새 주소를 지우지 않는다. */
export function objectUrls() {
	const made = new Map<string, { url: string; users: Set<AbortSignal> }>();
	const release = (event: PageTransitionEvent): void => {
		// 뒤로 가기 캐시에서 돌아오면 장면과 준비 항목이 이 주소들을 그대로 쓴다.
		if (event.persisted) return;
		removeEventListener('pagehide', release);
		for (const { url } of made.values()) URL.revokeObjectURL(url);
		made.clear();
	};
	const address = (key: string, create: () => Blob, owner?: AbortSignal): string => {
		owner?.throwIfAborted();
		let entry = made.get(key);
		if (!entry) {
			entry = { url: URL.createObjectURL(create()), users: new Set() };
			if (made.size === 0) addEventListener('pagehide', release);
			made.set(key, entry);
		}
		if (owner && !entry.users.has(owner)) {
			entry.users.add(owner);
			owner.addEventListener('abort', () => {
				entry.users.delete(owner);
				if (entry.users.size > 0 || made.get(key) !== entry) return;
				made.delete(key);
				URL.revokeObjectURL(entry.url);
				if (made.size === 0) removeEventListener('pagehide', release);
			}, { once: true });
		}
		return entry.url;
	};
	/** 지금 쓰는 구간이 있는 주소 */
	return Object.assign(address, { live: (key: string) => made.get(key)?.url });
}

// blob: 주소만으로는 그림과 영상을 가릴 수 없고, 확인하려고 다시 읽을 까닭도 없다. 조각(#)은 브라우저가 파일을 찾을 때 보지 않는다.
const IMAGE = '#image';
export const imageAddress = (url: string): boolean => url.startsWith('blob:') && url.endsWith(IMAGE);

/**
 * 편집기의 덱이 쓰지만 아직 저장하지 않은 파일에 주소를 준다. 편집기의 미리보기에만 걸고, 나머지 매체는 inner로 간다.
 * 저장이 끝나 편집기가 그 파일을 더 넘기지 않아도 그리던 구간의 주소는 그 구간을 내릴 때까지 같다.
 */
export function unsavedMediaResolver(inner: MediaResolver) {
	const address = objectUrls();
	const images = new Set<string>();
	let files: ReadonlyMap<string, Blob> = new Map();
	const resolve: MediaResolver = (ref, owner) => {
		const file = files.get(ref);
		if (file && !file.type.startsWith('video/')) images.add(ref);
		const url = file && owner ? address(ref, () => file, owner) : address.live(ref);
		return url ? url + (images.has(ref) ? IMAGE : '') : inner(ref, owner);
	};
	return {
		resolve,
		/** 다음에 그릴 덱의 파일로 바꾼다 */
		replace(next: readonly UnsavedFile[]): void {
			files = new Map(next.map(({ media, file }) => [media.ref, file]));
		}
	};
}

/** 구운 HTML에서 옆 파일과 data 주소는 그대로 쓴다. 내장 영상 바이트는 첫 사용 때 풀고 마지막 구간이 내려가면 주소를 놓는다. */
export function bakedMediaResolver(table: unknown): MediaResolver {
	const entries = readBakedMedia(table);
	if (entries === null) throw new Error('구운 HTML 의 매체 표 꼴이 맞지 않다');
	const address = objectUrls();
	return (ref, owner) => {
		const hex = mediaHashOf(ref);
		const entry = entries.get(hex);
		if (entry === undefined) throw new Error(`구운 HTML 에 없는 매체다: ${ref}`);
		if ('url' in entry) return entry.url;
		return address(hex, () => new Blob([decodeBase64(entry.base64)], { type: entry.type }), owner);
	};
}
