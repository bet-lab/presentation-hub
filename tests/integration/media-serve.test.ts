import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { captureMedia, startCaptureServer } from '../../src/platform/capture-server.server.ts';
import { openMediaShelf } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { copyExampleContent, HUB, tempDir } from '../helpers/build.ts';
import { copyFixtureContent } from '../helpers/content.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 허브가 내용 뿌리의 매체를 /media/<sha256> 로 내주는지 본다. 예제 내용의 사본으로 허브를 띄운다.
// 예제 매체는 scripts/examples/make-media.sh 가 만든 영상과 그림이다.

const VIDEO = 'bac39c3ff3e1ab9c6f2502e18d691c2cc9ab8eecb92289d23458a8eae15ef449';
const IMAGE = '9a04f0d0027a98b9717c5a27a61fdf16320f3ee550c3dbeb093bc268de8a73dc';
// 어디에도 없는 해시
const ABSENT = '0'.repeat(64);
// 받지 않는 형식의 바이트를 둔 해시
const UNSUPPORTED = `aa${'1'.repeat(62)}`;
// 내용 뿌리 밖의 그림을 가리키는 링크인 해시
const OBJECT_OUTSIDE = `bb${'2'.repeat(62)}`;
// 메타 파일 없이 바이트만 둔 그림과 SVG
const NO_META = `cc${'3'.repeat(62)}`;
const SVG = `dd${'4'.repeat(62)}`;
// 한 번에 읽는 크기(64KiB)보다 훨씬 큰 그림
const LARGE = `ee${'5'.repeat(62)}`;
const LARGE_BYTES = 3 * 1024 * 1024 + 123;

const SVG_TEXT = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><script>window.ran = 1</script><rect width="8" height="8"/></svg>\n';
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const NO_SCRIPT = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

const exampleBytes = (sha: string): Promise<Buffer> =>
	readFile(join(HUB, 'examples/content/media/objects', sha.slice(0, 2), sha));

/** PNG 서명으로 시작하고 자리마다 값이 다른 바이트. 범위를 잘못 자르면 달라진다 */
const largeBytes = (): Buffer => {
	const bytes = Buffer.alloc(LARGE_BYTES);
	for (let at = 0; at < bytes.length; at++) bytes[at] = (at * 31 + (at >> 8)) & 0xff;
	bytes.set(PNG_HEAD);
	return bytes;
};

let content: { root: string; cleanup(): Promise<void> };
let outside: { dir: string; cleanup(): Promise<void> };
let hub: Hub;

const put = async (sha: string, bytes: Uint8Array | string): Promise<void> => {
	const dir = join(content.root, 'media/objects', sha.slice(0, 2));
	await mkdir(dir, { recursive: true });
	await writeFile(join(dir, sha), bytes);
};

beforeAll(async () => {
	content = await copyExampleContent();
	outside = await tempDir('ph-media-outside-');
	// 내용 뿌리 밖의 그림. 내용 뿌리 안에서 링크로 가리킨다. 받는 형식이라 밖이라는 까닭만으로 내주지 않는다
	await writeFile(join(outside.dir, 'secret.png'), await exampleBytes(IMAGE));
	await mkdir(join(content.root, 'media/objects/bb'), { recursive: true });
	await symlink(join(outside.dir, 'secret.png'), join(content.root, 'media/objects/bb', OBJECT_OUTSIDE));
	await put(UNSUPPORTED, 'abc');
	await put(NO_META, await exampleBytes(IMAGE));
	await put(SVG, SVG_TEXT);
	await put(LARGE, largeBytes());
	hub = await startHub({ content: content.root });
});

