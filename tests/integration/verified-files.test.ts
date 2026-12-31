/** 저장마다 되풀이하는 확인은 파일이 그대로인 동안만 건너뛴다. */
import { mkdir, mkdtemp, realpath, rename, rm, utimes, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { prepareContentMedia } from '../../src/slices/media/index.server.ts';
import { fakeMedia, PNG_HEAD, sha256 } from '../helpers/media-add.ts';
import { MediaType } from '../../src/slices/media/media-hash.values.ts';
import { verifiedType } from '../../src/slices/media/verified-files.server.ts';

const HOUR = 60 * 60 * 1000;
let file: string;
const read = vi.fn(async (): Promise<MediaType | null> => MediaType.PDF);
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
/** 이번 확인이 파일을 읽었는지 */
const reads = async (sha = 'a') => {
	read.mockClear();
	await verifiedType(file, sha, read);
	return read.mock.calls.length === 1;
};

beforeEach(async () => {
	const dir = await mkdtemp(join(tmpdir(), 'ph-verified-'));
	file = join(dir, 'object');
	await writeFile(file, '원본');
	vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
	onTestFinished(async () => {
		vi.useRealTimers();
		await rm(dir, { recursive: true });
	});
});

it('방금 바뀐 파일은 기억하지 않고, 시간이 지난 뒤 읽은 것만 다음부터 건너뛴다', async () => {
	expect(await reads()).toBe(true);
	later(HOUR);
	expect(await reads()).toBe(true);
	expect(await reads()).toBe(false);
	expect(await reads('b')).toBe(true);
});

it('하루가 지나면 그대로인 파일도 다시 읽는다', async () => {
	later(HOUR);
	expect(await reads()).toBe(true);
	later(24 * HOUR);
	expect(await reads()).toBe(true);
});

it('크기와 수정 시각을 되돌린 편집과 바꿔치기, 삭제를 알아챈다', async () => {
	const { atime, mtime } = await stat(file);
	later(HOUR);
	expect(await reads()).toBe(true);
	await writeFile(file, '변조');
	await utimes(file, atime, mtime);
	expect(await reads()).toBe(true);
	expect(await reads()).toBe(false);
	await writeFile(file + '.new', '변조');
	await rename(file + '.new', file);
	expect(await reads()).toBe(true);
	expect(await reads()).toBe(false);
	await rm(file);
	expect(await reads()).toBe(true);
});

it('통과하지 못한 답은 기억하지 않는다', async () => {
	later(HOUR);
	read.mockResolvedValueOnce(null);
	expect(await verifiedType(file, 'a', read)).toBeNull();
	expect(await reads()).toBe(true);
});

it('겹친 확인은 한 번만 읽고 미리 한 확인이 실패하면 저장이 다시 읽는다', async () => {
	later(HOUR);
	for (const success of [true, false]) {
		const start = Promise.withResolvers<void>();
		const stop = Promise.withResolvers<void>();
		const warm = verifiedType(file, String(success), async () => {
			start.resolve();
			await stop.promise;
			return success ? MediaType.PDF : null;
		});
		await start.promise;
		read.mockClear();
		const save = verifiedType(file, String(success), read);
		await new Promise((resolve) => setTimeout(resolve, 50));
		stop.resolve();
		await warm;
		expect(await save).toBe(MediaType.PDF);
		expect(read).toHaveBeenCalledTimes(success ? 0 : 1);
	}
});

it('덱과 참고에 쓴 원본만 커밋의 메타로 미리 확인한다', async () => {
	const root = await realpath(dirname(file));
	const media = await Promise.all([1, 2, 3].map(async () => {
		const bytes = fakeMedia(PNG_HEAD);
		const hash = sha256(bytes);
		const folder = hash.slice(0, 2);
		const object = join(root, 'media/objects', folder, hash);
		await mkdir(dirname(object), { recursive: true });
		await writeFile(object, bytes);
		const meta = Buffer.from(JSON.stringify({ sha256: hash, size: bytes.length, type: 'image/png' }));
		return { object, hash, file: { path: 'media/meta/' + folder + '/' + hash + '.json', bytes: meta, mode: '100644' } };
	}));
	later(HOUR);
	await prepareContentMedia({ hubRoot: root, contentRoot: root }, [media[0].hash], {
		ok: true, mediaUses: [], value: { items: [{ id: 'item', media: ['media:' + media[1].hash] }] }
	}, { readCheckout: async () => null, committed: media.map(({ file }) => file) }, new AbortController().signal);
	read.mockClear();
	for (const { object, hash } of media.slice(0, 2)) expect(await verifiedType(object, hash, read)).toBe(MediaType.PNG);
	expect(read).not.toHaveBeenCalled();
	await verifiedType(media[2].object, media[2].hash, read);
	expect(read).toHaveBeenCalledOnce();
});
