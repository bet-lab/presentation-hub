/** 임시 내용 저장소에서 B가 고정한 커밋과 실제 Git의 파일·인덱스·참조·병합 결과를 대조한다. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { landBranch, landCommit, mergeCommits, resumeLand, type LandPorts } from '../../src/slices/content-landing/land.server.ts';

/** 조립부만 아는 세대 자료가 검사에서 게시까지 보존되는지 본다. */
type Candidate = { commit: string; generation: string };
type Decision = Awaited<ReturnType<Parameters<LandPorts<Candidate>['publish']>[1]>>;

const branch = 'study/직접-만든-실험';

/** 테스트마다 외부 설정과 Git 환경이 없는 별도 저장소를 만들고 실패해도 전체를 치운다. */
function fixture(format = 'sha1') {
	const dir = mkdtempSync(join(tmpdir(), 'hub-land-test-'));
	onTestFinished(() => {
		vi.unstubAllEnvs();
		rmSync(dir, { recursive: true, force: true });
	});
	const root = join(dir, 'live with spaces');
	const scratch = join(dir, 'scratch');
	mkdirSync(root);
	mkdirSync(scratch);
	vi.stubEnv('TMPDIR', scratch);
	const env = {
		PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
		GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
		GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid'
	};
	/** 시험용 명령은 기능 감지를 바꾸는 PATH의 영향을 받지 않는다. */
	const git = (...args: string[]) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8' }).trimEnd();
	/** 파일 하나를 현재 작업 트리에 커밋하고 전체 OID를 준다. */
	function change(path: string, text: string) {
		writeFileSync(join(root, path), text);
		git('add', '--', path);
		git('commit', '-qm', 'change ' + path);
		return git('rev-parse', 'HEAD');
	}
	git('init', '-q', '--template=', '--object-format=' + format, '-b', 'main');
	const base = change('deck', 'base');
	git('checkout', '-qb', branch);
	const source = change('deck', 'experiment');
	git('checkout', '-q', 'main');
	const published = ['old'];
	const checked: string[] = [];
	/** HEAD, 인덱스의 원문, 모든 추적·미추적 파일, 워크트리 등록과 기존 세대를 관찰한다. */
	function live() {
		return {
			head: git('rev-parse', 'HEAD'),
			index: readFileSync(join(root, '.git/index')),
			files: readdirSync(root).filter(name => name !== '.git').map(name => [name, readFileSync(join(root, name))]),
			worktrees: git('worktree', 'list', '--porcelain'),
			published: [...published]
		};
	}
	/** Git을 가로채는 작은 실행 파일로 구버전의 도움말과 병합 중인 외부 변경을 재현한다. */
	function shim(script: string) {
		const bin = join(dir, 'bin');
		mkdirSync(bin);
		writeFileSync(join(bin, 'git'), '#!/bin/sh\nset -eu\nexport PATH="${PATH#*:}"\n' + script + '\nexec git "$@"\n', { mode: 0o755 });
		vi.stubEnv('PATH', bin + ':' + env.PATH);
	}
	/** A의 읽기 포트처럼 현재 HEAD를 돌려준다. 쓰기 포트는 Git의 조건부 ref 이동을 실제로 실행한다. */
	const inspect = async () => ({ head: git('rev-parse', 'HEAD'), paths: [], problem: null });
	const ports: LandPorts<Candidate> = {
		tx: {
			recover: inspect, inspect,
			async apply({ expected, commit }) {
				const head = git('rev-parse', 'HEAD');
				if (head !== expected) return { head, problem: 'conflict', paths: [] };
				git('update-ref', 'refs/heads/main', commit, expected);
				git('read-tree', '--reset', '-u', commit);
				return inspect();
			}
		},
		async withCandidate(commit, use) {
			checked.push(commit);
			await use({ commit, generation: git('rev-parse', commit + '^{tree}') });
			return true;
		},
		async publish(candidate, apply) {
			const result = await apply();
			if (result !== true) return false;
			published.push(candidate.generation);
			return true;
		}
	};
	return { root, scratch, git, change, shim, base, source, live, published, checked, ports };
}

