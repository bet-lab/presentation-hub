/** 한 개의 로컬 bare 원격, 이력과 기기 상태를 공유하지 않는 두 내용 저장소로 검증한다. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { devNull, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { openGitRemote } from '../../src/platform/git-remote.server.ts';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { resumeLand, type LandReport } from '../../src/slices/content-landing/land.server.ts';
import {
	deleteShared, listShared, openShared, shareExperiment, syncMain, type SyncMedia, type SyncPorts
} from '../../src/slices/content-landing/sync-flow.server.ts';
import { openWriteTransaction } from '../../src/slices/content-landing/transaction.server.ts';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

async function fixture(format = 'sha1') {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hub-sync-')));
	onTestFinished(() => {
		vi.unstubAllEnvs();
		rmSync(dir, { recursive: true, force: true });
	});
	const env = {
		PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file',
		GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'test@example.invalid',
		GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'test@example.invalid'
	};
	function repository(name: string, bare = false) {
		const root = join(dir, name);
		mkdirSync(root);
		const git = (...args: string[]) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8' }).trimEnd();
		git('init', '-q', '--template=', '--object-format=' + format, '-b', 'main', ...(bare ? ['--bare'] : []));
		if (!bare) git('remote', 'add', 'origin', join(dir, 'bare'));
		const live = { root, branch: 'main', commonDir: join(root, '.git'), gitDir: join(root, '.git') };
		function change(files: Record<string, string>) {
			for (const [path, text] of Object.entries(files)) {
				mkdirSync(dirname(join(root, path)), { recursive: true });
				writeFileSync(join(root, path), text);
			}
			git('add', '--all');
			git('commit', '-qm', 'change');
			return git('rev-parse', 'HEAD');
		}
		return { git, change, root, target: { live, remote: 'origin' } };
	}
	const bare = repository('bare', true);
	const other = repository('other');
	const live = repository('live with spaces');
	const base = other.change({ deck: 'base' });
	const send = () => other.git('push', '-q', 'origin', 'main');
	send();
	live.git('fetch', '-q', 'origin');
	live.git('checkout', '-q', '-b', 'main', 'origin/main');
	const events: string[] = [];
	const plans: { path: string; text: string; mode: string }[][] = [];
	const pending: LandReport[] = [];
	const media: SyncMedia = {
		plan(files) {
			plans.push(files.map(({ path, bytes, mode }) => ({ path, text: Buffer.from(bytes).toString(), mode })));
			return files.filter(file => file.path.startsWith('media/meta/')).map(({ bytes }) => JSON.parse(Buffer.from(bytes).toString()));
		},
		async download() { events.push('download'); },
		async upload() { events.push('upload'); },
		async offer() { events.push('offer'); },
		problem: error => error instanceof RangeError ? 'offline' : 'transfer',
		reason: String
	};
	const ports: SyncPorts<{ commit: string }> = {
		media,
		landing: {
			tx: await openWriteTransaction(live.target.live),
			async withCandidate(commit, use) {
				events.push('check ' + commit);
				await use({ commit });
				return true;
			},
			async publish(candidate, apply) {
				if (await apply() !== true) return false;
				events.push('publish ' + candidate.commit);
				return true;
			}
		},
		interrupted: report => { pending.push(report); },
		async conflict(commit) {
			events.push('conflict ' + commit);
			live.git('branch', 'resolve', commit);
			return 'resolve';
		}
	};
	const sync = () => inWriteQueue(() => syncMain(live.target, ports));
	const main = () => bare.git('rev-parse', 'main');
	const head = () => live.git('rev-parse', 'HEAD');
	const refs = () => bare.git('for-each-ref', '--format=%(refname)').split('\n');
	/** 실제 push의 직전·직후에만 장애를 일으킨다. 부모가 물려준 GIT_DIR는 사용하지 않는다. */
	function inject(script: string) {
		const bin = join(dir, 'bin');
		mkdirSync(bin, { recursive: true });
		writeFileSync(join(bin, 'git'), [
			'#!/bin/sh', 'set -eu', 'export PATH="${PATH#*:}"', script, 'exec git "$@"', ''
		].join('\n'), { mode: 0o755 });
		vi.stubEnv('PATH', bin + ':' + env.PATH);
	}
	return { ...live, other, bare, send, base, events, plans, pending, media, ports, sync, main, head, refs, inject };
}

