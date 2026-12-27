/** 라이브 전체 대조를 나눠 도는 동안 다른 일이 끼어들거나 파일이 바뀌어도 끝난 순간의 차이를 낸다. */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { openWriteTransaction, type WriteProgress } from '../../src/slices/content-landing/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

const original = { openSync: fs.openSync, lstatSync: fs.lstatSync, readdirSync: fs.readdirSync };
afterEach(() => {
	Object.assign(fs, original);
	syncBuiltinESMExports();
	vi.useRealTimers();
});

async function setup(names: readonly string[], ignored = '', progress?: WriteProgress) {
	const { dir, cleanup } = await tempDir('hub-compare-');
	onTestFinished(cleanup);
	const root = join(dir, 'live');
	const at = (name: string) => join(root, name);
	const put = (name: string, text: string) => {
		fs.mkdirSync(dirname(at(name)), { recursive: true });
		fs.writeFileSync(at(name), text);
	};
	for (const name of names) put(name, name === '.gitignore' ? ignored : 'seed ' + name);
	const git = gitIn(root);
	await git('init', '-q', '--template=', '-b', 'main');
	// 파일이 많은 커밋 뒤에 뒤에서 도는 정리가 임시 폴더를 지우는 동안 새 파일을 남긴다.
	await git('config', 'maintenance.auto', 'false');
	await git('add', '-Af');
	await git('commit', '-qm', 'seed');
	const tx = await openWriteTransaction({ root, commonDir: at('.git'), branch: 'main' }, progress);
	/** 마지막 파일을 여는 순간에 바깥의 편집을 끼워 넣는다. 앞의 파일은 모두 읽은 뒤다. */
	const during = (last: string, edit: () => void) => {
		let pending = true;
		fs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
			if (pending && args[0] === at(last)) {
				pending = false;
				edit();
			}
			return original.openSync(...args);
		}) as typeof fs.openSync;
		syncBuiltinESMExports();
		return () => expect(pending).toBe(false);
	};
	return { root, at, put, tx, during };
}

const files = ['a/one.txt', 'a/two.txt', 'b/three.txt', 'z/last.txt'];

