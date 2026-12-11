import { MEDIA_REF, type MediaRef } from '../../src/lib/scene-kit/types.ts';
import { objectPath, type MediaRecord } from '../../src/lib/server/media/manifest.ts';

// inline: 매체까지 모두 HTML 한 파일에. folder: 매체는 index.html 옆 media/ 에(10.1절).
export type BakeMode = 'inline' | 'folder';
// file 은 내용의 매체 폴더 안 원본 파일의 경로다.
export type MediaPlanEntry = { sha256: string; type: string; file: string; place: 'embed' | 'file' };

export class BakeMediaError extends Error {
	override name = 'BakeMediaError';
	// 매체 목록에 없는 해시(해시 꼴이 아닌 참조는 그대로)
	readonly notInManifest: string[];
	// 목록에는 있는데 디스크에 없는 파일의 경로
	readonly missingFiles: string[];
	// 실제 경로가 내용의 매체 폴더 밖인 파일(밖을 가리키는 링크 등)의 경로
	readonly outsideStore: string[];
	// 바이트의 sha256 이 매체 목록의 해시와 다른 파일의 경로
	readonly hashMismatch: string[];

	constructor(o: { notInManifest?: string[]; missingFiles?: string[]; outsideStore?: string[]; hashMismatch?: string[] }) {
		const notInManifest = o.notInManifest ?? [];
		const missingFiles = o.missingFiles ?? [];
		const outsideStore = o.outsideStore ?? [];
		const hashMismatch = o.hashMismatch ?? [];
		const lines = [
			...notInManifest.map((x) => `  매체 목록에 없다: ${x}`),
			...missingFiles.map((x) => `  파일이 없다: ${x}`),
			...outsideStore.map((x) => `  매체 폴더 밖의 파일로 풀린다: ${x}`),
			...hashMismatch.map((x) => `  내용이 매체 목록의 해시와 다르다: ${x}`)
		];
		super(`구울 매체를 준비하지 못했다\n${lines.join('\n')}`);
		this.notInManifest = notInManifest;
		this.missingFiles = missingFiles;
		this.outsideStore = outsideStore;
		this.hashMismatch = hashMismatch;
	}
}

// 매체를 어디에 넣을지 정한다. 같은 해시는 처음 나온 차례로 한 번만 둔다.
// 한 곳에서라도 pixels:true 면 그 해시는 pixels:true 다. 픽셀을 읽는 매체는 file:// 에서 다른 파일로 두면
// 브라우저가 픽셀 읽기를 막으므로 folder 에서도 HTML 안에 넣는다.
export function planMedia(i: {
	refs: { ref: MediaRef; pixels: boolean }[];
	manifest: MediaRecord[];
	mediaDir: string;
	mode: BakeMode;
}): MediaPlanEntry[] {
	const pixels = new Map<string, boolean>();
	for (const { ref, pixels: p } of i.refs) pixels.set(ref, (pixels.get(ref) ?? false) || p);

	const records = new Map<string, MediaRecord>();
	for (const r of i.manifest) if (!records.has(r.sha256)) records.set(r.sha256, r);

	const plan: MediaPlanEntry[] = [];
	const notInManifest: string[] = [];
	for (const [ref, px] of pixels) {
		const sha = MEDIA_REF.test(ref) ? ref.slice('media:'.length) : null;
		const record = sha === null ? undefined : records.get(sha);
		if (!record) {
			notInManifest.push(sha ?? ref);
			continue;
		}
		const place = i.mode === 'inline' || px ? 'embed' : 'file';
		plan.push({ sha256: record.sha256, type: record.type, file: objectPath(i.mediaDir, record), place });
	}
	if (notInManifest.length) throw new BakeMediaError({ notInManifest });
	return plan;
}
