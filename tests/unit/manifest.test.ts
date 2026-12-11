import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { ManifestError, objectPath, parseManifest, type MediaRecord } from '../../src/lib/server/media/manifest.ts';

const FIXTURE_MEDIA = fileURLToPath(new URL('../fixtures/content/media/', import.meta.url));

const video: MediaRecord = {
	sha256: 'a'.repeat(64),
	size: 10,
	type: 'video/mp4',
	name: 'clip.mp4',
	at: '2026-12-11T06:00:00Z'
};
const poster: MediaRecord = {
	sha256: 'b'.repeat(64),
	size: 5,
	type: 'image/png',
	name: 'clip.png',
	at: '2026-12-11T06:00:01Z',
	of: 'a'.repeat(64),
	role: 'poster'
};

function caught(f: () => unknown): unknown {
	try {
		f();
	} catch (e) {
		return e;
	}
	return undefined;
}

it('parseManifest reads records and reports the bad line number', () => {
	const lines = [JSON.stringify(video), '', JSON.stringify(poster), ''];
	expect(parseManifest(lines.join('\n'))).toEqual([video, poster]);
	expect(parseManifest(lines.join('\r\n'))).toEqual([video, poster]);

	// 빈 줄도 줄 번호에 센다. 3번째 줄이 JSON 이 아니다.
	const err = caught(() => parseManifest([JSON.stringify(video), '', '{"sha256":', JSON.stringify(poster)].join('\n')));
	expect(err).toBeInstanceOf(ManifestError);
	expect((err as ManifestError).line).toBe(3);
});

it.each([
	['a hash that is not 64 lowercase hex digits', { ...video, sha256: 'A'.repeat(64) }],
	['a negative size', { ...video, size: -1 }],
	['a type without a known extension', { ...video, type: 'application/x-unknown' }],
	['an unknown role', { ...poster, role: 'thumb' }],
	['a missing time', { ...video, at: undefined }]
])('parseManifest reports %s with its line number', (_why, record) => {
	const err = caught(() => parseManifest(`${JSON.stringify(video)}\n${JSON.stringify(record)}\n`));
	expect(err).toBeInstanceOf(ManifestError);
	expect((err as ManifestError).line).toBe(2);
});

it('objectPath puts a record under objects/<first two hex digits>/<sha256>.<extension>', () => {
	expect(objectPath('/m', video)).toBe(join('/m', 'objects', 'aa', `${'a'.repeat(64)}.mp4`));
	expect(objectPath('/m', poster)).toBe(join('/m', 'objects', 'bb', `${'b'.repeat(64)}.png`));
});

it('reads the fixture manifest, whose files exist at their object paths', () => {
	const records = parseManifest(readFileSync(join(FIXTURE_MEDIA, 'manifest.jsonl'), 'utf8'));
	expect(records.map((r) => r.type).toSorted()).toEqual(['image/png', 'video/mp4']);
	for (const r of records) expect(statSync(objectPath(FIXTURE_MEDIA, r)).size).toBe(r.size);
});