describe('라이브 전체 대조', () => {
	it.each<[string, (o: { at: (name: string) => string; dir: string }) => void]>([
		['같은 크기와 시각으로 바꾼 원문', ({ at }) => {
			const { atime, mtime } = fs.statSync(at('a/one.txt'));
			fs.writeFileSync(at('a/one.txt'), 'SEED a/one.txt');
			fs.utimesSync(at('a/one.txt'), atime, mtime);
		}],
		['지운 파일', ({ at }) => fs.unlinkSync(at('a/one.txt'))],
		['실행 비트', ({ at }) => fs.chmodSync(at('a/one.txt'), 0o755)],
		['같은 원문을 가리키는 링크', ({ at, dir }) => {
			fs.renameSync(at('a/one.txt'), join(dir, 'one.txt'));
			fs.symlinkSync(join(dir, 'one.txt'), at('a/one.txt'));
		}],
		['이름이 둘인 파일', ({ at, dir }) => fs.linkSync(at('a/one.txt'), join(dir, 'twin.txt'))]
	])('읽고 지나간 파일이 끝나기 전에 바뀌면 차이로 낸다. %s', async (_, edit) => {
		const { root, at, tx, during } = await setup(files);
		const edited = during('z/last.txt', () => edit({ at, dir: dirname(root) }));
		expect(await tx.inspect()).toMatchObject({ problem: 'external', paths: ['a/one.txt'] });
		edited();
	});

	it.each<[string, (o: { at: (name: string) => string; dir: string }) => void]>([
		['다른 폴더로 옮기고 링크로 이은 폴더', ({ at, dir }) => {
			fs.renameSync(at('a'), join(dir, 'a'));
			fs.symlinkSync(join(dir, 'a'), at('a'));
		}],
		['다른 저장소가 된 폴더', ({ at }) => fs.mkdirSync(at('a/.git'))],
		['읽을 수 없게 된 폴더', ({ at }) => fs.chmodSync(at('a'), 0)]
	])('확인한 폴더가 끝나기 전에 바뀌면 그 아래를 모두 확인할 수 없는 차이로 낸다. %s', async (_, edit) => {
		const { root, at, tx, during } = await setup([...files, '.gitignore'], 'a/\n');
		const edited = during('z/last.txt', () => edit({ at, dir: dirname(root) }));
		// 바뀐 원문이나 삭제로 내면 사람이 그대로 받아들일 수 있다.
		expect(await tx.inspect()).toMatchObject({ problem: 'external', paths: ['a/one.txt', 'a/two.txt'], changes: [] });
		edited();
		if (!fs.lstatSync(at('a')).isSymbolicLink()) fs.chmodSync(at('a'), 0o755);
	});

	it('없던 파일과 폴더가 끝나기 전에 돌아오면 그 원문으로 다시 견준다', async () => {
		const { at, put, tx, during } = await setup(files);
		fs.rmSync(at('a'), { recursive: true });
		const edited = during('z/last.txt', () => {
			put('a/one.txt', 'seed a/one.txt');
			put('a/two.txt', '다른 원문');
		});
		const found = await tx.inspect();
		edited();
		expect(found).toMatchObject({ problem: 'external', paths: ['a/two.txt'] });
		expect(found.changes.map(({ bytes }) => bytes && Buffer.from(bytes).toString())).toEqual(['다른 원문']);
	});

	it('두 단계 위의 폴더를 링크로 바꿔도 그 아래를 차이로 낸다', async () => {
		const { root, at, tx, during } = await setup([...files, 'x/y/deep.txt']);
		const edited = during('z/last.txt', () => {
			fs.renameSync(at('x'), join(dirname(root), 'x'));
			fs.symlinkSync(join(dirname(root), 'x'), at('x'));
		});
		expect(await tx.inspect()).toMatchObject({ problem: 'external', paths: ['x/y/deep.txt'], changes: [] });
		edited();
	});

	// 무시 규칙에 든 추적 파일은 Git이 새 파일로 알리지 않아, 실제로 있는 이름을 봐야만 알 수 있다.
	it.each<[string, string, string]>([['폴더', 'a', 'A'], ['파일', 'b/three.txt', 'b/THREE.txt']])(
		'%s 이름의 대소문자만 달라도 같은 파일로 보지 않는다', async (_, from, to) => {
			const { at, tx, during } = await setup([...files, '.gitignore'], 'a/\nb/\n');
			expect((await tx.inspect()).problem).toBeNull();
			const edited = during('z/last.txt', () => fs.renameSync(at(from), at(to)));
			expect((await tx.inspect()).problem).toBe('external');
			edited();
			expect((await tx.inspect()).problem).toBe('external');
		}
	);

	it('폴더의 이름을 읽은 뒤 아직 읽지 않은 파일의 대소문자가 바뀌어도 같은 파일로 보지 않는다', async () => {
		const { at, tx, during } = await setup([...files, '.gitignore'], 'a/\n');
		const edited = during('a/one.txt', () => fs.renameSync(at('a/two.txt'), at('a/TWO.txt')));
		expect(await tx.inspect()).toMatchObject({ problem: 'external', paths: ['a/two.txt'] });
		edited();
	});

	it('차례를 넘긴 사이에 다른 일이 고친 파일을 찾고, 항목만 늘어난 폴더의 파일은 다시 읽지 않는다', async () => {
		const names = Array.from({ length: 1500 }, (_, i) => `library/pages/${i % 3}/${i}.json`);
		const { at, put, tx } = await setup(names);
		const edited = at('library/pages/0/0.json');
		let opened = 0;
		let done = false;
		fs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
			if (args[0] === edited && !opened) setImmediate(() => {
				done = true;
				fs.writeFileSync(edited, '다른 일이 고친 원문');
				put('new.txt', '새 파일');
			});
			if (String(args[0]).endsWith('.json')) opened++;
			return original.openSync(...args);
		}) as typeof fs.openSync;
		syncBuiltinESMExports();
		const found = await tx.inspect();
		expect(done).toBe(true);
		expect(found).toMatchObject({ problem: 'external', paths: ['library/pages/0/0.json'] });
		expect(opened).toBeLessThan(names.length + 10);
	});

	it('파일이 많아도 서버의 다른 일을 오래 막지 않고 폴더를 파일마다 다시 확인하지 않는다', async () => {
		const names = Array.from({ length: 3000 }, (_, i) => `library/pages/${i % 3}/${i}.json`);
		const { at, tx } = await setup(names);
		const checked: unknown[] = [];
		let opened = 0;
		let held = 0;
		let longest = 0;
		fs.lstatSync = ((...args: Parameters<typeof fs.lstatSync>) => {
			if (args[0] === at('library/pages')) checked.push(args[0]);
			return original.lstatSync(...args);
		}) as typeof fs.lstatSync;
		fs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
			opened++;
			longest = Math.max(longest, ++held);
			return original.openSync(...args);
		}) as typeof fs.openSync;
		syncBuiltinESMExports();
		let running = true;
		const turn = () => {
			held = 0;
			if (running) setImmediate(turn);
		};
		turn();
		expect((await tx.inspect()).problem).toBeNull();
		running = false;
		expect(opened).toBeGreaterThanOrEqual(names.length);
		// 다른 일이 한 번도 끼어들지 못하면 모든 파일을 잇달아 연다.
		expect(longest).toBeLessThan(names.length / 2);
		expect(checked.length).toBeLessThan(10);
	});
});

