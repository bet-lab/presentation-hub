/** 저장마다 새로 여는 창구가 앞서 확인한 매체를 다시 읽지 않더라도, 자리나 내용이 바뀐 매체는 다음 확인이 거절한다. */
import { mkdir, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { expect, it, onTestFinished, vi } from 'vitest';
import { openMediaShelf } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { deviceMedia, objectAt, sha256 } from '../helpers/media-add.ts';

const HOUR = 60 * 60 * 1000;
const PAST = new Date('2026-12-01T00:00:00Z');
const later = (ms: number) => { vi.setSystemTime(Date.now() + ms); };

async function folder() {
	const { dir, cleanup } = await tempDir('ph-media-verified-');
	onTestFinished(async () => {
		vi.useRealTimers();
		await cleanup();
	});
	vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
	return dir;
}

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