it.each(['sha1', 'sha256'])('%s 직접 만든 실험을 같은 이름의 태그와 구분하고 고정한 커밋으로 앞당겨 한 번만 게시한다', async format => {
	const f = fixture(format);
	f.git('worktree', 'add', '-q', join(f.root, '..', 'manual'), branch);
	f.git('tag', branch, f.base);
	const input = { root: f.root, branch, checkout: { commit: f.source } };
	const first = await landBranch(input, f.ports);
	expect(first).toEqual({ expected: f.base, head: f.source, source: f.source, commit: f.source, paths: [], problem: null });
	expect(f.git('status', '--porcelain')).toBe('');
	expect(readFileSync(join(f.root, 'deck'), 'utf8')).toBe('experiment');
	const repeat = await landBranch(input, f.ports);
	expect(repeat).toMatchObject({ expected: f.source, head: f.source, problem: null });
	const ahead = f.change('later', 'live');
	expect(await landCommit({ root: f.root, source: f.source }, f.ports)).toMatchObject({ head: ahead, commit: ahead, problem: null });
	expect(f.checked).toEqual([f.source]);
	expect(f.published).toEqual(['old', f.git('rev-parse', f.source + '^{tree}')]);
	expect(readdirSync(f.scratch)).toEqual([]);
});

it('브랜치와 같은 이름의 경로나 태그, ref 접두사·별칭, 임의 revision과 제어 문자를 해석하지 않는다', async () => {
	const f = fixture();
	f.git('tag', 'only-tag', f.source);
	f.git('symbolic-ref', 'refs/heads/alias', 'refs/heads/' + branch);
	const before = f.live();
	for (const name of ['', 'main', 'HEAD', '@', 'study', 'deck', 'only-tag', 'alias', 'refs/heads/' + branch,
		'../deck', '/deck', 'a//b', 'a\\b', '--help', '-x', branch + '~', branch + '^', branch + '@{0}',
		branch + ':deck', branch + '\n', branch + '\0', '@{-1}', f.source, 'a'.repeat(150000)]) {
		expect((await landBranch({ root: f.root, branch: name }, f.ports)).problem, name.slice(0, 50)).toBe('branch');
	}
	expect(f.live()).toEqual(before);
	expect(f.checked).toEqual([]);
});

it('CLI가 확인한 실험 tip이 바뀌었거나 A 복구가 거절되면 검사·반영 전에 멈춘다', async () => {
	const f = fixture();
	const input = { root: f.root, branch, checkout: { commit: f.base } };
	const before = f.live();
	expect(await landBranch(input, f.ports)).toMatchObject({ problem: 'conflict', source: f.source, commit: null });
	f.ports.tx.recover = async () => ({ head: f.base, paths: ['deck'], problem: 'external' });
	expect(await landBranch(input, f.ports)).toMatchObject({ problem: 'external', paths: ['deck'], source: null });
	expect(f.live()).toEqual(before);
	expect(f.checked).toEqual([]);
});

it('고정 OID 연산은 커밋만 받고 축약 이름·없는 객체·태그·트리와 무관한 이력을 거절한다', async () => {
	const f = fixture();
	const tree = f.git('rev-parse', 'HEAD^{tree}');
	f.git('tag', '-a', 'tag', '-m', 'annotation', f.source);
	const orphan = f.git('commit-tree', tree, '-m', 'other history');
	const before = f.live();
	for (const source of [branch, 'HEAD', f.source.slice(0, 12), f.source + '\n', tree, f.git('rev-parse', 'tag'), '1'.repeat(40), '0'.repeat(64)]) {
		expect(await landCommit({ root: f.root, source }, f.ports)).toMatchObject({ problem: 'invalid', commit: null });
	}
	expect(await landCommit({ root: f.root, source: orphan }, f.ports)).toMatchObject({ problem: 'unrelated', commit: null });
	expect(f.live()).toEqual(before);
	expect(f.checked).toEqual([]);
});