const HOUR = 60 * 60 * 1000;

/** 내용 파일을 연 횟수를 센다. 가장 늦게 바뀐 파일을 기준으로 시계를 맞추고, 그 뒤로는 손으로만 움직인다. */
async function counted(progress?: WriteProgress) {
	const o = await setup(files, '', progress);
	let opened: string[] = [];
	fs.openSync = ((...args: Parameters<typeof fs.openSync>) => {
		const path = String(args[0]);
		if (path.startsWith(o.root + '/') && !path.startsWith(o.at('.git/'))) opened.push(path.slice(o.root.length + 1));
		return original.openSync(...args);
	}) as typeof fs.openSync;
	syncBuiltinESMExports();
	vi.useFakeTimers({ toFake: ['Date'], now: Math.max(...files.map((name) => fs.statSync(o.at(name)).ctimeMs)) + 1000 });
	return {
		...o,
		later: (ms: number) => { vi.setSystemTime(Date.now() + ms); },
		reads() {
			const seen = opened;
			opened = [];
			return seen;
		}
	};
}

describe('확인한 파일의 재사용', () => {
	it('방금 놓은 파일은 다시 읽고, 그 뒤로는 그대로인 파일을 읽지 않으며, 하루가 지나거나 시계가 뒤로 가면 모두 다시 읽는다', async () => {
		const { tx, later, reads } = await counted();
		const round = async () => {
			expect((await tx.inspect()).problem).toBeNull();
			return reads();
		};
		expect(await round()).toEqual(files);
		expect(await round()).toEqual(files);
		later(HOUR);
		expect(await round()).toEqual(files);
		expect(await round()).toEqual([]);
		later(23 * HOUR);
		expect(await round()).toEqual([]);
		later(HOUR);
		expect(await round()).toEqual(files);
		expect(await round()).toEqual([]);
		later(-2 * HOUR);
		expect(await round()).toEqual(files);
	});

	it.each<[string, (o: { at: (name: string) => string; dir: string }) => void]>([
		['같은 길이로 고치고 수정 시각을 되돌린 파일', ({ at }) => {
			const { atime, mtime } = fs.statSync(at('a/one.txt'));
			fs.writeFileSync(at('a/one.txt'), 'SEED a/one.txt');
			fs.utimesSync(at('a/one.txt'), atime, mtime);
		}],
		['길이와 수정 시각이 같은 다른 파일로 바꿔치기한 파일', ({ at, dir }) => {
			const { atime, mtime } = fs.statSync(at('a/one.txt'));
			fs.writeFileSync(join(dir, 'other.txt'), 'SEED a/one.txt');
			fs.utimesSync(join(dir, 'other.txt'), atime, mtime);
			fs.renameSync(join(dir, 'other.txt'), at('a/one.txt'));
		}],
		['모드만 바꾼 파일', ({ at }) => fs.chmodSync(at('a/one.txt'), 0o755)],
		['같은 원문을 가리키는 심볼릭 링크로 바꾼 파일', ({ at, dir }) => {
			fs.renameSync(at('a/one.txt'), join(dir, 'one.txt'));
			fs.symlinkSync(join(dir, 'one.txt'), at('a/one.txt'));
		}],
		['이름이 둘이 된 파일', ({ at, dir }) => fs.linkSync(at('a/one.txt'), join(dir, 'twin.txt'))],
		['지운 파일', ({ at }) => fs.unlinkSync(at('a/one.txt'))]
	])('읽지 않고 지나칠 수 있던 파일도 바뀌면 찾는다. %s', async (_, edit) => {
		const { root, at, tx, later, reads } = await counted();
		later(HOUR);
		await tx.inspect();
		reads();
		expect((await tx.inspect()).problem).toBeNull();
		expect(reads()).toEqual([]);
		edit({ at, dir: dirname(root) });
		const found = await tx.inspect();
		expect(found).toMatchObject({ problem: 'external', paths: ['a/one.txt'] });
		// 바뀐 채로 두면 다음 대조도 원문을 다시 읽어 같은 차이를 낸다.
		expect(await tx.inspect()).toEqual(found);
	});

	it('커밋이 앞으로 가면 디스크에 남은 옛 원문을 기억으로 같다고 보지 않는다', async () => {
		const { root, at, tx, later } = await counted();
		later(HOUR);
		await tx.inspect();
		const git = gitIn(root);
		fs.writeFileSync(at('b/three.txt'), '새 원문');
		await git('commit', '-qam', '새 버전');
		fs.writeFileSync(at('b/three.txt'), 'seed b/three.txt');
		later(HOUR);
		const found = await tx.inspect();
		expect(found).toMatchObject({ problem: 'external', paths: ['b/three.txt'] });
		expect(found.changes.map(({ bytes }) => bytes && Buffer.from(bytes).toString())).toEqual(['seed b/three.txt']);
	});

	it('저장은 브랜치를 옮기기 직전에 앞에서 확인한 파일도 모두 다시 읽는다', async () => {
		const steps = new Map<string, string[]>();
		let reads = (): string[] => [];
		const o = await counted(async (step) => { steps.set(step, [...steps.get(step) ?? [], ...reads()]); });
		reads = o.reads;
		o.later(HOUR);
		const { head } = await o.tx.inspect();
		o.reads();
		const saved = await inWriteQueue(() => o.tx.save({
			expected: head, message: '저장', changes: [{ path: 'b/three.txt', bytes: Buffer.from('새 원문') }]
		}));
		expect(saved.problem).toBeNull();
		expect(fs.readFileSync(o.at('b/three.txt'), 'utf8')).toBe('새 원문');
		expect(steps.get('candidate')).toEqual([]);
		expect(steps.get('recorded')).toEqual([]);
		expect(steps.get('moved')).toEqual(files);
		const after = [...steps].filter(([step]) => !['candidate', 'recorded', 'moved'].includes(step)).flatMap(([, names]) => names);
		expect(new Set([...after, ...o.reads()])).toEqual(new Set(['b/three.txt']));
	});

	it('그대로인 폴더의 이름은 다시 읽지 않고, 항목이 바뀐 폴더와 하루가 지난 폴더는 다시 읽는다', async () => {
		const { root, at, put, tx, later } = await counted();
		let listed: string[] = [];
		fs.readdirSync = ((...args: Parameters<typeof fs.readdirSync>) => {
			listed.push(String(args[0]));
			return original.readdirSync(...args);
		}) as typeof fs.readdirSync;
		syncBuiltinESMExports();
		const round = async () => {
			listed = [];
			const { problem } = await tx.inspect();
			return [problem, listed.filter((path) => path.startsWith(root)).map((path) => path.slice(root.length + 1)).toSorted()];
		};
		const all = ['', 'a', 'b', 'z'];
		later(HOUR);
		expect(await round()).toEqual([null, all]);
		expect(await round()).toEqual([null, []]);
		put('a/new.txt', '새 파일');
		expect(await round()).toEqual(['external', ['a']]);
		fs.unlinkSync(at('a/new.txt'));
		later(HOUR);
		expect(await round()).toEqual([null, ['a']]);
		expect(await round()).toEqual([null, []]);
		later(24 * HOUR);
		expect(await round()).toEqual([null, all]);
	});

	it.each<[string, (o: { at: (name: string) => string; dir: string }) => void]>([
		['이름의 대소문자만 바꾼 파일', ({ at }) => fs.renameSync(at('a/one.txt'), at('a/ONE.txt'))],
		['이름의 대소문자만 바꾼 폴더', ({ at }) => fs.renameSync(at('a'), at('A'))],
		['다른 저장소가 된 폴더', ({ at }) => fs.mkdirSync(at('a/.git'))],
		['다른 폴더로 옮기고 링크로 이은 폴더', ({ at, dir }) => {
			fs.renameSync(at('a'), join(dir, 'a'));
			fs.symlinkSync(join(dir, 'a'), at('a'));
		}],
		['이름과 항목이 같은 다른 폴더로 바꿔치기한 폴더', ({ at, dir }) => {
			fs.cpSync(at('a'), join(dir, 'copy'), { recursive: true });
			fs.writeFileSync(join(dir, 'copy/one.txt'), 'SEED a/one.txt');
			fs.rmSync(at('a'), { recursive: true });
			fs.renameSync(join(dir, 'copy'), at('a'));
		}]
	])('이름을 기억한 폴더도 바뀌면 찾는다. %s', async (_, edit) => {
		const { root, at, tx, later } = await counted();
		later(HOUR);
		await tx.inspect();
		expect((await tx.inspect()).problem).toBeNull();
		edit({ at, dir: dirname(root) });
		expect((await tx.inspect()).problem).toBe('external');
		expect((await tx.inspect()).problem).toBe('external');
	});
});
