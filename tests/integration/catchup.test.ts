/** 허브가 관리하는 연결 워크트리 한 곳만 수정하고, 중단 뒤에도 Git의 두 부모와 편집을 보존해야 한다. */
import { execFileSync, spawnSync } from 'node:child_process';
import { tracingChannel } from 'node:diagnostics_channel';
import {
	chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync,
	statSync, symlinkSync, unlinkSync, writeFileSync
} from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import {
	abortCatchup, catchupActive, inspectCatchup, recoverCatchup, resolveCatchup, saveCatchup, startCatchup
} from '../../src/slices/content-landing/catchup.server.ts';
import { readDropArchive } from '../../src/slices/content-landing/drop.server.ts';
import type { WriterCheckout } from '../../src/slices/content-landing/writer-guard.server.ts';

const env = {
	PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull, GIT_OPTIONAL_LOCKS: '0',
	GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
	GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid'
};

/** 라이브와 실험을 같은 실제 저장소에 만들고 각 시험 뒤에 두 사본을 함께 치운다. */
function experiment(format = 'sha1') {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hub-catchup-test-')));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
	/** 대상에 한정한 파일과 Git 관찰을 제공한다. */
	function tree(name: string) {
		const root = join(dir, name);
		const file = (path: string) => join(root, path);
		const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', env }).replace(/\n$/, '');
		/** 텍스트와 바이너리, 삭제를 하나의 커밋에 묶는다. */
		function commit(files: Record<string, string | Buffer | null>) {
			for (const [path, bytes] of Object.entries(files)) {
				mkdirSync(dirname(file(path)), { recursive: true });
				if (bytes === null) unlinkSync(file(path));
				else writeFileSync(file(path), bytes);
			}
			git('add', '-Af');
			git('commit', '-qm', 'update');
			return git('rev-parse', 'HEAD');
		}
		return { root, git, file, commit, read: (path: string) => readFileSync(file(path), 'utf8') };
	}
	const live = tree('live');
	const trial = tree('trial space');
	mkdirSync(live.root);
	live.git('init', '-q', '--template=', '--object-format=' + format, '-b', 'main');
	const seed = live.commit({
		'.gitignore': 'ignored/\n.hub/\n', 'deck/title': 'base\n', extra: 'keep', deleted: 'old',
		image: Buffer.from([0, 1]), obsolete: 'old too', script: 'start', old: 'rename me',
		mix: 'top\na\nb\nc\nd\ne\nbottom\n'
	});
	live.git('worktree', 'add', '-q', '-b', 'trial', trial.root);
	const gitDir = trial.git('rev-parse', '--absolute-git-dir');
	const target = { root: trial.root, commonDir: live.file('.git'), gitDir, branch: 'trial' };
	const journal = join(gitDir, 'hub-catchup.json');
	const begin = (ours: string, theirs: string) => inWriteQueue(() => startCatchup(target, ours, theirs));
	const fix = (path: string, choice?: 'current' | 'ours' | 'theirs', force?: boolean) =>
		inWriteQueue(() => resolveCatchup(target, { path, choice, force }));
	const save = () => inWriteQueue(() => saveCatchup(target));
	const abort = () => inWriteQueue(() => abortCatchup(target));
	const recover = () => inWriteQueue(() => recoverCatchup(target));
	/** 라이브의 작업 파일·인덱스·브랜치와 다른 워크트리의 등록까지 보존하는지 본다. */
	function snapshotLive() {
		return [live.git('rev-parse', 'HEAD'), live.git('status', '--porcelain'), live.read('deck/title'),
			readFileSync(live.file('.git/index')), live.git('worktree', 'list', '--porcelain').split('\n\n')[0]];
	}
	return { live, trial, target, seed, journal, begin, fix, save, abort, recover, snapshotLive };
}

