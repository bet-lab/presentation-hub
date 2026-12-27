/** 덱이 묶은 커밋을 저장마다 다시 읽지 않는다. 라이브와 실험은 한 저장소의 작업 폴더라 한쪽이 읽은 것을 함께 쓴다. */
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { readBlobs } from '../../src/platform/git-blobs.server.ts';
import { committedFiles, committedReach, folderFiles, neededPins } from '../../src/slices/stage-build/pinned-scenes.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

vi.mock('../../src/platform/git-blobs.server.ts', { spy: true });

const none = async () => false;

/** 함께 쓰는 폴더를 부르는 두 장면이 있고, 첫 커밋 뒤에 card만 고쳤다. */
async function fixture(folder = '') {
	const { dir, cleanup } = await tempDir('ph-pin-memory-');
	onTestFinished(cleanup);
	const top = join(dir, 'live');
	const git = gitIn(top);
	const write = async (path: string, text: string) => {
		const file = join(top, folder, 'scenes', path);
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, text);
	};
	await mkdir(top);
	await git('init', '-q', '-b', 'main');
	await write('_shared/color.ts', "export const color = 'teal';");
	for (const scene of ['card', 'loop']) await write(scene + '/scene.ts', "import { color } from '../_shared/color.ts'; export default color;");
	await git('add', '.');
	await git('commit', '-qm', 'first');
	const first = (await git('rev-parse', 'HEAD')).trim();
	await write('card/scene.ts', 'export default 1;');
	await git('add', '.');
	await git('commit', '-qm', 'second');
	const trial = join(dir, 'trial');
	await git('worktree', 'add', '-q', '-b', 'trial', trial);
	const kept = ['card', 'loop'].map((scene) => `${scene}@${first}`);
	/** 저장소의 객체를 모두 지운다. 그 뒤의 답은 앞에서 읽어 둔 것이다. */
	const forgetObjects = async () => {
		const objects = join(top, '.git/objects');
		for (const name of await readdir(objects)) await rm(join(objects, name), { recursive: true, force: true });
	};
	return { live: join(top, folder), trial: join(trial, folder), first, kept, forgetObjects };
}

it('라이브에서 읽은 커밋을 실험에서 다시 읽지 않는다', async () => {
	const { live, trial, first, kept, forgetObjects } = await fixture();
	const changed = [{ name: `card@${first}`, written: false, problem: null }];
	expect(await neededPins({ repository: live, written: [], kept }, folderFiles(live), none)).toEqual(changed);
	await forgetObjects();
	expect(await neededPins({ repository: trial, written: [], kept }, folderFiles(trial), none)).toEqual(changed);
});

it('같은 경로에 다른 저장소를 새로 만들면 앞 저장소에서 읽은 커밋을 쓰지 않는다', async () => {
	const { trial, first, kept } = await fixture();
	expect((await committedFiles(trial, first)(''))?.size).toBe(3);
	await rm(join(trial, '.git'));
	await gitIn(trial)('init', '-q');
	const lost = kept.map((name) => ({ name, written: false, problem: `커밋 ${first.slice(0, 12)} 을 저장소에서 찾지 못했습니다.` }));
	expect(await neededPins({ repository: trial, written: [], kept }, folderFiles(trial), none)).toEqual(lost);
});

it('다른 커밋이라도 이름과 내용이 같은 파일은 다시 읽지 않는다', async () => {
	const { live, first } = await fixture();
	const read = vi.mocked(readBlobs);
	const files = () => read.mock.calls.reduce((sum, [, objects]) => sum + objects.length, 0);
	read.mockClear();
	expect(await committedReach(live, first, 'loop')).toEqual({ prefixes: ['_shared/', 'loop/'], whole: true });
	expect(files()).toBe(2);
	expect(await committedReach(live, 'main', 'loop')).toEqual({ prefixes: ['_shared/', 'loop/'], whole: true });
	expect(files()).toBe(2);
	// 고친 장면은 새로 읽는다
	expect(await committedReach(live, 'main', 'card')).toEqual({ prefixes: ['card/'], whole: true });
	expect(files()).toBe(3);
});

it('한 저장소에서도 콘텐츠 폴더의 자리가 다르면 따로 읽는다', async () => {
	const { live, first } = await fixture('content');
	expect((await committedFiles(live, first)(''))?.size).toBe(3);
	// 저장소의 첫 폴더에는 scenes/가 없다
	expect((await committedFiles(dirname(live), first)(''))?.size).toBe(0);
});

it('한 번 견주는 동안 같은 자리의 지금 파일은 한 번만 읽는다', async () => {
	const { live, first, kept } = await fixture();
	const current = vi.fn(folderFiles(live));
	expect(await neededPins({ repository: live, written: [], kept }, current, none)).toHaveLength(1);
	expect(current.mock.calls.map(([prefix]) => prefix).sort()).toEqual(['_shared/', 'card/', 'loop/']);
	// 다음에 견줄 때는 그사이 고친 파일을 본다
	await writeFile(join(live, 'scenes/_shared/color.ts'), "export const color = 'red';");
	expect((await neededPins({ repository: live, written: [], kept }, current, none)).map(({ name }) => name)).toEqual([`card@${first}`, `loop@${first}`]);
});