it.each(['sha1', 'sha256'])('%s 원격 커밋의 매체를 검사하고 앞당긴 뒤, 갈라진 두 기기의 이력은 한 번만 병합·게시한다', async format => {
	const f = await fixture(format);
	const original = hash('original');
	const poster = hash('poster');
	const files = {
		['media/meta/' + original.slice(0, 2) + '/' + original + '.json']: JSON.stringify({ sha256: original, size: 8, type: 'video' }),
		['media/meta/' + poster.slice(0, 2) + '/' + poster + '.json']: JSON.stringify({ sha256: poster, size: 6, type: 'image' }),
		['media/derived/' + original + '/poster.v1.' + poster + '.json']: '{}\n'
	};
	const first = f.other.change({ ...files, deck: 'new' });
	f.send();
	const expected = Object.keys(files).sort().map(path => ({ path, text: files[path], mode: '100644' }));
	expect(await f.sync()).toMatchObject({ state: 'synced', head: first, remote: first, retry: 'none' });
	expect(f.plans).toEqual([expected, expected]);
	expect(f.events).toEqual(['download', 'check ' + first, 'publish ' + first, 'upload']);
	expect(readFileSync(join(f.root, 'deck'), 'utf8')).toBe('new');
	expect(f.git('status', '--porcelain')).toBe('');
	f.events.length = 0;
	const ours = f.change({ local: 'local' });
	const theirs = f.other.change({ another: 'remote' });
	f.send();
	expect(await f.sync()).toMatchObject({ state: 'synced' });
	const merged = f.head();
	expect(f.git('show', '-s', '--format=%P', merged)).toBe(ours + ' ' + theirs);
	expect(f.main()).toBe(merged);
	expect(f.git('rev-parse', 'refs/remotes/origin/main')).toBe(merged);
	expect(f.events).toEqual(['download', 'check ' + merged, 'publish ' + merged, 'upload']);
	f.events.length = 0;
	expect(await f.sync()).toMatchObject({ state: 'synced', head: merged });
	expect(f.events).toEqual(['download', 'upload']);
});

it('미설정이면 동기화와 모든 실험 연산을 끈다. 경로·옵션·복수 전송 주소는 거절하고 원문은 반환하지 않는다', async () => {
	const f = await fixture();
	const off = { ...f.target, remote: null };
	const ref = { name: 'trial', commit: f.base };
	const create = vi.fn(async () => {});
	await inWriteQueue(async () => {
		expect((await syncMain(off, f.ports)).state).toBe('disabled');
		expect((await shareExperiment(off, ref, f.media)).state).toBe('disabled');
		expect((await openShared(off, ref, f.media, create)).state).toBe('disabled');
		expect((await deleteShared(off, ref)).state).toBe('disabled');
		expect(await listShared(off)).toEqual([]);
		for (const remote of [f.bare.root, '--mirror', 'https://secret.invalid/']) {
			const report = await syncMain({ ...off, remote }, f.ports);
			expect(report).toMatchObject({ state: 'stopped', stage: 'fetch', retry: 'manual' });
			expect(JSON.stringify(report)).not.toContain(remote);
		}
	});
	f.git('remote', 'set-url', '--add', '--push', 'origin', f.bare.root);
	f.git('remote', 'set-url', '--add', '--push', 'origin', join(f.root, 'unreachable'));
	expect(await f.sync()).toMatchObject({ stage: 'fetch', problem: 'fetch', retry: 'manual' });
	expect(f.events).toEqual([]);
	expect(create).not.toHaveBeenCalled();
});

it('내려받기, 후보 검사, 게시 준비가 각각 실패해도 앞 라이브를 유지하고 후속 저장·반영을 허용한다', async () => {
	const f = await fixture();
	const theirs = f.other.change({ remote: 'change' });
	f.send();
	const normal = { ...f.ports.landing };
	const media = { ...f.media };
	f.media.plan = () => { throw new Error(f.root); };
	expect(await f.sync()).toMatchObject({ stage: 'download', problem: 'metadata', retry: 'manual' });
	f.media.plan = media.plan;
	f.media.download = async () => { throw new Error(f.root); };
	const result = await f.sync();
	expect(result).toMatchObject({ state: 'stopped', stage: 'download', problem: 'transfer', retry: 'manual' });
	expect(JSON.stringify(result)).not.toContain(f.root);
	f.media.download = media.download;
	f.ports.landing.withCandidate = async () => false;
	expect(await f.sync()).toMatchObject({ stage: 'land', problem: 'validation' });
	f.ports.landing.withCandidate = normal.withCandidate;
	f.ports.landing.publish = async () => false;
	expect(await f.sync()).toMatchObject({ stage: 'land', problem: 'prepare' });
	expect(f.head()).toBe(f.base);
	expect(f.git('status', '--porcelain')).toBe('');
	expect(f.events).toEqual(['download', 'download', 'check ' + theirs]);
	const tx = await openWriteTransaction(f.target.live);
	const next = await inWriteQueue(() => tx.save({
		expected: f.base, changes: [{ path: 'followup', bytes: Buffer.from('save') }], message: 'followup'
	}));
	expect(next.problem).toBeNull();
	f.ports.landing = normal;
	expect((await f.sync()).state).toBe('synced');
	expect(f.git('show', '-s', '--format=%P')).toBe(next.head + ' ' + theirs);
});