it.each(['sha1', 'sha256'])('%s 표시 없는 충돌도 모두 풀어야 처음 두 부모로 한 번만 저장한다', async (format) => {
	const f = experiment(format);
	const { live, trial, target } = f;
	const ours = trial.commit({
		'deck/title': 'ours\n', deleted: null, obsolete: 'changed', image: Buffer.from([0, 2]), mix: 'here\na\nb\nc\nd\ne\nbottom\n'
	});
	chmodSync(live.file('script'), 0o755);
	const theirs = live.commit({
		'deck/title': 'theirs\n', deleted: 'from live', obsolete: null, image: Buffer.from([0, 3]),
		added: 'live', mix: 'top\na\nb\nc\nd\ne\nthere\n'
	});
	const before = f.snapshotLive();
	const expected = [
		{ path: 'deck/title', kind: 'text' }, { path: 'deleted', kind: 'delete' },
		{ path: 'image', kind: 'binary' }, { path: 'obsolete', kind: 'delete' }
	];
	const report = await f.begin(ours, theirs);
	expect(report).toEqual({ head: ours, active: true, problem: null, unresolved: expected });
	expect(catchupActive(target)).toBe(true);
	expect(trial.git('rev-parse', 'HEAD')).toBe(ours);
	expect(trial.git('diff', '--cached', '--name-only')).toBe('');
	expect(trial.read('mix')).toBe('here\na\nb\nc\nd\ne\nthere\n');
	expect(trial.read('added')).toBe('live');
	expect(statSync(trial.file('script')).mode & 0o100).toBe(0o100);
	expect(trial.read('deck/title')).toMatch(/^<<<<<<< .*\nours\n=======\ntheirs\n>>>>>>> /);
	expect(existsSync(trial.file('deleted'))).toBe(false);
	expect(trial.read('obsolete')).toBe('changed');
	expect(readFileSync(trial.file('image'))).toEqual(Buffer.from([0, 2]));
	expect(f.snapshotLive()).toEqual(before);
	expect((await f.fix('deck/title')).problem).toBe('markers');
	writeFileSync(trial.file('deck/title'), 'together\n');
	expect((await f.fix('deck/title')).problem).toBeNull();
	expect((await f.save()).problem).toBe('unresolved');
	const next = live.commit({ next: 'later' });
	expect(await inWriteQueue(() => recoverCatchup({ ...target }))).toEqual({ ...report, unresolved: expected.slice(1) });
	expect((await f.fix('deleted', 'theirs')).problem).toBeNull();
	expect((await f.fix('obsolete', 'theirs')).problem).toBeNull();
	expect((await f.save()).problem).toBe('unresolved');
	expect((await f.fix('image', 'theirs')).unresolved).toEqual([]);
	expect(catchupActive(target)).toBe(true);
	const saved = await f.save();
	expect(saved).toEqual({ head: trial.git('rev-parse', 'HEAD'), problem: null, active: false, unresolved: [] });
	expect(trial.git('show', '-s', '--format=%P')).toBe(ours + ' ' + theirs);
	expect(trial.git('status', '--porcelain')).toBe('');
	expect(trial.read('deck/title')).toBe('together\n');
	expect(trial.read('deleted')).toBe('from live');
	expect(existsSync(trial.file('obsolete'))).toBe(false);
	expect(readFileSync(trial.file('image'))).toEqual(Buffer.from([0, 3]));
	expect(live.git('rev-parse', 'HEAD')).toBe(next);
	expect(existsSync(trial.file('next'))).toBe(false);
	expect(await f.save()).toEqual(saved);
	expect(catchupActive(target)).toBe(false);
});

it('앞당기기와 자동 병합은 실행 비트·삭제·자동 병합분을 반영하고 라이브를 보존한다', async () => {
	const f = experiment();
	const first = f.live.commit({ added: 'first' });
	expect(await f.begin(f.seed, first)).toEqual({ head: first, active: false, problem: null, unresolved: [] });
	const ours = f.trial.commit({ extra: 'edit' });
	chmodSync(f.live.file('script'), 0o755);
	const theirs = f.live.commit({ added: 'second', deleted: null });
	const before = f.snapshotLive();
	const result = await f.begin(ours, theirs);
	expect(result.problem).toBeNull();
	expect(result.active).toBe(false);
	expect(f.trial.git('show', '-s', '--format=%P')).toBe(ours + ' ' + theirs);
	expect(f.trial.read('extra')).toBe('edit');
	expect(f.trial.read('added')).toBe('second');
	expect(statSync(f.trial.file('script')).mode & 0o100).toBe(0o100);
	expect(existsSync(f.trial.file('deleted'))).toBe(false);
	expect(f.trial.git('status', '--porcelain')).toBe('');
	expect(await f.begin(result.head, theirs)).toEqual(result);
	expect(f.snapshotLive()).toEqual(before);
});

it('서로 다른 이름으로 바꾸면 한 항목으로 풀고 선택한 쪽의 파일만 남긴다', async () => {
	const f = experiment();
	renameSync(f.trial.file('old'), f.trial.file('ours-name'));
	renameSync(f.live.file('old'), f.live.file('theirs-name'));
	const ours = f.trial.commit({});
	const theirs = f.live.commit({});
	expect((await f.begin(ours, theirs)).unresolved).toEqual([{ path: 'ours-name', kind: 'rename' }]);
	expect(f.trial.git('status', '--porcelain')).toBe('');
	expect((await f.fix('ours-name', 'theirs')).problem).toBeNull();
	expect((await f.save()).problem).toBeNull();
	expect(f.trial.read('theirs-name')).toBe('rename me');
	expect(existsSync(f.trial.file('ours-name'))).toBe(false);
	expect(f.trial.git('status', '--porcelain')).toBe('');
});

it('현재 삭제·실행 모드와 강제 확정은 원문 사용을 명시한 파일에서만 받아들인다', async () => {
	const f = experiment();
	const ours = f.trial.commit({ 'deck/title': 'ours', deleted: 'ours', script: 'ours' });
	const theirs = f.live.commit({ 'deck/title': 'theirs', deleted: 'theirs', script: 'theirs' });
	await f.begin(ours, theirs);
	const text = f.trial.read('deck/title');
	unlinkSync(f.trial.file('deleted'));
	chmodSync(f.trial.file('script'), 0o755);
	writeFileSync(f.trial.file('script'), 'chosen');
	expect((await f.fix('deleted')).problem).toBeNull();
	expect((await f.fix('script')).problem).toBeNull();
	expect((await f.fix('deck/title', 'current', true)).unresolved).toEqual([]);
	writeFileSync(f.trial.file('script'), 'edited again');
	expect((await f.save()).problem).toBe('unresolved');
	expect((await f.fix('script')).problem).toBeNull();
	expect((await f.save()).problem).toBeNull();
	expect(f.trial.git('status', '--porcelain')).toBe('');
	expect(f.trial.git('ls-tree', 'HEAD', 'script')).toMatch(/^100755 /);
	expect(f.trial.git('show', 'HEAD:deck/title')).toBe(text.replace(/\n$/, ''));
	expect(existsSync(f.trial.file('deleted'))).toBe(false);
});