it('썸네일은 같은 이름으로 바이트만 바뀐 매체를 다시 검증한다', async () => {
	const shelf = openMediaShelf({ contentRoot: content.root, hubRoot: HUB }, { readCheckout });
	const original = await exampleBytes(IMAGE);
	expect(await shelf.verified(IMAGE)).toBe(true);
	const edited = Buffer.from(original);
	edited.writeUInt8(edited.readUInt8(edited.length - 1) ^ 1, edited.length - 1);
	try {
		await put(IMAGE, edited);
		expect(await shelf.verified(IMAGE)).toBe(false);
	} finally {
		await put(IMAGE, original);
	}
	expect(await shelf.verified(IMAGE)).toBe(true);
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
			expect(res.headers.get('x-content-type-options')).toBe('nosniff');
			expect(res.headers.get('content-security-policy')).toBe(NO_SCRIPT);
			const expected = await exampleBytes(sha);
			expect(res.headers.get('content-length')).toBe(String(expected.length));
			expect(Buffer.from(await res.arrayBuffer()).equals(expected)).toBe(true);
		}
	});

	it('형식은 바이트의 머리에서 읽는다. 메타 파일이 없는 매체도 내주고, SVG 는 스크립트를 막는 머리와 함께 낸다', async () => {
		const plain = await fetch(`${hub.url}/media/${NO_META}`);
		expect(plain.status).toBe(200);
		expect(plain.headers.get('content-type')).toBe('image/png');
		expect(Buffer.from(await plain.arrayBuffer()).equals(await exampleBytes(IMAGE))).toBe(true);
		const svg = await fetch(`${hub.url}/media/${SVG}`);
		expect(svg.status).toBe(200);
		expect(svg.headers.get('content-type')).toBe('image/svg+xml');
		expect(svg.headers.get('content-security-policy')).toBe(NO_SCRIPT);
		expect(await svg.text()).toBe(SVG_TEXT);
	});

	it('Range 요청에 206 과 Content-Range 로 답한다', async () => {
		const whole = await exampleBytes(VIDEO);
		const size = whole.length;
		const ranged = async (range: string): Promise<{ status: number; headers: Headers; contentRange: string | null; body: Buffer }> => {
			const res = await fetch(`${hub.url}/media/${VIDEO}`, { headers: { range } });
			return { status: res.status, headers: res.headers, contentRange: res.headers.get('content-range'), body: Buffer.from(await res.arrayBuffer()) };
		};
		// 처음과 끝을 적은 범위, 끝을 적지 않은 범위, 끝에서 센 범위, 파일 끝을 넘는 끝, 처음부터 끝까지(bytes=0-)
		for (const [range, start, end] of [
			['bytes=0-99', 0, 99],
			['bytes=100-', 100, size - 1],
			['bytes=-50', size - 50, size - 1],
			[`bytes=10-${size + 1000}`, 10, size - 1],
			['bytes=0-', 0, size - 1]
		] as const) {
			const got = await ranged(range);
			expect(got.status, range).toBe(206);
			expect(got.contentRange, range).toBe(`bytes ${start}-${end}/${size}`);
			expect(got.headers.get('content-length'), range).toBe(String(end - start + 1));
			expect(got.headers.get('content-type'), range).toBe('video/mp4');
			expect(got.body.equals(whole.subarray(start, end + 1)), range).toBe(true);
		}
		// 파일 밖에서 시작하는 범위는 416 이고 크기만 알린다. 형식과 캐시 머리는 달지 않는다
		const beyond = await ranged(`bytes=${size}-`);
		expect(beyond.status).toBe(416);
		expect(beyond.contentRange).toBe(`bytes */${size}`);
		expect(beyond.body).toHaveLength(0);
		for (const name of ['content-type', 'cache-control', 'accept-ranges', 'content-security-policy']) {
			expect(beyond.headers.get(name), name).toBeNull();
		}
		// 읽지 못하는 범위와 여러 범위는 무시하고 전체를 낸다
		for (const range of ['bytes=9-3', 'items=0-1', 'bytes=0-1,4-5']) {
			const got = await ranged(range);
			expect(got.status, range).toBe(200);
			expect(got.body.equals(whole), range).toBe(true);
		}
	});

	it('큰 매체도 전체와 범위를 바이트 그대로 낸다', async () => {
		const whole = largeBytes();
		const all = await fetch(`${hub.url}/media/${LARGE}`);
		expect(all.status).toBe(200);
		expect(all.headers.get('content-length')).toBe(String(LARGE_BYTES));
		expect(Buffer.from(await all.arrayBuffer()).equals(whole)).toBe(true);
		// 읽는 조각의 경계(64KiB)를 걸치는 범위
		const start = 64 * 1024 - 7;
		const end = 2 * 1024 * 1024 + 11;
		const part = await fetch(`${hub.url}/media/${LARGE}`, { headers: { range: `bytes=${start}-${end}` } });
		expect(part.status).toBe(206);
		expect(part.headers.get('content-range')).toBe(`bytes ${start}-${end}/${LARGE_BYTES}`);
		expect(Buffer.from(await part.arrayBuffer()).equals(whole.subarray(start, end + 1))).toBe(true);
	});

	it('본문을 읽다 그만둔 요청 뒤에도 같은 매체를 다시 내준다', async () => {
		const res = await fetch(`${hub.url}/media/${LARGE}`);
		const reader = res.body?.getReader();
		const first = await reader?.read();
		expect(first?.value?.length ?? 0).toBeGreaterThan(0);
		await reader?.cancel();
		const again = await fetch(`${hub.url}/media/${LARGE}`, { headers: { range: 'bytes=-5' } });
		expect(again.status).toBe(206);
		expect(Buffer.from(await again.arrayBuffer()).equals(largeBytes().subarray(LARGE_BYTES - 5))).toBe(true);
	});

	it('64자 소문자 16진수가 아니면 404, 받지 않는 형식의 바이트와 내용 뿌리 밖으로 풀리는 링크도 404', async () => {
		for (const sha of [VIDEO.toUpperCase(), VIDEO.slice(1), `${VIDEO}0`, `media:${VIDEO}`, '..%2F..%2Fpackage.json', ABSENT]) {
			const res = await fetch(`${hub.url}/media/${sha}`);
			expect(res.status, sha).toBe(404);
			await res.body?.cancel();
		}
		const unsupported = await fetch(`${hub.url}/media/${UNSUPPORTED}`);
		expect(unsupported.status).toBe(404);
		expect(await unsupported.text()).not.toContain('abc');
		const linked = await fetch(`${hub.url}/media/${OBJECT_OUTSIDE}`);
		expect(linked.status).toBe(404);
		expect(Buffer.from(await linked.arrayBuffer()).includes(Buffer.from(PNG_HEAD))).toBe(false);
	});
});