describe.each(['기본 Git', 'write-tree 미지원 Git'])('%s', mode => {
	/** 구버전은 merge-tree 도움말에서 지원 표기를 빼고 실제 --write-tree 사용도 실패시킨다. */
	function setup(extra = '') {
		const f = fixture();
		const legacy = mode === '기본 Git' ? '' : `
case " $* " in
  *" merge-tree -h "*) echo "usage: git merge-tree <base-tree> <branch1> <branch2>" >&2; exit 129 ;;
  *" merge-tree "*) exit 128 ;;
esac`;
		f.shim(legacy + '\n' + extra);
		return f;
	}

	it('병합 중 브랜치 이름이 사라져도 고정한 두 부모와 두 변경을 그대로 반영한다', async () => {
		const f = setup(`case " $* " in
  *" merge-base "*) git -C "$(dirname "$0")/../live with spaces" branch -m '${branch}' moved ;;
esac`);
		const ours = f.change('also', 'main edit');
		const result = await landBranch({ root: f.root, branch }, f.ports);
		expect(result).toMatchObject({ expected: ours, source: f.source, problem: null });
		expect(f.git('rev-parse', 'moved')).toBe(f.source);
		expect(f.git('log', '-1', '--format=%P')).toBe(ours + ' ' + f.source);
		expect(f.git('status', '--porcelain')).toBe('');
		expect(f.git('show', 'HEAD:deck')).toBe('experiment');
		expect(f.git('show', 'HEAD:also')).toBe('main edit');
		expect(f.checked).toEqual([result.head]);
		expect(f.published).toEqual(['old', f.git('rev-parse', 'HEAD^{tree}')]);
		expect(readdirSync(f.scratch)).toEqual([]);
	});

	it('충돌하면 그 파일을 알리고 기존 HEAD·인덱스 원문·작업 파일·세대와 등록된 워크트리를 유지한다', async () => {
		const f = setup();
		const ours = f.change('deck', 'conflicting');
		const before = f.live();
		expect(await mergeCommits({ root: f.root, ours, theirs: f.source })).toEqual({ commit: null, problem: 'merge', base: f.base, paths: ['deck'], strays: [] });
		expect(await landBranch({ root: f.root, branch }, f.ports)).toMatchObject({ head: ours, problem: 'merge', commit: null, paths: [] });
		expect(f.live()).toEqual(before);
		expect(f.checked).toEqual([]);
		expect(readdirSync(f.scratch)).toEqual([]);
	});

	it('두 기기가 엇갈려 합친 이력에서는 두 공통 조상을 먼저 합친 커밋을 기준으로 삼는다', async () => {
		const f = setup();
		const cross = (from: string, onto: string) => {
			f.git('checkout', '-q', onto);
			f.git('merge', '-q', '--no-ff', '-m', 'cross', from);
		};
		const live = f.change('also', 'live');
		cross(f.source, 'main');
		cross(live, branch);
		const theirs = f.change('deck', 'experiment again');
		f.git('checkout', '-q', 'main');
		const ours = f.change('also', 'live again');
		expect(f.git('merge-base', '--all', ours, theirs).split('\n').sort()).toEqual([f.source, live].sort());
		const merged = await mergeCommits({ root: f.root, ours, theirs });
		expect(merged.problem).toBeNull();
		expect(['deck', 'also'].map((path) => f.git('show', merged.commit + ':' + path))).toEqual(['experiment again', 'live again']);

		const clash = await mergeCommits({ root: f.root, ours: f.change('deck', 'clash'), theirs });
		if (clash.problem !== 'merge') throw new Error('충돌하지 않음');
		expect(clash).toMatchObject({ commit: null, paths: ['deck'], strays: [] });
		expect(f.git('log', '-1', '--format=%P', clash.base).split(' ').sort()).toEqual([f.source, live].sort());
		expect(['deck', 'also'].map((path) => f.git('show', clash.base + ':' + path))).toEqual(['experiment', 'live']);
		expect(readdirSync(f.scratch)).toEqual([]);
	});

	it('두 공통 조상이 서로 충돌해도, 합칠 두 쪽이 겹치지 않으면 합친다', async () => {
		const f = setup();
		const live = f.change('deck', 'live');
		/** 충돌을 실험의 것으로 푼 병합 커밋이다 */
		const cross = (from: string, onto: string) => {
			f.git('checkout', '-q', onto);
			f.git('merge', '-q', '--no-ff', '-s', 'ours', '-m', 'cross', from);
			f.git('checkout', '-q', f.source, '--', 'deck');
			f.git('commit', '-q', '--amend', '-m', 'cross');
		};
		cross(f.source, 'main');
		cross(live, branch);
		const theirs = f.change('also', 'experiment');
		f.git('checkout', '-q', 'main');
		const ours = f.change('more', 'live');
		expect(f.git('merge-base', '--all', ours, theirs).split('\n')).toHaveLength(2);
		const merged = await mergeCommits({ root: f.root, ours, theirs });
		expect(merged.problem).toBeNull();
		expect(['deck', 'also', 'more'].map((path) => f.git('show', merged.commit + ':' + path))).toEqual(['experiment', 'experiment', 'live']);
		expect(readdirSync(f.scratch)).toEqual([]);
	});

	it('반대 순서의 병합도 라이브 인덱스와 작업 파일을 읽거나 바꾸지 않는다', async () => {
		const f = setup();
		const theirs = f.change('also', 'live');
		writeFileSync(join(f.root, 'deck'), 'unstaged');
		f.git('add', 'deck');
		writeFileSync(join(f.root, 'deck'), 'edited again');
		const before = f.live();
		vi.stubEnv('GIT_DIR', join(f.scratch, 'no-repo'));
		vi.stubEnv('GIT_INDEX_FILE', join(f.scratch, 'stray-index'));
		vi.stubEnv('GIT_OBJECT_DIRECTORY', join(f.scratch, 'stray-objects'));
		const result = await mergeCommits({ root: f.root, ours: f.source, theirs });
		expect(result.problem).toBeNull();
		if (result.commit === null) throw new Error('병합 커밋 없음');
		expect(f.git('log', '-1', '--format=%P', result.commit)).toBe(f.source + ' ' + theirs);
		expect(f.git('show', result.commit + ':deck')).toBe('experiment');
		expect(f.live()).toEqual(before);
		expect(readdirSync(f.scratch)).toEqual([]);
	});
});