/** 실제 중단은 파일·브랜치 작업을 마친 정확한 시점에 일으킨다. 복구도 새 프로세스에서 한다. */
function processStep(target: WriterCheckout, args: { ours?: string; theirs?: string; action?: string; stop?: string } = {}) {
	const script = [
		"import fs from 'node:fs';",
		"import { syncBuiltinESMExports } from 'node:module';",
		"import { inWriteQueue } from './src/platform/write-queue.server.ts';",
		"import { startCatchup, recoverCatchup, abortCatchup, saveCatchup, resolveCatchup } from './src/slices/content-landing/catchup.server.ts';",
		"const { target, args: { ours, theirs, action, stop } } = JSON.parse(process.argv[1]);",
		"const progress = async (step, path) => { if ((path ?? step) === stop) process.kill(process.pid, 'SIGKILL'); };",
		"const link = fs.linkSync;",
		"fs.linkSync = (from, to) => { link(from, to); if (to.endsWith('index.lock')) progress('lock'); };",
		"syncBuiltinESMExports();",
		"const result = await inWriteQueue(() => action === 'begin' ? startCatchup(target, ours, theirs, progress) :",
		"  action === 'choose' ? resolveCatchup(target, { path: 'deck/title', choice: 'theirs' }, progress) :",
		"  action === 'abort' ? abortCatchup(target, progress) : action === 'save' ? saveCatchup(target, progress) :",
		"  recoverCatchup(target));",
		"if (result.problem) throw new Error(JSON.stringify(result));"
	].join('\n');
	const child = spawnSync(process.execPath, ['--input-type=module', '--eval', script, JSON.stringify({ target, args })],
		{ env, timeout: 25_000, encoding: 'utf8' });
	expect(child.error).toBeUndefined();
	expect(child.signal, child.stderr).toBe(args.stop ? 'SIGKILL' : null);
	expect(child.status, child.stderr).toBe(args.stop ? null : 0);
}

it('충돌 적용·해결·중단의 파일 교체 도중 강제 종료해도 인계 후 원래 실험을 되살린다', async () => {
	const f = experiment();
	const { target, trial } = f;
	const ours = trial.commit({ 'deck/title': 'ours' });
	chmodSync(f.live.file('script'), 0o755);
	const theirs = f.live.commit({ added: 'incoming', 'deck/title': 'theirs', obsolete: null });
	const before = f.snapshotLive();
	mkdirSync(trial.file('ignored'));
	writeFileSync(trial.file('ignored/local'), 'mine');
	processStep(target, { action: 'begin', ours, theirs, stop: 'added' });
	expect(catchupActive(target)).toBe(true);
	expect(trial.read('added')).toBe('incoming');
	expect(trial.read('deck/title')).toBe('ours');
	processStep(target);
	expect(trial.read('deck/title')).toContain('<<<<<<<');
	expect(existsSync(trial.file('obsolete'))).toBe(false);
	writeFileSync(trial.file('deck/title'), 'partial\n');
	processStep(target);
	expect(trial.read('deck/title')).toBe('partial\n');
	processStep(target, { action: 'choose', stop: 'deck/title' });
	processStep(target);
	expect((await inspectCatchup({ ...target })).unresolved).toEqual([]);
	expect(trial.read('deck/title')).toBe('theirs');
	processStep(target, { action: 'abort', stop: 'added' });
	processStep(target);
	expect(trial.git('rev-parse', 'HEAD')).toBe(ours);
	expect(trial.git('status', '--porcelain')).toBe('');
	expect(trial.read('ignored/local')).toBe('mine');
	expect(trial.read('obsolete')).toBe('old too');
	expect(statSync(trial.file('script')).mode & 0o100).toBe(0);
	expect(catchupActive(target)).toBe(false);
	expect(f.snapshotLive()).toEqual(before);
});

it.each(['recorded', 'moved', 'lock', 'index'])('최종 저장의 %s 직후 중단해도 두 부모를 한 번만 확정한다', async (stop) => {
	const f = experiment('sha256');
	const ours = f.trial.commit({ 'deck/title': 'ours' });
	const theirs = f.live.commit({ 'deck/title': 'theirs' });
	await f.begin(ours, theirs);
	expect((await f.fix('deck/title', 'ours')).problem).toBeNull();
	processStep(f.target, { action: 'save', stop });
	expect(catchupActive(f.target)).toBe(true);
	processStep(f.target);
	if (stop === 'recorded') {
		expect((await inspectCatchup(f.target))).toEqual({ active: true, head: ours, problem: null, unresolved: [] });
		expect((await f.save()).problem).toBeNull();
	}
	const head = f.trial.git('rev-parse', 'HEAD');
	expect(f.trial.git('show', '-s', '--format=%P')).toBe(ours + ' ' + theirs);
	expect(f.trial.git('status', '--porcelain')).toBe('');
	expect((await f.save()).head).toBe(head);
	expect(f.trial.read('deck/title')).toBe('ours');
	expect(catchupActive(f.target)).toBe(false);
});