it('병합 충돌은 원격 커밋을 고정한 실험만 만들고 라이브와 앞 세대를 보존한다', async () => {
	const f = await fixture();
	const ours = f.change({ deck: 'ours' });
	const theirs = f.other.change({ deck: 'theirs' });
	f.send();
	expect(await f.sync()).toMatchObject({
		state: 'stopped', stage: 'conflict', problem: 'merge', retry: 'land', head: ours, remote: theirs, experiment: 'resolve'
	});
	expect(f.git('rev-parse', 'resolve')).toBe(theirs);
	expect(f.events).toEqual(['download', 'conflict ' + theirs]);
	expect(f.head()).toBe(ours);
	expect(f.main()).toBe(theirs);
	expect(f.git('status', '--porcelain')).toBe('');
});

it('브랜치 이동 뒤 중단한 기록은 일반 반영 재개에서 복구한다. 복구 전에는 올리지 않는다', async () => {
	const f = await fixture();
	const next = f.other.change({ deck: 'new' });
	f.send();
	let stop = true;
	f.ports.landing.tx = await openWriteTransaction(f.target.live, async step => {
		if (stop && (step === 'moved' || step === 'file')) throw new Error('interrupted');
	});
	expect(await f.sync()).toMatchObject({ stage: 'land', problem: 'recovery', retry: 'recover' });
	expect(f.pending).toHaveLength(1);
	expect(f.head()).toBe(next);
	expect(existsSync(join(f.root, '.git/hub-write.json'))).toBe(true);
	expect(f.events).not.toContain('upload');
	stop = false;
	expect(await inWriteQueue(() => resumeLand(f.pending[0], f.ports.landing))).toMatchObject({ head: next, problem: null });
	expect(existsSync(join(f.root, '.git/hub-write.json'))).toBe(false);
	expect((await f.sync()).state).toBe('synced');
	expect(f.events).toEqual(['download', 'check ' + next, 'check ' + next, 'publish ' + next, 'download', 'upload']);
});

it('매체 올리기에 실패해도 이미 게시한 병합을 유지한다. 다음 회차에 다시 시도해도 중복 게시하지 않는다', async () => {
	const f = await fixture();
	const ours = f.change({ local: 'here' });
	const theirs = f.other.change({ another: 'there' });
	f.send();
	const upload = f.media.upload;
	f.media.upload = async () => { throw new RangeError('store offline'); };
	const first = await f.sync();
	const merged = f.head();
	expect(first).toMatchObject({ state: 'unpublished', stage: 'upload', problem: 'offline', retry: 'next', head: merged });
	expect(f.git('show', '-s', '--format=%P')).toBe(ours + ' ' + theirs);
	expect(f.main()).toBe(theirs);
	f.media.upload = async () => { throw new Error('bad bytes'); };
	expect(await f.sync()).toMatchObject({ state: 'unpublished', stage: 'upload', problem: 'transfer', retry: 'next' });
	expect(f.main()).toBe(theirs);
	f.media.upload = upload;
	expect(await f.sync()).toMatchObject({ state: 'synced', head: merged });
	expect(f.main()).toBe(merged);
	expect(f.events.filter(event => event.startsWith('publish'))).toEqual(['publish ' + merged]);
});