it.each(['거절', '검사 오류', '다른 커밋', '콜백 누락', '캐시 실패'])('%s 때 라이브 변경과 게시가 모두 없다', async issue => {
	const f = fixture();
	f.change('also', 'live');
	const before = f.live();
	f.ports.withCandidate = async (commit, use) => {
		if (issue === '검사 오류') throw new Error('build failed');
		if (issue === '거절') return false;
		if (issue !== '콜백 누락') await use({ commit: issue === '다른 커밋' ? f.base : commit, generation: 'new' });
		return true;
	};
	if (issue === '캐시 실패') f.ports.publish = async () => { throw new Error('copy failed'); };
	expect((await landBranch({ root: f.root, branch }, f.ports)).problem).toBe(issue === '캐시 실패' ? 'prepare' : 'validation');
	expect(f.live()).toEqual(before);
	expect(readdirSync(f.scratch)).toEqual([]);
});

it('검사 도중 다른 저장이 먼저 반영되면 그 파일을 보존하며 후보를 게시하지 않는다', async () => {
	const f = fixture();
	let latest = '';
	f.ports.withCandidate = async (commit, use) => {
		latest = f.change('deck', 'concurrent');
		await use({ commit, generation: 'stale' });
		return true;
	};
	const result = await landBranch({ root: f.root, branch }, f.ports);
	expect(result).toMatchObject({ expected: f.base, head: latest, problem: 'conflict' });
	expect(f.git('status', '--porcelain')).toBe('');
	expect(readFileSync(join(f.root, 'deck'), 'utf8')).toBe('concurrent');
	expect(f.published).toEqual(['old']);
});