it('자동 병합을 옮긴 뒤 파일 교체가 끊기면 범위 밖의 파일과 낯선 내용은 보존한다', async () => {
	const f = experiment();
	const { trial, target } = f;
	const theirs = f.live.commit({ added: 'in', image: Buffer.from([1, 0]), obsolete: null });
	processStep(target, { action: 'begin', ours: f.seed, theirs, stop: 'added' });
	expect(trial.git('rev-parse', 'HEAD')).toBe(theirs);
	const journal = readFileSync(f.journal);
	for (const path of ['extra', 'image']) {
		const original = readFileSync(trial.file(path));
		writeFileSync(trial.file(path), 'manual');
		expect((await f.recover()).problem).toBe('external');
		expect(trial.read(path)).toBe('manual');
		expect(trial.read('obsolete')).toBe('old too');
		expect(readFileSync(f.journal)).toEqual(journal);
		writeFileSync(trial.file(path), original);
	}
	processStep(target);
	expect(trial.git('status', '--porcelain')).toBe('');
	expect(catchupActive(target)).toBe(false);
});

it('실험 밖의 경로·미확정 경로가 아닌 요청·링크로 바뀐 충돌 파일을 확정하거나 버리지 않는다', async () => {
	const f = experiment();
	const { target, trial } = f;
	const ours = trial.commit({ 'deck/title': 'ours' });
	const theirs = f.live.commit({ 'deck/title': 'theirs', added: 'in' });
	await f.begin(ours, theirs);
	const before = f.snapshotLive();
	const record = readFileSync(f.journal);
	const marked = trial.read('deck/title');
	for (const path of ['other', 'added', '../live/deck/title', trial.file('deck/title'), '.git', 'deck//title',
		'deck/../deck/title', 'DECK/title', 'deck/title\0more', 'deck\\title']) {
		expect((await f.fix(path, 'theirs', true)).problem).toBe('invalid');
	}
	expect(trial.read('deck/title')).toBe(marked);
	expect((await f.begin(ours, theirs)).problem).toBe('conflict');
	const link = trial.file('deck/title');
	for (const make of [symlinkSync, linkSync]) {
		unlinkSync(link);
		make(f.live.file('deck/title'), link);
		const stopped = { active: true, problem: 'external', move: true, paths: [{ path: 'deck/title', oid: null }] };
		expect(await f.fix('deck/title', 'ours', true)).toMatchObject(stopped);
		expect(await f.abort()).toMatchObject(stopped);
		unlinkSync(link);
		writeFileSync(link, marked);
	}
	expect(readFileSync(f.journal)).toEqual(record);
	expect(f.snapshotLive()).toEqual(before);
	expect((await f.abort()).problem).toBeNull();
	expect(trial.git('status', '--porcelain')).toBe('');
	expect(catchupActive(target)).toBe(false);
});

it.each([true, false])('추가 대상에 무시된 파일이 있으면 충돌 여부(%s)와 관계없이 덮지 않는다', async (conflict) => {
	const f = experiment();
	const ours = f.trial.commit({ 'deck/title': 'ours' });
	const theirs = f.live.commit({ 'ignored/add': 'update', ...(conflict ? { 'deck/title': 'theirs' } : {}) });
	mkdirSync(f.trial.file('ignored'));
	writeFileSync(f.trial.file('ignored/add'), 'keep');
	expect((await f.begin(ours, theirs)).problem).toBe('external');
	expect(f.trial.read('ignored/add')).toBe('keep');
	expect(f.trial.read('deck/title')).toBe('ours');
	expect(f.trial.git('rev-parse', 'HEAD')).toBe(ours);
	expect(catchupActive(f.target)).toBe(false);
});

/** 무시 규칙이 바뀌어 드러날 파일을 밖으로 옮기면 멈춘 일이 이어져야 한다. */
function local(f: ReturnType<typeof experiment>) {
	const path = f.trial.file('ignored/local');
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, 'mine');
	return { read: () => readFileSync(path, 'utf8'), move: () => rmSync(dirname(path), { recursive: true }) };
}

it.each([false, true])('들어올 무시 규칙이 로컬 파일을 드러내면 충돌 여부(%s)와 관계없이 브랜치와 기록을 만들기 전에 멈춘다', async (conflict) => {
	const f = experiment();
	const ours = f.trial.commit({ 'deck/title': conflict ? 'ours' : 'base\n', extra: 'edit' });
	const theirs = f.live.commit({ '.gitignore': '.hub/\n', 'deck/title': 'theirs' });
	const mine = local(f);
	const state = () => [f.trial.git('rev-parse', 'HEAD'), f.trial.git('status', '--porcelain'),
		f.trial.read('.gitignore'), f.trial.read('deck/title'), mine.read(), existsSync(f.journal)];
	const before = state();
	expect(await f.begin(ours, theirs)).toEqual({
		head: ours, active: false, unresolved: [], problem: 'ignored', paths: [{ path: 'ignored/local', oid: null }]
	});
	expect(state()).toEqual(before);
	mine.move();
	expect(await f.begin(ours, theirs)).toMatchObject({ problem: null, active: conflict });
	expect(f.trial.read('.gitignore')).toBe('.hub/\n');
});