it('올리는 사이 저장해도 매체를 확인한 커밋 하나만 보낸다. 태그·보관·다른 실험·부모 환경은 제외한다', async () => {
	const f = await fixture();
	const pinned = f.change({ 'media/meta/page': '{"sha256":"first"}' });
	f.git('branch', 'unshared', pinned);
	f.git('tag', '-a', 'local-tag', '-m', 'only here', pinned);
	f.git('update-ref', 'refs/hub/trash/old', pinned);
	f.git('config', 'push.followTags', 'true');
	f.git('config', 'remote.origin.mirror', 'true');
	f.git('config', '--add', 'remote.origin.push', 'refs/heads/*:refs/heads/*');
	f.git('config', '--add', 'remote.origin.fetch', '+refs/heads/main:refs/heads/unshared');
	vi.stubEnv('GIT_DIR', f.other.target.live.gitDir);
	vi.stubEnv('GIT_WORK_TREE', f.other.root);
	vi.stubEnv('GIT_INDEX_FILE', join(f.other.root, 'never'));
	const sent: string[][] = [];
	let later = '';
	f.media.upload = async objects => {
		sent.push(objects.map(item => item.sha256));
		if (!later) {
			later = f.change({ 'media/meta/page': '{"sha256":"later"}' });
			f.git('branch', pinned, later);
		}
	};
	expect(await f.sync()).toMatchObject({ state: 'unpublished', retry: 'next', problem: 'changed', head: pinned, remote: pinned });
	expect(f.main()).toBe(pinned);
	expect(f.head()).toBe(later);
	expect(f.refs()).toEqual(['refs/heads/main']);
	expect(await f.sync()).toMatchObject({ state: 'synced', head: later });
	expect(f.main()).toBe(later);
	expect(f.git('rev-parse', 'unshared')).toBe(pinned);
	expect(sent).toEqual([['first'], ['later']]);
	expect(f.refs()).toEqual(['refs/heads/main']);
});

it('push 응답이 사라지면 원격 조회로 성공·실패·미확인을 가르고 다음 회차에 이어 간다', async () => {
	const f = await fixture();
	const pinned = f.change({ local: 'mine' });
	f.inject('if [ "$3" = push ]; then echo "secret.invalid" >&2; exit 1; fi');
	expect(await f.sync()).toMatchObject({ state: 'unpublished', stage: 'push', problem: 'push', retry: 'next', remote: f.base });
	expect(f.main()).toBe(f.base);
	f.inject('if [ "$3" = push ]; then git "$@"; exit 1; fi');
	expect(await f.sync()).toMatchObject({ state: 'synced', head: pinned, remote: pinned });
	expect(f.main()).toBe(pinned);
	const next = f.change({ local: 'second' });
	f.inject([
		'if [ "$3" = push ]; then git "$@"; : > ../lost; exit 1; fi',
		'if [ "$3" = ls-remote ] && [ -f ../lost ]; then exit 1; fi'
	].join('\n'));
	const result = await f.sync();
	expect(result).toMatchObject({ state: 'unpublished', stage: 'push', problem: 'unknown', retry: 'next', remote: null });
	expect(JSON.stringify(result)).not.toContain('secret.invalid');
	expect(f.main()).toBe(next);
	f.inject('');
	expect(await f.sync()).toMatchObject({ state: 'synced', head: next });
});

it('원격이 먼저 나가면 가져오기부터 다시 검사한다. 두 번 연속이면 다음 회차에 양보한다', async () => {
	const f = await fixture();
	const local = f.change({ local: 'ours' });
	const remote: string[] = [];
	f.media.upload = async () => {
		if (remote.length < 2) {
			remote.push(f.other.change({ shared: 'other-' + remote.length }));
			f.send();
		}
	};
	const result = await f.sync();
	expect(result).toMatchObject({ state: 'unpublished', problem: 'ahead', retry: 'next', remote: remote[1] });
	expect(f.main()).toBe(remote[1]);
	const first = f.head();
	expect(f.git('show', '-s', '--format=%P', first)).toBe(local + ' ' + remote[0]);
	expect(f.events.filter(event => event === 'download')).toHaveLength(2);
	expect(await f.sync()).toMatchObject({ state: 'synced' });
	expect(f.git('show', '-s', '--format=%P')).toBe(first + ' ' + remote[1]);
	expect(f.main()).toBe(f.head());
});