it('경합 응답과 함께 제삼의 HEAD에 쓰기 기록이 남으면 이전 세대만 유지하고 읽기를 재개하지 않는다', async () => {
	const f = fixture();
	const other = f.git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'other writer');
	const decisions: Decision[] = [];
	f.ports.tx.apply = async () => {
		f.git('update-ref', 'refs/heads/main', other, f.base);
		return { head: other, problem: 'conflict', paths: [] };
	};
	f.ports.tx.inspect = async () => ({ head: other, problem: 'journal', paths: [] });
	f.ports.publish = async (_, apply) => {
		decisions.push(await apply());
		return false;
	};
	const result = await landBranch({ root: f.root, branch }, f.ports);
	expect(result).toMatchObject({ problem: 'recovery', head: other, commit: f.source });
	expect(decisions).toEqual(['interrupted']);
	expect(f.published).toEqual(['old']);
});

it('적용 직전 거절과 HEAD 이동 전 실패는 검사 거절과 구분하고 감시를 재개한다', async () => {
	const f = fixture();
	const before = f.live();
	const decisions: Decision[] = [];
	f.ports.publish = async (_, apply) => {
		decisions.push(await apply());
		return false;
	};
	f.ports.tx.apply = async () => ({ head: f.base, problem: 'external', paths: ['deck'] });
	expect(await landBranch({ root: f.root, branch }, f.ports)).toMatchObject({ problem: 'external', paths: ['deck'] });
	f.ports.tx.apply = async () => { throw new Error('before update'); };
	expect(await landBranch({ root: f.root, branch }, f.ports)).toMatchObject({ problem: 'apply' });
	expect(decisions).toEqual([false, false]);
	expect(f.live()).toEqual(before);
});

it('HEAD 이동 뒤 응답 분실은 같은 게시 콜백 안에서 작업 트리를 복구한 경우에만 한 번 게시한다', async () => {
	const f = fixture();
	f.ports.tx.apply = async ({ commit, expected }) => {
		f.git('update-ref', 'refs/heads/main', commit, expected);
		throw new Error('lost response');
	};
	f.ports.tx.recover = async () => {
		f.git('read-tree', '--reset', '-u', 'HEAD');
		return f.ports.tx.inspect();
	};
	const result = await landBranch({ root: f.root, branch }, f.ports);
	expect(result).toMatchObject({ problem: null, head: f.source });
	expect(f.git('status', '--porcelain')).toBe('');
	expect(f.published).toEqual(['old', f.git('rev-parse', 'HEAD^{tree}')]);
});

it.each(['기록', '예외'])('파일 복구가 막히면(%s) 읽기를 막고 다음 호출에서 같은 후보로만 복구한다', async issue => {
	const f = fixture();
	const decisions: Decision[] = [];
	f.ports.publish = async (candidate, apply) => {
		const decision = await apply();
		decisions.push(decision);
		if (decision === true) f.published.push(candidate.generation);
		return decision === true;
	};
	f.ports.tx.apply = async ({ commit, expected }) => {
		f.git('update-ref', 'refs/heads/main', commit, expected);
		throw new Error('index locked');
	};
	f.ports.tx.recover = async () => {
		const current = await f.ports.tx.inspect();
		if (current.head === f.source && issue === '예외') throw new Error('index still locked');
		if (current.head === f.source) return { ...current, paths: ['deck'], problem: 'journal' };
		return current;
	};
	const pending = await landBranch({ root: f.root, branch }, f.ports);
	expect(pending).toMatchObject({ problem: 'recovery', head: f.source, commit: f.source, paths: issue === '예외' ? [] : ['deck'] });
	expect(decisions).toEqual(['interrupted']);
	expect(f.published).toEqual(['old']);
	expect(readFileSync(join(f.root, 'deck'), 'utf8')).toBe('base');
	f.git('branch', '-f', branch, f.base);
	f.ports.tx.apply = async () => { throw new Error('must never retry'); };
	f.ports.tx.recover = async () => {
		f.git('read-tree', '--reset', '-u', 'HEAD');
		return f.ports.tx.inspect();
	};
	expect(await resumeLand(pending, f.ports)).toMatchObject({ head: f.source, problem: null });
	expect(f.checked).toEqual([f.source, f.source]);
	expect(f.git('status', '--porcelain')).toBe('');
	expect(decisions).toEqual(['interrupted', true]);
	expect(f.published).toEqual(['old', f.git('rev-parse', 'HEAD^{tree}')]);
});