it.each(['resolve', 'abort'])('충돌을 푸는 중의 %s가 무시 규칙을 바꿔도 드러날 로컬 파일을 먼저 알리고 편집 상태를 유지한다', async (action) => {
	const f = experiment();
	const rule = 'ignored/\n.hub/\n';
	const bare = '.hub/\n';
	const [mine, other] = action === 'resolve' ? [rule, bare] : [bare, rule];
	const ours = f.trial.commit({ '.gitignore': mine + 'a\n' });
	const theirs = f.live.commit({ '.gitignore': other + 'b\n' });
	expect((await f.begin(ours, theirs)).problem).toBeNull();
	writeFileSync(f.trial.file('.gitignore'), rule);
	const file = local(f);
	const record = readFileSync(f.journal);
	const run = () => action === 'abort' ? f.abort() : f.fix('.gitignore', 'theirs');
	const rules = f.trial.read('.gitignore');
	expect(await run()).toMatchObject({ head: ours, active: true, problem: 'ignored', paths: [{ path: 'ignored/local', oid: null }] });
	expect(readFileSync(f.journal)).toEqual(record);
	expect(f.trial.read('.gitignore')).toBe(rules);
	expect(file.read()).toBe('mine');
	file.move();
	expect(await run()).toMatchObject({ head: ours, active: action === 'resolve', problem: null });
});

it('브랜치를 옮긴 뒤 드러날 파일 때문에 멈춰 있어도 그 이름을 알리고, 옮기면 따라잡기를 마친다', async () => {
	const f = experiment();
	const ours = f.trial.commit({ extra: 'edit' });
	const theirs = f.live.commit({ '.gitignore': '.hub/\n' });
	processStep(f.target, { action: 'begin', ours, theirs, stop: 'moved' });
	const mine = local(f);
	const stopped = { active: true, problem: 'ignored', paths: [{ path: 'ignored/local', oid: null }] };
	expect(await f.recover()).toMatchObject(stopped);
	expect(await f.recover()).toMatchObject(stopped);
	expect(mine.read()).toBe('mine');
	mine.move();
	expect(await f.recover()).toMatchObject({ active: false, problem: null });
	expect(f.trial.git('show', '-s', '--format=%P')).toBe(ours + ' ' + theirs);
	expect(f.trial.git('status', '--porcelain')).toBe('');
});

/** 충돌 하나와 자동으로 합쳐진 파일 둘이 있는 상태에서 충돌 밖의 파일까지 고친다. */
async function edited() {
	const f = experiment();
	const { trial, live } = f;
	const ours = trial.commit({ 'deck/title': 'ours', mix: 'here\na\nb\nc\nd\ne\nbottom\n' });
	const theirs = live.commit({ 'deck/title': 'theirs', mix: 'top\na\nb\nc\nd\ne\nthere\n', added: 'in' });
	expect((await f.begin(ours, theirs)).problem).toBeNull();
	const mix = trial.read('mix') + 'more\n';
	writeFileSync(trial.file('mix'), mix);
	writeFileSync(trial.file('extra'), 'manual');
	writeFileSync(trial.file('untracked'), 'mine');
	unlinkSync(trial.file('script'));
	return { ...f, ours, theirs, mix, outside: ['extra', 'mix', 'script', 'untracked'] };
}

it('충돌 밖의 편집은 조회와 확정을 막지 않고 해결 저장에 함께 담긴다', async () => {
	const f = await edited();
	const { trial } = f;
	expect(await inspectCatchup(f.target)).toEqual({
		head: f.ours, active: true, problem: null, unresolved: [{ path: 'deck/title', kind: 'text' }], edited: f.outside
	});
	expect(await f.fix('deck/title', 'theirs')).toMatchObject({ problem: null, unresolved: [] });
	expect((await f.recover()).edited).toEqual(f.outside);
	expect(await f.save()).toEqual({ head: trial.git('rev-parse', 'HEAD'), active: false, problem: null, unresolved: [] });
	expect(trial.git('show', '-s', '--format=%P')).toBe(f.ours + ' ' + f.theirs);
	expect(trial.git('status', '--porcelain')).toBe('');
	expect(trial.git('ls-tree', '-r', '--name-only', 'HEAD')).not.toContain('script');
	for (const [path, text] of [['mix', f.mix], ['extra', 'manual'], ['untracked', 'mine'], ['added', 'in']]) {
		expect(trial.read(path)).toBe(text);
	}
});

