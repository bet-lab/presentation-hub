import { join } from 'node:path';
import * as v from 'valibot';

// 매체 목록(media/manifest.jsonl)의 한 줄(12절). 파생본은 of(원본 해시)와 role 을 적는다.
export type MediaRecord = {
	sha256: string;
	size: number;
	type: string;
	name: string;
	at: string;
	of?: string;
	role?: 'play' | 'poster' | 'webp' | 'avif';
};

export class ManifestError extends Error {
	override name = 'ManifestError';
	readonly line: number;

	constructor(line: number, why: string) {
		super(`매체 목록 ${line}번째 줄: ${why}`);
		this.line = line;
	}
}

// 매체 파일의 확장자. 목록의 형식이 이 표에 없으면 그 줄을 받지 않는다(파일 이름을 정할 수 없다).
const EXTENSIONS: Readonly<Record<string, string>> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/webp': 'webp',
	'image/avif': 'avif',
	'image/gif': 'gif',
	'image/svg+xml': 'svg',
	'video/mp4': 'mp4',
	'video/webm': 'webm',
	'video/quicktime': 'mov'
};

const SHA256 = /^[0-9a-f]{64}$/;

const RecordSchema = v.object({
	sha256: v.pipe(v.string(), v.regex(SHA256, 'sha256 은 소문자 16진수 64자다')),
	size: v.pipe(v.number(), v.integer(), v.minValue(0)),
	type: v.picklist(Object.keys(EXTENSIONS), '모르는 형식이다'),
	name: v.string(),
	at: v.pipe(v.string(), v.isoTimestamp('at 은 ISO 시각이다')),
	of: v.optional(v.pipe(v.string(), v.regex(SHA256, 'of 는 소문자 16진수 64자다'))),
	role: v.optional(v.picklist(['play', 'poster', 'webp', 'avif']))
});

// 줄마다 JSON 하나. 빈 줄은 건너뛰고, 잘못된 줄은 줄 번호(1부터)와 함께 ManifestError 로 알린다.
export function parseManifest(text: string): MediaRecord[] {
	const records: MediaRecord[] = [];
	for (const [i, raw] of text.split(/\r?\n/).entries()) {
		const line = raw.trim();
		if (line === '') continue;
		let value: unknown;
		try {
			value = JSON.parse(line);
		} catch {
			throw new ManifestError(i + 1, 'JSON 이 아니다');
		}
		const r = v.safeParse(RecordSchema, value);
		if (!r.success) throw new ManifestError(i + 1, r.issues.map((x) => x.message).join('; '));
		records.push(r.output);
	}
	return records;
}

// <mediaDir>/objects/<sha 앞 두 자>/<sha>.<확장자>
export function objectPath(mediaDir: string, r: MediaRecord): string {
	const ext = Object.hasOwn(EXTENSIONS, r.type) ? EXTENSIONS[r.type] : undefined;
	if (!ext) throw new Error(`매체 형식의 확장자를 모른다: ${r.type}`);
	return join(mediaDir, 'objects', r.sha256.slice(0, 2), `${r.sha256}.${ext}`);
}
