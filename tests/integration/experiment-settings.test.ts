import { chmod, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { deck, openChanges, segment } from './changes-fixture.ts';
import { format, path } from './deck-save-fixture.ts';

const settings = ['.gitignore', 'tsconfig.json'];

it('만들 때 보충한 설정과 직접 고친 경로를 가르고 되돌리면 남은 차이만 센다', async () => {
	const { changes, edit, work, tip, git, commitLive, command } = await openChanges(undefined, {}, true, true);
	const [live, head] = [await tip(git), await tip()];
	expect(await changes()).toMatchObject({ files: settings, outside: settings, setup: settings, decks: [] });
	expect([await tip(git), await tip()]).toEqual([live, head]);
	const original = await readFile(join(work, 'tsconfig.json'), 'utf8');
	await edit({ 'tsconfig.json': original + '\n' });
	expect(await changes()).toMatchObject({ files: settings, outside: settings, setup: ['.gitignore'], decks: [] });
	await edit({ 'tsconfig.json': original, [path]: format(deck(segment('a', '수정'), segment('b'), segment('c'))), 'notes.txt': '메모' });
	expect(await changes()).toMatchObject({
		files: ['.gitignore', path, 'notes.txt', 'tsconfig.json'], outside: ['.gitignore', 'notes.txt', 'tsconfig.json'], setup: settings,
		decks: [{ id: 'book', segments: [{ id: 'a' }] }]
	});
	await commitLive({ 'live.txt': '라이브에 추가' });
	expect(await command('catchup')).toMatchObject({ status: 200 });
	expect(await changes()).toMatchObject({ setup: settings, blocks: [] });
	await chmod(join(work, '.gitignore'), 0o755);
	await edit({});
	expect(await changes()).toMatchObject({ setup: ['tsconfig.json'] });
	await rm(join(work, 'tsconfig.json'));
	await edit({});
	expect(await changes()).toMatchObject({ setup: [], outside: ['.gitignore', 'notes.txt'] });
});

it('기존 설정을 보충한 경우와 처음부터 없던 설정을 나눠 판정한다', async () => {
	const { changes, edit, work, commitLive } = await openChanges(undefined, { 'tsconfig.json': '{"compilerOptions":{"strict":false}}' }, true, true);
	expect(await changes()).toMatchObject({ setup: settings });
	const ignore = await readFile(join(work, '.gitignore'), 'utf8');
	await edit({ '.gitignore': ignore + 'scratch/\n' });
	expect(await changes()).toMatchObject({ setup: ['tsconfig.json'], outside: settings });
	// 라이브에서도 고쳐 실험 생성 직전과 다르면 단순히 생성한 설정으로 처리하지 않는다.
	await commitLive({ 'tsconfig.json': '{"compilerOptions":{"strict":true}}' });
	expect(await changes()).toMatchObject({ files: settings, setup: [], blocks: [{ code: 'conflict' }] });
});

it('이름이 같은 설정 파일을 나중에 직접 고치면 되돌려도 설정으로 분류하지 않는다', async () => {
	const { changes, edit, work } = await openChanges();
	const ignore = await readFile(join(work, '.gitignore'), 'utf8');
	await edit({ '.gitignore': ignore + 'scratch/\n', 'tsconfig.json': '{}' });
	expect(await changes()).toMatchObject({ files: settings, outside: settings, setup: [], decks: [] });
	await edit({ '.gitignore': ignore });
	expect(await changes()).toMatchObject({ files: ['tsconfig.json'], setup: [] });
});
