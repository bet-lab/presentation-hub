/** 빌더의 답을 캐시 폴더에 남기고 읽는다. 캐시라서 깨지거나 쓰지 못해도 던지지 않는다. */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { keepAnswer, readAnswers } from '../../src/slices/stage-build/kept-answers.server.ts';
import { tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';

const inputs = (n: number) => createHash('sha256').update(String(n)).digest('hex');
const answer = (id: string, pins?: string[]) => ({
	dir: '/세대', themeErrors: [], sourcePins: [],
	manifest: { id, player: { html: 'p.html', js: 'p.js', css: [] }, scenes: {}, themes: {}, ...(pins && { pins }) }
});

async function cache() {
	const { dir, cleanup } = await tempDir('ph-kept-answers-');
	onTestFinished(async () => {
		vi.restoreAllMocks();
		await cleanAll([cleanup]);
	});
	const folder = join(dir, 'cache', 'builder-answers');
	return { cacheDir: join(dir, 'cache'), folder, names: async () => (await readdir(folder)).sort() };
}

const ids = async (cacheDir: string, key: string) => (await readAnswers(cacheDir, key)).map(({ manifest }) => manifest.id).sort();

it('입력이 같은 답만 돌려주고, 묶은 장면이 다른 답은 따로 남긴다', async () => {
	const { cacheDir, folder, names } = await cache();
	expect(await readAnswers(cacheDir, inputs(1))).toEqual([]);
	await keepAnswer(cacheDir, inputs(1), answer('처음'));
	await keepAnswer(cacheDir, inputs(1), answer('묶음', ['card@' + 'a'.repeat(40)]));
	await keepAnswer(cacheDir, inputs(2), answer('다른 입력'));
	expect(await ids(cacheDir, inputs(1))).toEqual(['묶음', '처음']);
	expect(await ids(cacheDir, inputs(2))).toEqual(['다른 입력']);
	expect(await ids(cacheDir, inputs(3))).toEqual([]);
	// 같은 입력과 묶은 장면의 답은 한 자리에 덮어쓴다. 임시 파일은 남지 않는다.
	await keepAnswer(cacheDir, inputs(1), answer('다시'));
	expect(await ids(cacheDir, inputs(1))).toEqual(['다시', '묶음']);
	expect(await names()).toHaveLength(3);
	// 지워진 세대 폴더의 경로는 적지 않는다.
	for (const name of await names()) expect(await readFile(join(folder, name), 'utf8')).not.toContain('/세대');
});

it('깨진 답과 테마에 걸린 답은 없는 것으로 친다. 폴더에 쓰지 못해도 던지지 않는다', async () => {
	const { cacheDir, folder, names } = await cache();
	await keepAnswer(cacheDir, inputs(1), answer('처음'));
	const [name] = await names();
	const whole = await readFile(join(folder, name), 'utf8');
	const { answer: stored }: { answer: object } = JSON.parse(whole);
	const written = (changed: object, key = inputs(1)) => JSON.stringify({ inputs: key, answer: changed });
	for (const text of [
		'', whole.slice(0, -5), 'null', JSON.stringify(stored), written({ ok: false, errors: [] }), written({ ...stored, manifest: { id: 3 } }),
		written({ ...stored, sourcePins: undefined }), written({ ...stored, themeErrors: [{ theme: 'a', rule: 'b', message: 'c' }] }),
		// 이름만 이 입력의 것이고 다른 입력의 답이 든 파일
		written(stored, inputs(2))
	]) {
		await writeFile(join(folder, name), text);
		expect(await readAnswers(cacheDir, inputs(1)), text.slice(0, 40)).toEqual([]);
	}
	await writeFile(join(folder, name), whole);
	expect(await ids(cacheDir, inputs(1))).toEqual(['처음']);

	await keepAnswer(cacheDir, inputs(2), { ...answer('걸림'), themeErrors: [{ theme: 'a', rule: 'b', message: 'c' }] });
	expect(await names()).toEqual([name]);
	expect(await readAnswers(undefined, inputs(1))).toEqual([]);
	await keepAnswer(undefined, inputs(1), answer('자리 없음'));

	const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const file = join(cacheDir, 'file');
	await writeFile(file, '');
	await keepAnswer(file, inputs(1), answer('처음'));
	expect(warned).toHaveBeenCalledOnce();
	expect(await readAnswers(file, inputs(1))).toEqual([]);
});

it('열여섯을 넘으면 오래 쓰지 않은 것부터 지운다. 쓰다 끊긴 임시 파일은 함께 치우고 모르는 파일은 두며, 읽은 답은 남긴다', async () => {
	const { cacheDir, folder, names } = await cache();
	await mkdir(folder, { recursive: true });
	const left = `${inputs(0)}.${'0'.repeat(16)}.00000000-0000-4000-8000-000000000000.tmp`;
	for (const name of [left, 'README.txt']) {
		await writeFile(join(folder, name), '');
		await utimes(join(folder, name), new Date(1000), new Date(1000));
	}
	for (let n = 1; n <= 15; n++) {
		await keepAnswer(cacheDir, inputs(n), answer(String(n)));
		const [own] = (await names()).filter((name) => name.startsWith(inputs(n)));
		await utimes(join(folder, own), new Date(2000 + n), new Date(2000 + n));
	}
	expect(await names()).toContain(left);
	expect(await ids(cacheDir, inputs(1))).toEqual(['1']);
	await keepAnswer(cacheDir, inputs(16), answer('16'));
	expect(await names()).not.toContain(left);
	expect(await names()).toContain('README.txt');
	await keepAnswer(cacheDir, inputs(17), answer('17'));
	const kept = await Promise.all(Array.from({ length: 17 }, async (_, n) => (await ids(cacheDir, inputs(n + 1))).length));
	expect(kept).toEqual([1, 0, ...Array.from({ length: 15 }, () => 1)]);
});