it('적용 후 게시 중단을 검사 실패로 보고하지 않는다', async () => {
	const f = fixture();
	f.ports.publish = async (_, apply) => {
		await apply();
		throw new Error('publishing failed');
	};
	const result = await landBranch({ root: f.root, branch }, f.ports);
	expect(result).toMatchObject({ problem: 'recovery', head: f.source, commit: f.source });
	expect(f.git('rev-parse', 'HEAD')).toBe(f.source);
	expect(f.published).toEqual(['old']);
});

it('검사나 캐시 준비가 끝난 뒤 꺼낸 콜백으로 라이브를 뒤늦게 바꿀 수 없다', async () => {
	const f = fixture();
	const before = f.live();
	const input = { root: f.root, branch };
	const valid = f.ports.withCandidate;
	const deferred: (() => Promise<unknown>)[] = [];
	f.ports.withCandidate = async (commit, use) => {
		deferred.push(() => use({ commit, generation: 'late' }));
		return false;
	};
	expect((await landBranch(input, f.ports)).problem).toBe('validation');
	for (const call of deferred.splice(0)) await call();
	expect(f.live()).toEqual(before);
	f.ports.withCandidate = valid;
	f.ports.publish = async (_, apply) => {
		deferred.push(apply);
		return false;
	};
	expect((await landBranch(input, f.ports)).problem).toBe('prepare');
	for (const call of deferred) await call();
	expect(f.live()).toEqual(before);
});

it('검사 후 세대 준비 중에 후보 커밋이 달라지면 그 세대를 반영하지 않는다', async () => {
	const f = fixture();
	const before = f.live();
	const publish = f.ports.publish;
	f.ports.publish = (candidate, apply) => {
		candidate.commit = f.base;
		return publish(candidate, apply);
	};
	expect((await landBranch({ root: f.root, branch }, f.ports)).problem).toBe('prepare');
	expect(f.live()).toEqual(before);
});

it('중단 뒤 읽을 수 없거나 알 수 없는 HEAD는 차단을 유지하고 원래 HEAD가 확인되면 재적용 없이 복구한다', async () => {
	const f = fixture();
	const inspect = f.ports.tx.inspect;
	f.ports.tx.apply = async () => { throw new Error('stopped'); };
	f.ports.tx.inspect = async () => { throw new Error('unavailable'); };
	const pending = await landBranch({ root: f.root, branch }, f.ports);
	expect(pending.problem).toBe('recovery');
	expect(await resumeLand(pending, f.ports)).toEqual(pending);
	const other = f.git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'another commit');
	f.ports.tx.inspect = async () => ({ head: other, problem: 'journal', paths: [] });
	expect((await resumeLand(pending, f.ports)).problem).toBe('recovery');
	f.ports.tx.inspect = inspect;
	const resumed = await resumeLand(pending, f.ports);
	expect(resumed).toMatchObject({ head: f.base, problem: 'apply' });
	expect(f.published).toEqual(['old', f.git('rev-parse', f.base + '^{tree}')]);
	expect(f.git('rev-parse', 'HEAD')).toBe(f.base);
});

it('지원한다고 확인한 merge-tree 명령의 장애는 호환 병합으로 우회하지 않고 임시 저장소를 치운다', async () => {
	const f = fixture();
	f.change('also', 'live');
	const before = f.live();
	f.shim(`case " $* " in
  *" merge-tree -h "*) echo "usage: git merge-tree --write-tree" >&2; exit 129 ;;
  *" merge-tree --write-tree "*) echo "write-tree unavailable" >&2; exit 128 ;;
esac`);
	await expect(landBranch({ root: f.root, branch }, f.ports)).rejects.toThrow('write-tree unavailable');
	expect(f.live()).toEqual(before);
	expect(readdirSync(f.scratch)).toEqual([]);
});

