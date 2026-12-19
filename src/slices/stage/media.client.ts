import type { DerivedMedia } from './boot.model.ts';
import { MediaHash } from './canvas.values.ts';
import { mediaHashOf, readBakedMedia, type BakedMediaJson } from './message.wire.ts';
import { InvalidValue } from './scene-input.values.ts';

// 장면의 media:<sha256> 를 실제 주소로 바꾸는 해석기. 장면 청크마다 configureMedia 로 건다.

/** 허브에서는 /media/<sha256> 다. 허브 서버가 내용 뿌리의 매체를 그 주소로 내준다. */
export function hubMediaResolver(): (ref: string) => string {
	return (ref) => `/media/${mediaHashOf(ref)}`;
}

/**
 * 서버가 고른 파생본으로 주소를 주는 해석기. 장면이 넘긴 참조가 재생용 파생본이 있는 영상 원본이면 그 파생본의 참조로 바꿔
 * inner 에 넘기고, 그 밖의 참조(그림, 파생본이 없는 영상, 꼴이 틀린 글)는 그대로 넘긴다. 장면은 언제나 원본을 가리킨다
 */
export function derivedMediaResolver(derived: DerivedMedia, inner: (ref: string) => string): (ref: string) => string {
	return (ref) => {
		const original = MediaHash.parseRef(ref);
		return inner(original instanceof InvalidValue ? ref : derived.playable(original).ref);
	};
}

const decodeBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/**
 * 구운 HTML 의 매체 표로 주소를 준다. data URL 과 옆 파일은 적힌 주소 그대로다. base64 로 든 바이트는 처음 쓰일 때
 * 이 창의 blob URL 로 바꾸고, 같은 해시에는 같은 주소를 준다. 창을 떠날 때(pagehide) 만든 주소를 모두 푼다.
 */
export function bakedMediaResolver(table: BakedMediaJson): (ref: string) => string {
	const entries = readBakedMedia(table);
	if (entries === null) throw new Error('구운 HTML 의 매체 표 꼴이 맞지 않다');
	const made = new Map<string, string>();
	const release = (): void => {
		for (const url of made.values()) URL.revokeObjectURL(url);
		made.clear();
	};
	return (ref) => {
		const hex = mediaHashOf(ref);
		const entry = entries.get(hex);
		if (entry === undefined) throw new Error(`구운 HTML 에 없는 매체다: ${ref}`);
		if ('url' in entry) return entry.url;
		const existing = made.get(hex);
		if (existing !== undefined) return existing;
		const url = URL.createObjectURL(new Blob([decodeBase64(entry.base64)], { type: entry.type }));
		if (made.size === 0) addEventListener('pagehide', release, { once: true });
		made.set(hex, url);
		return url;
	};
}