it.each(['sha1', 'sha256'])('%s 지정한 실험만 공유하고 다른 기기에서 처음 열 때만 해당 매체와 작업 사본을 준비한다', async format => {
	const f = await fixture(format);
	const name = 'story';
	f.other.git('checkout', '-qb', name);
	const commit = f.other.change({ 'media/meta/page': '{"sha256":"trial"}' });
	const ref = { name, commit };
	f.other.git('branch', 'private');
	f.other.git('update-ref', 'refs/hub/trash/story', commit);
	f.other.git('checkout', '-q', 'main');
	const share = () => inWriteQueue(() => shareExperiment(f.other.target, ref, f.media));
	const received: string[] = [];
	f.media.download = async objects => { received.push(...objects.map(item => item.sha256)); };
	for (const [error, problem] of [[new Error('bad bytes'), 'transfer'], [new RangeError('store offline'), 'offline']] as const) {
		f.media.upload = async () => { throw error; };
		expect(await share()).toMatchObject({ stage: 'upload', problem, retry: 'manual' });
	}
	expect(f.refs()).toEqual(['refs/heads/main']);
	const uploads: string[] = [];
	f.media.upload = async objects => { uploads.push(...objects.map(item => item.sha256)); };
	expect(await share()).toMatchObject({ state: 'synced', remote: commit, experiment: name });
	expect(uploads).toEqual(['trial']);
	expect(f.refs()).toEqual(['refs/heads/main', 'refs/heads/story']);
	expect(await f.sync()).toMatchObject({ state: 'synced', head: f.base });
	expect(await inWriteQueue(() => listShared(f.target))).toEqual([ref]);
	expect(received).toEqual([]);
	const create = vi.fn(async ({ name, commit }) => { f.git('branch', name, commit); });
	const open = () => inWriteQueue(() => openShared(f.target, ref, f.media, create));
	const download = f.media.download;
	f.media.download = async () => { throw new RangeError('store offline'); };
	expect(await open()).toMatchObject({ stage: 'download', problem: 'offline', retry: 'manual' });
	f.media.download = download;
	expect(await open()).toMatchObject({ state: 'synced', head: commit });
	expect(received).toEqual(['trial']);
	expect(f.git('rev-parse', name)).toBe(commit);
	expect(await open()).toMatchObject({ stage: 'open', problem: 'changed' });
	expect(create).toHaveBeenCalledExactlyOnceWith(ref);
	expect(await inWriteQueue(() => deleteShared(f.target, ref))).toMatchObject({ state: 'synced', remote: null });
	expect(f.refs()).toEqual(['refs/heads/main']);
	expect(await inWriteQueue(() => listShared(f.target))).toEqual([]);
	expect(f.git('rev-parse', name)).toBe(commit);
});

it('공유·열기·삭제는 관리 이름과 전체 OID만 받는다. 확인 뒤 원격이 바뀌면 삭제 순간에도 보호한다', async () => {
	const f = await fixture();
	f.other.git('branch', 'trial', f.base);
	f.other.git('push', '-q', 'origin', 'trial');
	const advanced = f.other.change({ deck: 'another' });
	f.send();
	expect((await f.sync()).state).toBe('synced');
	const create = vi.fn(async () => {});
	await inWriteQueue(async () => {
		for (const name of ['main', '--all', 'refs/hub/trash/trial', 'trial:main', 'bad/path']) {
			const ref = { name, commit: f.base };
			expect((await shareExperiment(f.target, ref, f.media)).problem).toBe('invalid');
			expect((await openShared(f.target, ref, f.media, create)).problem).toBe('invalid');
			expect((await deleteShared(f.target, ref)).problem).toBe('invalid');
		}
		const stale = { name: 'trial', commit: advanced };
		expect((await deleteShared(f.target, stale)).problem).toBe('changed');
		expect((await openShared(f.target, stale, f.media, create)).problem).toBe('changed');
		expect((await shareExperiment(f.target, { ...stale, commit: 'HEAD' }, f.media)).problem).toBe('invalid');
	});
	expect(create).not.toHaveBeenCalled();
	const ref = { name: 'trial', commit: f.base };
	f.inject('if [ "$3" = push ]; then git -C ../bare update-ref refs/heads/trial refs/heads/main; fi');
	expect(await inWriteQueue(() => deleteShared(f.target, ref))).toMatchObject({ stage: 'delete', problem: 'ahead' });
	expect(f.bare.git('rev-parse', 'trial')).toBe(advanced);
	expect(await inWriteQueue(() => deleteShared(f.target, ref))).toMatchObject({ stage: 'delete', problem: 'changed' });
	expect(f.main()).toBe(advanced);
});

