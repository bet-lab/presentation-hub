// 구운 파일(index.html)에서 데이터와 매체를 읽는다. 굽기(scripts/bake)가 쓰고 셸이 읽는다.
import type { MediaRef } from '../scene-kit/types.ts';

// 열쇠는 sha256 이다. b64 는 HTML 안에 넣은 매체의 내용이고, url 은 index.html 옆 media/ 의 상대 주소다.
export type BakedMediaTable = Record<string, { type: string; b64?: string; url?: string }>;
// ph-media 의 내용. videoAs 는 HTML 안에 넣은 영상을 어떤 주소로 넘길지다.
export type BakedMediaPayload = { videoAs: 'data-url' | 'blob-url'; table: BakedMediaTable };

// 데이터와 매체를 담는 <script type="application/json"> 의 id
export const BAKED_DATA_ID = 'ph-data';
export const BAKED_MEDIA_ID = 'ph-media';

export function readBakedPayload(doc: Document): { data: unknown; media: BakedMediaPayload } {
	const data = readJson(doc, BAKED_DATA_ID);
	const media = readJson(doc, BAKED_MEDIA_ID) as Partial<BakedMediaPayload> | null;
	if (
		typeof media !== 'object' ||
		media === null ||
		(media.videoAs !== 'data-url' && media.videoAs !== 'blob-url') ||
		typeof media.table !== 'object' ||
		media.table === null
	)
		throw new Error(`구운 파일의 #${BAKED_MEDIA_ID} 가 매체 표가 아니다`);
	return { data, media: { videoAs: media.videoAs, table: media.table } };
}

function readJson(doc: Document, id: string): unknown {
	const el = doc.getElementById(id);
	if (!el) throw new Error(`구운 파일에 #${id} 가 없다`);
	return JSON.parse(el.textContent ?? '');
}

// url 이 있으면 그대로 돌려준다. b64 면 그림은 data URL 로, 영상은 videoAs 에 따라 data URL 이나
// Blob 으로 만든 blob URL 로 돌려준다. blob URL 은 해시마다 한 번만 만든다.
export function createBakedMediaResolver(
	t: BakedMediaTable,
	o: { videoAs: 'data-url' | 'blob-url' }
): (ref: MediaRef) => string {
	const blobs = new Map<string, string>();
	return (ref) => {
		const sha = ref.slice('media:'.length);
		const entry = Object.hasOwn(t, sha) ? t[sha] : undefined;
		if (!entry) throw new Error(`구운 파일에 없는 매체다: ${ref}`);
		if (entry.url !== undefined) return entry.url;
		if (entry.b64 === undefined) throw new Error(`구운 파일에 매체의 내용이 없다: ${ref}`);
		if (o.videoAs === 'data-url' || !entry.type.startsWith('video/')) return `data:${entry.type};base64,${entry.b64}`;
		let url = blobs.get(sha);
		if (url === undefined) {
			url = URL.createObjectURL(new Blob([decodeBase64(entry.b64)], { type: entry.type }));
			blobs.set(sha, url);
		}
		return url;
	};
}

function decodeBase64(b64: string): Uint8Array<ArrayBuffer> {
	const bin = atob(b64);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	return bytes;
}
