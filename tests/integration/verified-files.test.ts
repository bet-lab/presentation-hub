/** 저장마다 되풀이하는 확인은 파일이 그대로인 동안만 건너뛴다. */
import { mkdtemp, rename, rm, utimes, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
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