it('추적 브랜치가 로컬 브랜치의 별칭이면 가져오기를 거절하고 라이브를 옮기지 않는다', async () => {
	const f = await fixture();
	f.git('symbolic-ref', 'refs/remotes/origin/main', 'refs/heads/main');
	f.other.change({ deck: 'remote' });
	f.send();
	expect(await f.sync()).toMatchObject({ state: 'stopped', stage: 'fetch' });
	expect(f.head()).toBe(f.base);
	expect(f.events).toEqual([]);
});

it('fetch 실패는 라이브와 추적 ref를 보존한다. 원격 이름이 이동해도 처음 확인한 OID부터 검사한다', async () => {
	const f = await fixture();
	const first = f.other.change({ deck: 'first' });
	f.send();
	f.other.git('push', '-q', 'origin', 'main:refs/heads/also-first');
	const second = f.other.change({ deck: 'second' });
	f.other.git('push', '-q', 'origin', 'main:refs/heads/later');
	f.inject('if [ "$3" = fetch ]; then echo secret.invalid >&2; exit 1; fi');
	const result = await f.sync();
	expect(result).toMatchObject({ state: 'stopped', stage: 'fetch', problem: 'fetch', retry: 'next' });
	expect(JSON.stringify(result)).not.toContain('secret.invalid');
	expect(f.git('rev-parse', 'refs/remotes/origin/main')).toBe(f.base);
	expect(f.head()).toBe(f.base);
	expect(f.events).toEqual([]);
	f.inject('if [ "$3" = fetch ]; then git -C ../bare update-ref refs/heads/main refs/heads/later; fi');
	expect(await f.sync()).toMatchObject({ state: 'synced', head: second });
	expect(f.events).toEqual([
		'download', 'check ' + first, 'publish ' + first, 'upload',
		'download', 'check ' + second, 'publish ' + second, 'upload'
	]);
});

it('원격이 거절하거나 닿지 않은 까닭을 정해진 이름으로 서버 로그에 남기고, Git의 글은 싣지 않는다', async () => {
	const f = await fixture();
	vi.useFakeTimers({ toFake: ['performance'] });
	onTestFinished(() => { vi.useRealTimers(); });
	const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
	onTestFinished(() => log.mockRestore());
	// Git 2.x와 OpenSSH가 실제로 적은 글에서 주소만 바꿨다
	const address = 'https://user:token@secret.invalid/lab.git/';
	for (const [text, code] of [
		[`fatal: could not read Username for '${address}': terminal prompts disabled`, 'REMOTE_LOGIN'],
		[`remote: Invalid username or token.\nfatal: Authentication failed for '${address}'`, 'REMOTE_LOGIN'],
		[`fatal: unable to access '${address}': The requested URL returned error: 403`, 'REMOTE_LOGIN'],
		['git@secret.invalid: Permission denied (publickey).\nfatal: Could not read from remote repository.', 'REMOTE_LOGIN'],
		['ERROR: Permission to lab/decks.git denied to user.\nfatal: Could not read from remote repository.', 'REMOTE_LOGIN'],
		['ERROR: The key you are authenticating with has been marked as read only.', 'REMOTE_LOGIN'],
		['Received disconnect from 192.0.2.1 port 22:2: Too many authentication failures', 'REMOTE_LOGIN'],
		["fatal: Unable to create temporary file '/기기/경로/.git/objects/pack/tmp_pack_XXXXXX': Permission denied", 'exit 128'],
		[`remote: Repository not found.\nfatal: repository '${address}' not found`, 'REMOTE_MISSING'],
		[`fatal: unable to access '${address}': Could not resolve host: secret.invalid`, 'REMOTE_UNREACHABLE'],
		[`fatal: unable to access '${address}': Failed to connect to secret.invalid port 443 after 9 ms: Couldn't connect to server`, 'REMOTE_UNREACHABLE'],
		['ssh: connect to host secret.invalid port 22: Connection refused\nfatal: Could not read from remote repository.', 'REMOTE_UNREACHABLE'],
		[`fatal: unable to access '${address}': SSL certificate problem: self signed certificate`, 'REMOTE_CERTIFICATE'],
		['Host key verification failed.\nfatal: Could not read from remote repository.', 'REMOTE_HOST_KEY'],
		[`fatal: secret.invalid 이 낯선 답을 했다`, 'exit 128']
	]) {
		log.mockClear();
		vi.advanceTimersByTime(60_000);
		f.inject(`if [ "$3" = ls-remote ]; then printf '%b\\n' ${JSON.stringify(text)} >&2; exit 128; fi`);
		expect(await f.sync()).toMatchObject({ state: 'stopped', stage: 'fetch', problem: 'fetch' });
		expect(log.mock.calls.map(([line]) => line)).toEqual([
			expect.stringMatching(new RegExp(`^\\[content-landing\\] failed: sync · git ls-remote ${code} · \\d+ms`))
		]);
	}
	log.mockClear();
	f.inject('');
	f.bare.git('branch', '-m', 'main', 'renamed');
	expect(await f.sync()).toMatchObject({ stage: 'fetch', problem: 'fetch' });
	expect(log.mock.calls.map(([line]) => line)).toEqual([expect.stringMatching(/failed: sync · REMOTE_NO_MAIN · /)]);
	log.mockClear();
	f.git('remote', 'set-url', '--add', 'origin', address);
	expect(await f.sync()).toMatchObject({ stage: 'fetch', problem: 'fetch' });
	expect(log.mock.calls.map(([line]) => line)).toEqual([expect.stringMatching(/failed: sync · REMOTE_SETTING · /)]);
});