it('그만두면 병합이 건드리지 않은 편집은 제자리에 두고, 건드린 파일의 편집은 보관한 뒤 되돌린다', async () => {
	const f = await edited();
	const { trial } = f;
	writeFileSync(trial.file('deck/title'), 'my words');
	const { kept, ...report } = await f.abort();
	expect(report).toEqual({ head: f.ours, active: false, problem: null, unresolved: [] });
	expect(kept?.paths).toEqual(['deck/title', 'mix']);
	expect(trial.git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/hub/trash/trial/')).toBe(kept?.ref + ' ' + kept?.commit);
	expect(trial.git('show', kept?.commit + ':catchup-abort/deck/title')).toBe('my words');
	expect(trial.git('show', kept?.commit + ':catchup-abort/mix') + '\n').toBe(f.mix);
	expect(await readDropArchive({ ...f.target, root: f.live.root, gitDir: f.target.commonDir, branch: 'main' },
		kept?.ref ?? '', kept?.commit ?? '')).toMatchObject({ name: 'trial' });
	expect(trial.read('deck/title')).toBe('ours');
	expect(trial.read('mix')).toBe('here\na\nb\nc\nd\ne\nbottom\n');
	expect(existsSync(trial.file('added'))).toBe(false);
	expect(trial.read('extra')).toBe('manual');
	expect(trial.read('untracked')).toBe('mine');
	expect(trial.git('status', '--porcelain')).toBe(' M extra\n D script\n?? untracked');
	expect(catchupActive(f.target)).toBe(false);
});

it('그만두는 도중 강제 종료해도 고친 내용은 이미 보관돼 있고 복구가 되돌리기를 마친다', async () => {
	const f = await edited();
	processStep(f.target, { action: 'abort', stop: 'mix' });
	processStep(f.target);
	expect(catchupActive(f.target)).toBe(false);
	const commit = f.trial.git('for-each-ref', '--format=%(objectname)', 'refs/hub/trash/trial/');
	expect(f.trial.git('show', commit + ':catchup-abort/mix') + '\n').toBe(f.mix);
	expect(f.trial.git('status', '--porcelain')).toBe(' M extra\n D script\n?? untracked');
});

it.each(['recorded', 'moved'])('해결 저장의 %s 직후 끝나도 충돌 밖의 편집을 잃지 않고 이어서 저장하거나 그만둔다', async (stop) => {
	const f = await edited();
	expect((await f.fix('deck/title', 'ours')).problem).toBeNull();
	processStep(f.target, { action: 'save', stop });
	writeFileSync(f.trial.file('extra'), 'later');
	expect((await f.recover()).problem).toBeNull();
	expect(f.trial.read('extra')).toBe('later');
	if (stop === 'moved') {
		expect(f.trial.git('show', '-s', '--format=%P')).toBe(f.ours + ' ' + f.theirs);
		expect(f.trial.git('show', 'HEAD:extra')).toBe('manual');
		expect(f.trial.git('status', '--porcelain')).toBe(' M extra');
	} else {
		expect((await f.abort()).kept?.paths).toEqual(['mix']);
		expect(f.trial.git('status', '--porcelain')).toBe(' M extra\n D script\n?? untracked');
	}
	expect(catchupActive(f.target)).toBe(false);
});

it('병합 결과를 쓰다 끊긴 뒤 그 파일을 고쳤어도 보관하고 그만둔다', async () => {
	const f = experiment();
	const ours = f.trial.commit({ 'deck/title': 'ours' });
	const theirs = f.live.commit({ 'deck/title': 'theirs', extra: 'incoming' });
	processStep(f.target, { action: 'begin', ours, theirs, stop: 'recorded' });
	writeFileSync(f.trial.file('extra'), 'after kill');
	expect(await f.recover()).toMatchObject({ active: true, problem: 'external', paths: [{ path: 'extra' }] });
	const { kept, ...report } = await f.abort();
	expect(report).toMatchObject({ active: false, problem: null });
	expect(f.trial.git('show', kept?.commit + ':catchup-abort/extra')).toBe('after kill');
	expect(f.trial.git('status', '--porcelain')).toBe('');
});

it('충돌을 푸는 중의 스테이징은 남긴 채 멈추고, 풀면 그만둘 수 있다', async () => {
	const f = await edited();
	f.trial.git('add', 'extra');
	for (const run of [f.recover, f.save, f.abort]) expect(await run()).toMatchObject({ active: true, problem: 'external', staged: true });
	expect(f.trial.git('show', ':extra')).toBe('manual');
	f.trial.git('restore', '--staged', '.');
	expect(await f.abort()).toMatchObject({ active: false, problem: null });
});

it('같은 브랜치의 다른 HEAD·잘못된 OID·라이브·큐 밖 호출과 변경된 인덱스를 거절한다', async () => {
	const f = experiment();
	const ours = f.trial.commit({ 'deck/title': 'ours' });
	const theirs = f.live.commit({ 'deck/title': 'theirs' });
	const before = f.snapshotLive();
	await expect(startCatchup(f.target, ours, theirs)).rejects.toThrow();
	expect((await f.begin(f.seed, theirs)).problem).toBe('conflict');
	for (const name of ['main', 'HEAD', theirs.slice(0, 12), '1'.repeat(40), f.live.git('rev-parse', 'HEAD^{tree}')]) {
		expect((await f.begin(ours, name)).problem).toBe('invalid');
	}
	const live = { ...f.target, branch: 'main', root: f.live.root, gitDir: f.target.commonDir };
	expect((await inWriteQueue(() => startCatchup(live, theirs, ours))).problem).toBe('invalid');
	f.trial.git('read-tree', f.seed);
	const index = readFileSync(join(f.target.gitDir, 'index'));
	expect((await f.begin(ours, theirs)).problem).toBe('external');
	expect(readFileSync(join(f.target.gitDir, 'index'))).toEqual(index);
	expect(f.trial.read('deck/title')).toBe('ours');
	expect(f.snapshotLive()).toEqual(before);
});

it('기록 손상·교체와 외부 브랜치 전진을 감지하면 복구와 선택 모두 쓰지 않는다', async () => {
	const f = experiment();
	const ours = f.trial.commit({ 'deck/title': 'ours' });
	const theirs = f.live.commit({ 'deck/title': 'theirs' });
	await f.begin(ours, theirs);
	const original = readFileSync(f.journal, 'utf8');
	const text = f.trial.read('deck/title');
	for (const damaged of ['', '[]', original.replace(theirs, f.seed), original.replace('deck/title', 'extra')]) {
		writeFileSync(f.journal, damaged);
		expect(catchupActive(f.target)).toBe(true);
		expect((await inspectCatchup(f.target)).problem).toBe('journal');
		expect((await f.recover()).problem).toBe('journal');
		expect((await f.abort()).problem).toBe('journal');
		expect((await f.fix('deck/title', 'theirs')).problem).toBe('journal');
		expect(readFileSync(f.journal, 'utf8')).toBe(damaged);
		expect(f.trial.read('deck/title')).toBe(text);
	}
	unlinkSync(f.journal);
	symlinkSync(f.live.file('deck/title'), f.journal);
	expect((await f.recover()).problem).toBe('journal');
	expect(f.live.read('deck/title')).toBe('theirs');
	unlinkSync(f.journal);
	writeFileSync(f.journal, original);
	f.trial.git('update-ref', 'refs/heads/trial', f.seed, ours);
	expect((await f.recover()).problem).toBe('journal');
	expect((await f.abort()).problem).toBe('journal');
	expect(f.trial.read('deck/title')).toBe(text);
	expect(readFileSync(f.journal, 'utf8')).toBe(original);
});

it('선택을 확정하는 동안 다시 쓴 내용은 남기고 먼저 읽은 본문을 저장하지 않는다', async () => {
	const f = experiment();
	const ours = f.trial.commit({ 'deck/title': 'ours' });
	const theirs = f.live.commit({ 'deck/title': 'theirs' });
	await f.begin(ours, theirs);
	const record = readFileSync(f.journal);
	const file = f.trial.file('deck/title');
	const report = await inWriteQueue(() => resolveCatchup(f.target, { path: 'deck/title', choice: 'theirs' }, async (step) => {
		if (step === 'candidate') writeFileSync(file, 'changed');
	}));
	expect(report.problem).toBe('external');
	expect(f.trial.read('deck/title')).toBe('changed');
	expect(readFileSync(f.journal)).toEqual(record);
	expect((await f.fix('deck/title')).problem).toBeNull();
	const failed = await inWriteQueue(() => saveCatchup(f.target, async (step) => {
		if (step === 'recorded') writeFileSync(file, 'changed again');
	}));
	expect(failed.problem).toBe('external');
	expect(f.trial.git('rev-parse', 'HEAD')).toBe(ours);
	expect((await f.recover()).unresolved).toEqual([{ path: 'deck/title', kind: 'text' }]);
	expect(f.trial.read('deck/title')).toBe('changed again');
	expect((await f.save()).problem).toBe('unresolved');
});

it('실험에서 지워진 충돌 경로에 뒤늦게 생긴 무시 파일을 자동으로 교체하지 않는다', async () => {
	const f = experiment();
	const ours = f.trial.commit({ deleted: null, '.gitignore': 'ignored/\n.hub/\ndeleted\n' });
	const theirs = f.live.commit({ deleted: 'live' });
	await f.begin(ours, theirs);
	writeFileSync(f.trial.file('deleted'), 'untracked');
	expect(await f.fix('deleted', 'theirs')).toMatchObject({ problem: 'external', move: true, paths: [{ path: 'deleted', oid: null }] });
	expect(await f.abort()).toEqual({ head: ours, active: false, problem: null, unresolved: [] });
	expect(f.trial.read('deleted')).toBe('untracked');
});

it('전진 전에 중단한 자동 병합에서 외부 편집을 발견하면 기록과 편집을 보존한다', async () => {
	const f = experiment();
	const theirs = f.live.commit({ added: 'new' });
	processStep(f.target, { action: 'begin', ours: f.seed, theirs, stop: 'recorded' });
	const record = readFileSync(f.journal);
	writeFileSync(f.trial.file('extra'), 'after kill');
	expect((await f.recover()).problem).toBe('external');
	expect(f.trial.read('extra')).toBe('after kill');
	expect(readFileSync(f.journal)).toEqual(record);
	expect(f.trial.git('rev-parse', 'HEAD')).toBe(f.seed);
	writeFileSync(f.trial.file('extra'), 'keep');
	expect(await f.recover()).toEqual({ head: f.seed, active: false, problem: null, unresolved: [] });
	expect(existsSync(f.trial.file('added'))).toBe(false);
});

it('인덱스 잠금으로 실패한 뒤 사라진 인덱스는 이미 전진한 커밋에서 복구한다', async () => {
	const f = experiment();
	const theirs = f.live.commit({ added: 'new' });
	const lock = join(f.target.gitDir, 'index.lock');
	await expect(inWriteQueue(() => startCatchup(f.target, f.seed, theirs, async (step) => {
		if (step === 'moved') writeFileSync(lock, 'busy');
	}))).rejects.toThrow();
	expect(readFileSync(lock, 'utf8')).toBe('busy');
	expect(catchupActive(f.target)).toBe(true);
	expect(f.trial.git('rev-parse', 'HEAD')).toBe(theirs);
	unlinkSync(lock);
	unlinkSync(join(f.target.gitDir, 'index'));
	expect(await f.recover()).toEqual({ head: theirs, active: false, unresolved: [], problem: null });
	expect(f.trial.git('status', '--porcelain')).toBe('');
});

it('인덱스를 맞추기 직전에 스테이징한 원문을 지우지 않고, 스테이징을 풀면 따라잡기를 마친다', async () => {
	const f = experiment();
	const ours = f.trial.commit({ extra: 'edit' });
	const theirs = f.live.commit({ added: 'live' });
	let staged = false;
	const race = { start({ options }: { options: { args: string[] } }) {
		// 병합을 준비할 때가 아니라 브랜치를 옮긴 뒤 인덱스를 맞추는 때만 끼어든다.
		if (staged || !options.args.includes('read-tree') || f.trial.git('rev-parse', 'HEAD') === ours) return;
		staged = true;
		writeFileSync(f.trial.file('draft'), 'staged only');
		f.trial.git('add', 'draft');
		unlinkSync(f.trial.file('draft'));
	} };
	const spawns = tracingChannel<{ options: { args: string[] } }>('child_process.spawn');
	spawns.subscribe(race);
	const result = await f.begin(ours, theirs).finally(() => spawns.unsubscribe(race));
	expect(staged).toBe(true);
	expect(result).toMatchObject({ head: f.trial.git('rev-parse', 'HEAD'), active: true, problem: 'external' });
	expect(f.trial.git('show', ':draft')).toBe('staged only');
	expect((await f.recover()).problem).toBe('external');
	expect(f.trial.git('show', ':draft')).toBe('staged only');
	f.trial.git('restore', '--staged', '.');
	expect(await f.recover()).toEqual({ head: result.head, active: false, problem: null, unresolved: [] });
	expect(f.trial.git('show', '-s', '--format=%P')).toBe(ours + ' ' + theirs);
	expect(f.trial.git('status', '--porcelain')).toBe('');
});

it('커밋 직전 다른 쓰기가 전진한 브랜치와 기록을 그대로 둔다', async () => {
	const f = experiment();
	const ours = f.trial.commit({ extra: 'trial' });
	const theirs = f.live.commit({ added: 'new' });
	const result = await inWriteQueue(() => startCatchup(f.target, ours, theirs, async (step) => {
		if (step === 'recorded') f.trial.git('update-ref', 'refs/heads/trial', f.seed, ours);
	}));
	expect(result.problem).toBe('conflict');
	expect((await f.recover()).problem).toBe('journal');
	expect(f.trial.git('rev-parse', 'HEAD')).toBe(f.seed);
	expect(f.trial.read('extra')).toBe('trial');
	expect(existsSync(f.trial.file('added'))).toBe(false);
	expect(catchupActive(f.target)).toBe(true);
});

it('이름 변경과 삭제가 겹치면 실험의 부재를 유지하고 라이브 이름과 모드를 함께 고른다', async () => {
	const f = experiment();
	const ours = f.trial.commit({ old: null });
	const name = '-new\nfile\t이름';
	renameSync(f.live.file('old'), f.live.file(name));
	chmodSync(f.live.file(name), 0o755);
	const theirs = f.live.commit({});
	expect((await f.begin(ours, theirs)).unresolved).toEqual([{ path: name, kind: 'rename' }]);
	expect(existsSync(f.trial.file(name))).toBe(false);
	expect((await f.fix(name, 'theirs')).problem).toBeNull();
	expect((await f.save()).problem).toBeNull();
	expect(f.trial.read(name)).toBe('rename me');
	expect(statSync(f.trial.file(name)).mode & 0o100).toBe(0o100);
	expect(f.trial.git('status', '--porcelain')).toBe('');
});

it('파일 교체 중 강제 종료한 뒤 따라잡기 기록이 없으면 원문 묶음을 남기고 복구와 새 쓰기를 막는다', async () => {
	const f = experiment();
	const { live, trial, target, journal } = f;
	const theirs = live.commit({ extra: 'incoming', obsolete: null });
	processStep(target, { action: 'begin', ours: f.seed, theirs, stop: 'extra' });
	const folder = join(target.gitDir, 'hub-restore');
	const backup = join(folder, 'old-0');
	expect(readFileSync(backup, 'utf8')).toBe('keep');
	renameSync(journal, journal + '.saved');
	expect(catchupActive(target)).toBe(true);
	expect((await inspectCatchup(target)).problem).toBe('journal');
	expect((await f.recover()).problem).toBe('journal');
	expect((await f.begin(theirs, theirs)).problem).not.toBeNull();
	expect(readFileSync(backup, 'utf8')).toBe('keep');
	expect(trial.read('extra')).toBe('incoming');
	expect(trial.read('obsolete')).toBe('old too');
	renameSync(journal + '.saved', journal);
	processStep(target);
	expect(catchupActive(target)).toBe(false);
	expect(existsSync(folder)).toBe(false);
	expect(trial.git('status', '--porcelain')).toBe('');
});