describe('매체를 읽는 창구', () => {
	it('read 는 /media/ 와 같은 바이트와 형식을 주고, 없는 해시는 null 이다', async () => {
		const shelf = openMediaShelf({ contentRoot: content.root, hubRoot: HUB }, { readCheckout });
		for (const sha of [VIDEO, IMAGE, SVG]) {
			const res = await fetch(`${hub.url}/media/${sha}`);
			const read = await shelf.read(sha);
			expect(read?.type).toBe(res.headers.get('content-type'));
			expect(Buffer.from(read?.bytes ?? []).equals(Buffer.from(await res.arrayBuffer()))).toBe(true);
			expect(await shelf.has(sha), sha).toBe(true);
		}
		for (const sha of [ABSENT, VIDEO.toUpperCase(), 'x', UNSUPPORTED, OBJECT_OUTSIDE]) {
			expect(await shelf.read(sha), sha).toBeNull();
			expect(await shelf.has(sha), sha).toBe(false);
		}
	});

	it('200 과 206 의 본문을 한 번에 읽는 크기(64KiB)의 조각으로 흘려 낸다', async () => {
		const shelf = openMediaShelf({ contentRoot: content.root, hubRoot: HUB }, { readCheckout });
		const whole = largeBytes();
		const chunksOf = async (range: string | null): Promise<Uint8Array[]> => {
			const res = await shelf.serve(LARGE, range);
			const reader = res.body?.getReader();
			const chunks: Uint8Array[] = [];
			for (let next = await reader?.read(); next !== undefined && !next.done; next = await reader?.read()) chunks.push(next.value);
			return chunks;
		};
		const all = await chunksOf(null);
		expect(all.length).toBe(Math.ceil(LARGE_BYTES / (64 * 1024)));
		expect(Math.max(...all.map((chunk) => chunk.length))).toBe(64 * 1024);
		expect(Buffer.concat(all).equals(whole)).toBe(true);
		const part = await chunksOf('bytes=100-200099');
		expect(part.length).toBe(Math.ceil(200_000 / (64 * 1024)));
		expect(Buffer.concat(part).equals(whole.subarray(100, 200_100))).toBe(true);
	});

	it('본문을 읽지 않은 응답과 읽다 그만둔 응답은 파일을 열어 둔 채로 남기지 않는다', async () => {
		const shelf = openMediaShelf({ contentRoot: content.root, hubRoot: HUB }, { readCheckout });
		// 이 프로세스가 열어 둔 파일의 수
		const openFiles = async (): Promise<number> => (await readdir('/dev/fd')).length;
		const before = await openFiles();
		const unread: Response[] = [];
		for (let turn = 0; turn < 40; turn++) {
			// 읽지 않은 응답은 파일을 열지 않는다
			unread.push(await shelf.serve(LARGE, null));
			const started = await shelf.serve(LARGE, 'bytes=10-');
			const reader = started.body?.getReader();
			expect((await reader?.read())?.value?.length).toBe(64 * 1024);
			await reader?.cancel();
			// 그만둔 뒤에는 더 읽히지 않는다
			expect((await reader?.read())?.done).toBe(true);
		}
		expect(await openFiles()).toBeLessThanOrEqual(before);
		for (const res of unread) await res.body?.cancel();
		expect(await openFiles()).toBeLessThanOrEqual(before);
	});
});