it('열 수 있는 파일이 바닥나 Git을 띄우지 못하면 그 까닭으로 실패하고 서버는 계속 돈다', async () => {
	const f = await fixture();
	writeFileSync(join(f.root, '../starved.mjs'), `
import { closeSync, openSync } from 'node:fs';
import { openGitRemote } from ${JSON.stringify(new URL('../../src/platform/git-remote.server.ts', import.meta.url).href)};
const remote = await openGitRemote(${JSON.stringify(f.root)}, 'origin');
const held = [];
try { for (;;) held.push(openSync('/dev/null')); } catch {}
const code = await remote.heads().then(() => 'answered', (error) => error.code);
for (const fd of held) closeSync(fd);
console.log(code, (await remote.heads()).includes('refs/heads/main'));
`);
	const ran = execFileSync('/bin/sh', ['-c', 'ulimit -n 64; exec "$0" "$1"', process.execPath, join(f.root, '../starved.mjs')], { encoding: 'utf8' });
	expect(ran.trim()).toBe('EMFILE true');
});

it('답하지 않는 HTTPS 원격에 묻다가 그만두면 Git이 띄운 전송 도우미의 연결까지 끊고 알린다', async () => {
	const f = await fixture();
	const sockets = new Set<Socket>();
	const server = createServer((socket) => {
		sockets.add(socket);
		socket.on('error', () => {}).on('close', () => sockets.delete(socket)).resume();
	}).listen(0, '127.0.0.1');
	await once(server, 'listening');
	onTestFinished(() => {
		for (const socket of sockets) socket.destroy();
		server.close();
	});
	const at = server.address();
	f.git('remote', 'set-url', 'origin', `https://127.0.0.1:${typeof at === 'object' && at ? at.port : 0}/lab.git`);
	const remote = await openGitRemote(f.root, 'origin');
	const stop = new AbortController();
	const asked = remote.heads(stop.signal);
	const ended = expect(asked).rejects.toMatchObject({ code: 'ABORT_ERR' });
	await expect.poll(() => sockets.size, { timeout: 10_000 }).toBe(1);
	stop.abort();
	await ended;
	await expect.poll(() => sockets.size).toBe(0);
	await expect(remote.heads(stop.signal)).rejects.toMatchObject({ code: 'ABORT_ERR' });
	expect(sockets.size).toBe(0);
});

it('공유 도중의 후속 저장은 다음 명시적 공유까지 보내지 않는다. 낡은 커밋으로는 재실행할 수 없다', async () => {
	const f = await fixture();
	const name = 'trial';
	f.git('branch', name, f.base);
	const later = f.change({ local: 'later' });
	const share = (commit: string) => inWriteQueue(() => shareExperiment(f.target, { name, commit }, f.media));
	f.media.upload = async () => { f.git('update-ref', 'refs/heads/trial', later); };
	expect(await share(f.base)).toMatchObject({ state: 'unpublished', stage: 'push', problem: 'changed', retry: 'manual' });
	expect(f.bare.git('rev-parse', name)).toBe(f.base);
	expect(await share(f.base)).toMatchObject({ stage: 'share', problem: 'changed' });
	expect(await share(later)).toMatchObject({ state: 'synced', head: later });
	expect(f.bare.git('rev-parse', name)).toBe(later);
	expect(f.main()).toBe(f.base);
});
