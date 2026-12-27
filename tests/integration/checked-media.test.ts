/** 저장 검사는 끝까지 읽어 확인한 기기 매체를 파일이 그대로인 동안 다시 읽지 않는다. 바뀐 것은 다음 확인이 거절한다. */
import { link, mkdir, rename, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { expect, it, onTestFinished, vi } from 'vitest';
import { checkedOnce } from '../../src/slices/media/checked-media.server.ts';
import { openMediaShelf } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { deviceMedia, objectAt, sha256 } from '../helpers/media-add.ts';

const HOUR = 60 * 60 * 1000;
const PAST = new Date('2026-12-01T00:00:00Z');
const later = (ms: number) => { vi.setSystemTime(Date.now() + ms); };

async function folder() {
	const { dir, cleanup } = await tempDir('ph-checked-media-');
	onTestFinished(async () => {
		vi.useRealTimers();
		await cleanup();
	});
	vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
	return dir;
}

async function one() {
	const dir = await folder();
	const file = join(dir, 'object');
	await writeFile(file, '원본');
	await utimes(file, PAST, PAST);
	const meta = { size: Buffer.byteLength('원본'), type: 'image/png' };
	const read = vi.fn(async (): Promise<string | null> => file);
	/** 확인 한 번의 답과 그때 바이트를 읽었는지. */
	const check = async (as = meta) => {
		read.mockClear();
		return [await checkedOnce(dir, file, as, read), read.mock.calls.length];
	};
	return { dir, file, meta, read, check };
}

it('방금 놓은 파일은 다시 읽고, 그 뒤로는 그대로인 매체를 읽지 않으며, 하루가 지나거나 시계가 뒤로 가면 다시 읽는다', async () => {
	const { check } = await one();
	expect(await check()).toEqual([true, 1]);
	expect(await check()).toEqual([true, 1]);
	later(HOUR);
	expect(await check()).toEqual([true, 1]);
	expect(await check()).toEqual([true, 0]);
	later(23 * HOUR);
	expect(await check()).toEqual([true, 0]);
	later(HOUR);
	expect(await check()).toEqual([true, 1]);
	expect(await check()).toEqual([true, 0]);
	later(-2 * HOUR);
	expect(await check()).toEqual([true, 1]);
});

it.each<[string, (file: string, aside: string) => Promise<void>]>([
	['같은 길이로 고치고 수정 시각을 되돌린 파일', async (file) => {
		await writeFile(file, '훼손');
		await utimes(file, PAST, PAST);
	}],
	['길이와 수정 시각이 같은 다른 파일로 바꿔치기한 파일', async (file, aside) => {
		await writeFile(aside, '훼손');
		await utimes(aside, PAST, PAST);
		await rename(aside, file);
	}],
	['같은 원문을 가리키는 링크로 바꾼 파일', async (file, aside) => {
		await rename(file, aside);
		await symlink(aside, file);
	}],
	['이름이 둘이 된 파일', link],
	['지운 파일', unlink]
])('확인한 매체도 바뀌면 다시 읽고, 거절한 뒤에는 기억이 되살아나지 않는다. %s', async (_, edit) => {
	const { dir, file, read, check } = await one();
	later(HOUR);
	await check();
	expect(await check()).toEqual([true, 0]);
	await edit(file, join(dir, 'aside'));
	read.mockResolvedValue(null);
	expect(await check()).toEqual([false, 1]);
	later(HOUR);
	expect(await check()).toEqual([false, 1]);
});

it('다른 크기나 형식을 적은 메타, 읽는 사이 바뀐 파일, 다른 자리에서 찾은 매체는 확인한 것으로 보지 않는다', async () => {
	const { dir, file, meta, read, check } = await one();
	later(HOUR);
	for (const wrong of [{ size: meta.size + 1 }, { type: 'image/webp' }]) {
		await check();
		expect(await check()).toEqual([true, 0]);
		expect(await check({ ...meta, ...wrong })).toEqual([true, 1]);
	}
	await check();
	later(25 * HOUR);
	read.mockImplementation(async () => {
		await utimes(file, new Date(), PAST);
		return file;
	});
	await check();
	expect(await check()).toEqual([true, 1]);
	read.mockImplementation(async () => join(dir, 'elsewhere'));
	await check();
	expect(await check()).toEqual([true, 1]);
});

it('기기의 자리가 밖의 예제를 가리키는 링크이면 예제를 확인한 답을 기기의 것으로 기억하지 않는다', async () => {
	const dir = await folder();
	const [contentRoot, hubRoot] = ['content', 'hub'].map((name) => join(dir, name));
	for (const root of [contentRoot, hubRoot]) await mkdir(root);
	await gitIn(contentRoot)('init', '-q', '-b', 'main');
	const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><!--예제--></svg>');
	const sha = sha256(bytes);
	const place = async (file: string) => {
		await mkdir(dirname(file), { recursive: true });
		return file;
	};
	const example = await place(objectAt(join(hubRoot, 'examples/content/media'), sha));
	await writeFile(example, bytes);
	await symlink(example, await place(objectAt(deviceMedia(contentRoot), sha)));
	later(HOUR);
	const verified = () =>
		openMediaShelf({ contentRoot, hubRoot }, { readCheckout }).verified(sha, { size: bytes.length, type: 'image/svg+xml' });
	expect(await verified()).toBe(true);
	expect(await verified()).toBe(true);
	// 내용이 추적하는 매체가 예제보다 먼저다
	const broken = Buffer.from(bytes);
	broken[broken.length - 1] ^= 1;
	await writeFile(await place(objectAt(join(contentRoot, 'media'), sha)), broken);
	expect(await verified()).toBe(false);
});

it('확인한 뒤 기기의 매체 폴더가 다른 곳을 가리키고 그 안의 이름만 앞의 파일로 이어지면 거절한다. 정수가 아닌 크기도 거절한다', async () => {
	const dir = await folder();
	const [contentRoot, hubRoot, first, second] = ['content', 'hub', 'first', 'second'].map((name) => join(dir, name));
	for (const root of [contentRoot, hubRoot]) await mkdir(root);
	await gitIn(contentRoot)('init', '-q', '-b', 'main');
	const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
	const sha = sha256(bytes);
	const objects = dirname(dirname(objectAt(deviceMedia(contentRoot), sha)));
	const [real, name] = [first, second].map((root) => join(root, sha.slice(0, 2), sha));
	for (const file of [objects, real, name]) await mkdir(dirname(file), { recursive: true });
	await writeFile(real, bytes);
	await symlink(real, name);
	await symlink(first, objects);
	later(HOUR);
	const verified = (size = bytes.length) =>
		openMediaShelf({ contentRoot, hubRoot }, { readCheckout }).verified(sha, { size, type: 'image/svg+xml' });
	expect(await verified()).toBe(true);
	expect(await verified()).toBe(true);
	expect(await verified(1.5)).toBe(false);
	await unlink(objects);
	await symlink(second, objects);
	expect(await verified()).toBe(false);
});

it('그림과 문서 모두, 확인한 뒤에 같은 길이로 상한 원본을 다음 저장의 창구가 거절한다', async () => {
	const dir = await folder();
	const contentRoot = join(dir, 'content');
	for (const name of ['content', 'hub']) await mkdir(join(dir, name));
	await gitIn(contentRoot)('init', '-q', '-b', 'main');
	const pdf = await PDFDocument.create();
	pdf.addPage([1280, 720]);
	const media = [
		{ type: 'image/svg+xml', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><!--가--></svg>') },
		{ type: 'application/pdf', bytes: Buffer.from(await pdf.save()) }
	];
	for (const { type, bytes } of media) {
		const sha = sha256(bytes);
		const file = objectAt(deviceMedia(contentRoot), sha);
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, bytes);
		await utimes(file, PAST, PAST);
		later(HOUR);
		// 창구는 저장마다 새로 연다
		const verified = (size = bytes.length) =>
			openMediaShelf({ contentRoot, hubRoot: join(dir, 'hub') }, { readCheckout }).verified(sha, { size, type });
		expect(await verified(), type).toBe(true);
		expect(await verified(), type).toBe(true);
		expect(await verified(bytes.length + 1), type).toBe(false);
		expect(await verified(), type).toBe(true);
		const broken = Buffer.from(bytes);
		broken[broken.length - 1] ^= 1;
		await writeFile(file, broken);
		await utimes(file, PAST, PAST);
		expect(await verified(), type).toBe(false);
		await writeFile(file, bytes);
		expect(await verified(), type).toBe(true);
	}
});