it('임의 길이와 위치에 넣은 Git 예약 문자는 브랜치로 해석되지 않는다', async () => {
	const f = fixture();
	const before = f.live();
	const seed = 20261222;
	let state = seed;
	/** 같은 시드로 다시 만들 수 있게 삽입 위치를 정한다. */
	const index = (size: number) => {
		state = (Math.imul(1664525, state) + 1013904223) >>> 0;
		return state % size;
	};
	const reserved = ['..', '@{', ':', '^', '~', '*', '?', '\\', '\t', '\n', '\0', '[', ' ', '\u007f'];
	for (let i = 0; i < 32; i++) {
		const name = 'study/' + 'x'.repeat(index(64));
		const cut = index(name.length + 1);
		const invalid = name.slice(0, cut) + reserved[index(reserved.length)] + name.slice(cut);
		const result = await landBranch({ root: f.root, branch: invalid }, f.ports);
		expect(result.problem, 'seed ' + seed + ', case ' + i).toBe('branch');
	}
	expect(f.live()).toEqual(before);
	expect(f.checked).toEqual([]);
});

it('트랜잭션이 미이동 기록을 회수한 뒤 외부 변경이 확인되면 그 경로를 보고한다', async () => {
	const f = fixture();
	f.ports.tx.apply = async () => ({ head: f.base, problem: 'conflict', paths: [] });
	f.ports.tx.inspect = async () => ({ head: f.base, problem: 'external', paths: ['deck'] });
	expect(await landBranch({ root: f.root, branch }, f.ports)).toMatchObject({
		head: f.base, problem: 'external', paths: ['deck']
	});
	expect(f.published).toEqual(['old']);
});

it.each(['external', 'journal'] as const)('복구 전후의 HEAD가 다르거나 이동 후 %s가 남으면 계속 차단한다', async (problem) => {
	const f = fixture();
	const interrupted = {
		expected: f.base, source: f.source, head: f.source, commit: f.source, paths: [], problem: 'recovery' as const
	};
	const decisions: Decision[] = [];
	f.ports.publish = async (_, apply) => {
		decisions.push(await apply());
		return false;
	};
	f.ports.tx.inspect = async () => ({ head: f.source, problem, paths: [] });
	f.ports.tx.recover = async () => ({ head: f.base, problem, paths: ['deck'] });
	expect(await resumeLand(interrupted, f.ports)).toMatchObject({ head: f.base, problem: 'recovery' });
	f.ports.tx.recover = f.ports.tx.inspect;
	expect(await resumeLand(interrupted, f.ports)).toMatchObject({ head: f.source, problem: 'recovery' });
	expect(decisions).toEqual(['interrupted', 'interrupted']);
});

it('실험의 거절에는 검사의 줄을 스무 줄까지 싣고, 라이브러리의 줄은 파일과 칸까지만 한 번 싣는다. 동기화에는 라이브러리의 줄만 싣는다', async () => {
	const f = fixture();
	f.ports.withCandidate = async (_, _use, reportLibrary, report) => {
		reportLibrary('[library-field] library/items/a.json#/title');
		report?.('[library-field] library/items/a.json#/title 원문이 든 글');
		for (let n = 1; n <= 25; n += 1) report?.(`덱 talk · ${n}번 구간 · 까닭`);
		return false;
	};
	const { issues = [], problem } = await landBranch({ root: f.root, branch }, f.ports);
	expect(problem).toBe('validation');
	expect(issues).toHaveLength(21);
	expect(issues.slice(0, 2)).toEqual(['[library-field] library/items/a.json#/title', '덱 talk · 1번 구간 · 까닭']);
	expect(issues.at(-1)).toBe('외 6줄이 더 있습니다. 실험에서 hub check로 보세요.');
	expect((await landCommit({ root: f.root, source: f.source }, f.ports)).issues).toEqual(['[library-field] library/items/a.json#/title']);
});

it('실험의 검사가 중단되면 앞 모습을 바꾸거나 적용하지 않고 중단 이유를 보존한다', async () => {
	const f = fixture();
	const before = f.live();
	const interruption = '검사가 제한 시간을 넘겼습니다.';
	f.ports.withCandidate = async (_, _use, _library, _report, _remote, interrupt) => {
		interrupt?.(interruption);
		return false;
	};
	expect(await landBranch({ root: f.root, branch }, f.ports)).toMatchObject({ problem: 'prepare', interruption });
	expect(f.live()).toEqual(before);
	expect(f.published).toEqual(['old']);
});