describe('매체를 찾는 곳', () => {
	it('예제 내용이 아닌 내용 폴더를 가리킨 허브가 허브 기본 장면의 미리보기 매체를 내준다', async () => {
		// 시험용 내용에는 예제 매체가 없다. 허브 체크아웃의 예제 매체 폴더에서 찾아 낸다
		const fixture = await copyFixtureContent();
		const other = await startHub({ content: fixture.root });
		try {
			for (const sha of [VIDEO, IMAGE]) {
				const head = sha.slice(0, 2);
				await expect(readFile(join(fixture.root, 'media/objects', head, sha))).rejects.toThrow();
				const res = await fetch(`${other.url}/media/${sha}`);
				expect(res.status, other.output()).toBe(200);
				expect(Buffer.from(await res.arrayBuffer()).equals(await exampleBytes(sha))).toBe(true);
			}
			const absent = await fetch(`${other.url}/media/${ABSENT}`);
			expect(absent.status).toBe(404);
			await absent.body?.cancel();
		} finally {
			await other.close();
			await fixture.cleanup();
		}
	});

	it('내용 폴더의 매체가 예제 매체보다 먼저다', async () => {
		// 같은 해시 이름에 다른 바이트를 둔 내용 폴더(이름을 믿는 허브는 먼저 찾은 것을 낸다)
		const copy = await copyExampleContent();
		try {
			await writeFile(join(copy.root, 'media/objects', IMAGE.slice(0, 2), IMAGE), Buffer.from([...PNG_HEAD, 1, 2, 3]));
			const shelf = openMediaShelf({ contentRoot: copy.root, hubRoot: HUB }, { readCheckout });
			expect((await shelf.read(IMAGE))?.bytes.length).toBe(PNG_HEAD.length + 3);
		} finally {
			await copy.cleanup();
		}
	});
});

describe('PDF와 장면 검사의 캡처 서버', () => {
	it('허브와 같은 범위만 읽어 200·206·416을 내고 매체 응답도 저장하지 않는다', async ({ onTestFinished }) => {
		const shelf = openMediaShelf({ hubRoot: HUB, contentRoot: content.root }, { readCheckout });
		const server = await startCaptureServer({ generationDir: content.root, generationId: 'test', serveMedia: captureMedia(shelf.serve) });
		onTestFinished(server.close);
		const url = new URL(`/media/${LARGE}`, server.add(''));
		for (const range of [null, 'bytes=65533-131074', 'bytes=-7', `bytes=${LARGE_BYTES}-`]) {
			const headers: Record<string, string> = range === null ? {} : { range };
			const res = await fetch(url, { headers });
			const live = await fetch(`${hub.url}/media/${LARGE}`, { headers });
			expect(res.status).toBe(live.status);
			expect(res.headers.get('cache-control')).toBe('no-store');
			for (const name of ['content-type', 'accept-ranges', 'content-range', 'content-security-policy']) {
				expect(res.headers.get(name)).toBe(live.headers.get(name));
			}
			if (res.status !== 416) expect(res.headers.get('content-length')).toBe(live.headers.get('content-length'));
			expect(Buffer.from(await res.arrayBuffer()).equals(Buffer.from(await live.arrayBuffer()))).toBe(true);
		}
	});

	it('HEAD는 본문을 읽지 않고 요청 중단은 읽던 흐름까지 취소한다', async ({ onTestFinished }) => {
		let pulls = 0;
		let cancels = 0;
		const server = await startCaptureServer({
			generationDir: content.root,
			generationId: 'test',
			serveMedia: async () => ({
				status: 200,
				headers: { 'content-type': 'video/mp4', 'content-length': '1024' },
				body: new ReadableStream<Uint8Array>({
					pull(controller) {
						if (++pulls === 1) controller.enqueue(new Uint8Array(128));
					},
					cancel() {
						cancels++;
					}
				}, { highWaterMark: 0 })
			})
		});
		onTestFinished(server.close);
		const url = new URL(`/media/${VIDEO}`, server.add(''));
		const head = await fetch(url, { method: 'HEAD' });
		expect(head.headers.get('content-length')).toBe('1024');
		expect([pulls, cancels]).toEqual([0, 1]);
		const res = await fetch(url);
		const reader = res.body?.getReader();
		expect((await reader?.read())?.value?.length).toBe(128);
		await reader?.cancel();
		await expect.poll(() => cancels, { timeout: 3000 }).toBe(2);
	});
});
