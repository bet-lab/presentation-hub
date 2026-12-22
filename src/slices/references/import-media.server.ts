/** 입력 경로·주소는 원본을 읽는 동안에만 쓰고, 저장 계획에는 바이트로 확인한 원본 해시를 넣는다. */
import { createHash } from 'node:crypto';
import { readOriginal } from './import-files.server.ts';
import type { ImportedRow } from './import.wire.ts';
import { openWeb, readWebBody, webUrl, type WebCollectionOptions } from './site-network.server.ts';

/** 매체 슬라이스의 준비 결과. 같은 파생본이 여러 원본에 딸릴 수 있다. */
type MediaPlan = {
	added: { name: string; ref: string; type: string; size: number }[];
	files: { path: string; text: string }[];
};
/** 입력의 순서와 원본 바이트를 보존하는 기기 매체 포트다. */
export type PrepareImportMedia = (inputs: readonly {name:string; bytes:Uint8Array}[]) => Promise<MediaPlan>;
/** 포스터와 캡처를 표시 순으로 두고 영상이 있을 때만 recording을 적는다. */
export type ImportedMedia = { captures: string[]; recording?: string };

const maxBytes = 512 * 1024 * 1024;

/** 폴더가 외부 주소이면 원본과 같은 방식으로 파일 이름을 잇고 매 이동마다 수집기의 주소 검사를 거친다. */
async function bytesOf(app: string, path: string, options: WebCollectionOptions) {
	if (!/^https?:\/\//i.test(path)) return readOriginal(app, 'static/' + path, maxBytes);
	const { response } = await openWeb(webUrl(path), options);
	try {
		if (response.statusCode !== 200 || Number(response.headers['content-length']) > maxBytes) {
			throw new Error('원본 매체 전체를 받을 수 없습니다.');
		}
		return await readWebBody(response, maxBytes, { transferred: maxBytes, decoded: maxBytes });
	} finally {
		response.destroy();
	}
}

/** 긴 목록 하나가 기기의 녹화 전체를 메모리에 올리지 않도록 작은 묶음으로 준비하되 계획은 하나만 낸다. */
export async function importMedia(
	app: string, rows: ImportedRow[], options: WebCollectionOptions, prepare: PrepareImportMedia
) {
	const files = new Map<string, string>();
	const added: MediaPlan['added'] = [];
	const refs = new Map<string, string>();
	const inputs: {name:string; bytes:Uint8Array; ref:string; mime:string}[] = [];
	const known = new Map<string, string>();
	let size = 0;

	/** 같은 메타와 관계는 한 번만 싣는다. 준비된 바이트와 사용처가 어긋나면 전체를 거절한다. */
	async function flush() {
		if (!inputs.length) return;
		const plan = await prepare(inputs.map(({ name, bytes }) => ({ name, bytes })));
		if (plan.added.length !== inputs.length) throw new Error('들인 참고 매체의 수가 다릅니다.');
		for (const [i, input] of inputs.entries()) {
			const actual = plan.added[i];
			if (actual.name !== input.name || actual.ref !== input.ref || actual.size !== input.bytes.byteLength ||
				!actual.type.startsWith(input.mime)) throw new Error('참고 매체의 해시나 형식이 다릅니다.');
			added.push(actual);
		}
		for (const { path, text } of plan.files) {
			if (files.has(path) && files.get(path) !== text) throw new Error('같은 매체의 메타가 다릅니다.');
			files.set(path, text);
		}
		size = 0;
		inputs.length = 0;
	}

	/** 같은 주소는 한 번 읽고 같은 원본은 한 번만 인코딩한다. 파일 이름을 커밋에 유출하지 않는다. */
	async function original(dir: string, file: string, mime: string) {
		const path = dir + '/' + file;
		let ref = refs.get(path);
		if (!ref) {
			if (refs.size >= 20_000) throw new Error('매체가 너무 많습니다. 묶음을 나누어 가져오세요.');
			const bytes = await bytesOf(app, path, options);
			ref = 'media:' + createHash('sha256').update(bytes).digest('hex');
			if (!known.has(ref)) {
				known.set(ref, mime);
				inputs.push({ name: 'ref-' + ref.slice(6), bytes, ref, mime });
				size += bytes.length;
				if (size >= 64 * 1024 * 1024 || inputs.length >= 128) await flush();
			}
			refs.set(path, ref);
		}
		if (known.get(ref) !== mime) throw new Error('녹화와 그림에 같은 원본을 쓸 수 없습니다.');
		return ref;
	}

	const byRow = new Map<ImportedRow, ImportedMedia>();
	for (const row of rows) {
		const { dir, poster, stills, clip } = row.entry.media;
		const pictures = new Set([await original(dir, poster, 'image/')]);
		for (const still of stills ?? []) pictures.add(await original(dir, still.file, 'image/'));
		const recording = clip && await original(dir, clip, 'video/');
		byRow.set(row, { captures: [...pictures], ...(recording && { recording }) });
	}
	await flush();
	return { byRow, media: { added, files: [...files].map(([path, text]) => ({ path, text })) } };
}
