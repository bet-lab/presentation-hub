import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readMedia } from '../../src/slices/media/index.server.ts';
import { copyExampleContent, HUB, tempDir } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 허브가 내용 뿌리의 매체를 /media/<sha256> 로 내주는지 본다. 예제 내용의 사본으로 허브를 띄운다.
// 예제 매체는 scripts/examples/make-media.sh 가 만든 영상과 그림이다.

const VIDEO = 'bac39c3ff3e1ab9c6f2502e18d691c2cc9ab8eecb92289d23458a8eae15ef449';
const IMAGE = '9a04f0d0027a98b9717c5a27a61fdf16320f3ee550c3dbeb093bc268de8a73dc';
// 메타도 파일도 없는 해시
const ABSENT = '0'.repeat(64);
// 메타와 파일이 내용 뿌리 밖을 가리키는 링크인 해시
const META_OUTSIDE = `aa${'1'.repeat(62)}`;
const OBJECT_OUTSIDE = `bb${'2'.repeat(62)}`;

const exampleBytes = (sha: string): Promise<Buffer> =>
	readFile(join(HUB, 'examples/content/media/objects', sha.slice(0, 2), sha));

let content: { root: string; cleanup(): Promise<void> };
let outside: { dir: string; cleanup(): Promise<void> };
let hub: Hub;

beforeAll(async () => {
	content = await copyExampleContent();
	outside = await tempDir('ph-media-outside-');
	// 내용 뿌리 밖의 메타와 파일. 내용 뿌리 안에서 링크로 가리킨다
	await writeFile(join(outside.dir, 'meta.json'), `${JSON.stringify({ sha256: META_OUTSIDE, size: 3, type: 'image/png' })}\n`);
	await writeFile(join(outside.dir, 'secret.bin'), 'abc');
	const media = join(content.root, 'media');
	await mkdir(join(media, 'meta/aa'), { recursive: true });
	await mkdir(join(media, 'objects/aa'), { recursive: true });
	await symlink(join(outside.dir, 'meta.json'), join(media, 'meta/aa', `${META_OUTSIDE}.json`));
	await writeFile(join(media, 'objects/aa', META_OUTSIDE), 'abc');
	await mkdir(join(media, 'meta/bb'), { recursive: true });
	await mkdir(join(media, 'objects/bb'), { recursive: true });
	await writeFile(join(media, 'meta/bb', `${OBJECT_OUTSIDE}.json`), `${JSON.stringify({ sha256: OBJECT_OUTSIDE, size: 3, type: 'image/png' })}\n`);
	await symlink(join(outside.dir, 'secret.bin'), join(media, 'objects/bb', OBJECT_OUTSIDE));
	hub = await startHub({ content: content.root });
});

afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
	await outside?.cleanup();
});

describe('/media/<sha256>', () => {
	it('예제 매체를 바이트와 형식 그대로 낸다', async () => {
		for (const [sha, type] of [
			[VIDEO, 'video/mp4'],
			[IMAGE, 'image/png']
		] as const) {
			const res = await fetch(`${hub.url}/media/${sha}`);
			expect(res.status, hub.output()).toBe(200);
			expect(res.headers.get('content-type')).toBe(type);
			expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
			expect(res.headers.get('accept-ranges')).toBe('bytes');
			const expected = await exampleBytes(sha);
			expect(res.headers.get('content-length')).toBe(String(expected.length));
			expect(Buffer.from(await res.arrayBuffer()).equals(expected)).toBe(true);
		}
	});

	it('Range 요청에 206 과 Content-Range 로 답한다', async () => {
		const whole = await exampleBytes(VIDEO);
		const size = whole.length;
		const ranged = async (range: string): Promise<{ status: number; contentRange: string | null; body: Buffer }> => {
			const res = await fetch(`${hub.url}/media/${VIDEO}`, { headers: { range } });
			return { status: res.status, contentRange: res.headers.get('content-range'), body: Buffer.from(await res.arrayBuffer()) };
		};
		// 처음과 끝을 적은 범위, 끝을 적지 않은 범위, 끝에서 센 범위, 파일 끝을 넘는 끝
		for (const [range, start, end] of [
			['bytes=0-99', 0, 99],
			['bytes=100-', 100, size - 1],
			['bytes=-50', size - 50, size - 1],
			[`bytes=10-${size + 1000}`, 10, size - 1]
		] as const) {
			const got = await ranged(range);
			expect(got.status, range).toBe(206);
			expect(got.contentRange, range).toBe(`bytes ${start}-${end}/${size}`);
			expect(got.body.equals(whole.subarray(start, end + 1)), range).toBe(true);
		}
		// 파일 밖에서 시작하는 범위는 416 이고 크기를 알린다
		const beyond = await ranged(`bytes=${size}-`);
		expect(beyond.status).toBe(416);
		expect(beyond.contentRange).toBe(`bytes */${size}`);
		// 읽지 못하는 범위와 여러 범위는 무시하고 전체를 낸다
		for (const range of ['bytes=9-3', 'items=0-1', 'bytes=0-1,4-5']) {
			const got = await ranged(range);
			expect(got.status, range).toBe(200);
			expect(got.body.equals(whole), range).toBe(true);
		}
	});

	it('64자 소문자 16진수가 아니면 404, 내용 뿌리 밖으로 풀리는 링크는 404', async () => {
		for (const sha of [VIDEO.toUpperCase(), VIDEO.slice(1), `${VIDEO}0`, `media:${VIDEO}`, '..%2F..%2Fpackage.json', ABSENT]) {
			const res = await fetch(`${hub.url}/media/${sha}`);
			expect(res.status, sha).toBe(404);
			await res.body?.cancel();
		}
		for (const sha of [META_OUTSIDE, OBJECT_OUTSIDE]) {
			const res = await fetch(`${hub.url}/media/${sha}`);
			expect(res.status, sha).toBe(404);
			expect(await res.text(), sha).not.toContain('abc');
		}
	});

	it('readMedia 는 serveMedia 와 같은 바이트와 형식을 주고, 없는 해시는 null 이다', async () => {
		for (const sha of [VIDEO, IMAGE]) {
			const res = await fetch(`${hub.url}/media/${sha}`);
			const read = await readMedia({ contentRoot: content.root, sha });
			expect(read?.type).toBe(res.headers.get('content-type'));
			expect(Buffer.from(read?.bytes ?? []).equals(Buffer.from(await res.arrayBuffer()))).toBe(true);
		}
		for (const sha of [ABSENT, VIDEO.toUpperCase(), 'x', META_OUTSIDE, OBJECT_OUTSIDE]) {
			expect(await readMedia({ contentRoot: content.root, sha }), sha).toBeNull();
		}
	});
});
