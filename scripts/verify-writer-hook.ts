/**
 * 기기 관리자가 전역 pre-commit과 모든 전달 의존 파일을 검토한 뒤 직접 실행한다.
 * node scripts/verify-writer-hook.ts --trust <실행 파일의 실제 절대 경로> [의존 파일의 실제 절대 경로 ...]
 * 저장소별 우회나 조건부 전달이 있는 훅은 지원하지 않는다. 서버에서 자동 실행하지 않는다.
 */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hookProof, hookRoute, writerEnvironment, writerGit } from '../src/slices/content-landing/writer-route.server.ts';

/** 별도 템플릿이나 checkout·ref 변경 훅을 실행하지 않고 빈 트리의 두 워크트리를 등록한다. */
async function fixture(dir: string) {
	const main = join(dir, 'main');
	const trial = join(dir, 'trial');
	const common = join(main, '.git');
	const linked = join(common, 'worktrees/trial');
	for (const path of [trial, linked, join(common, 'objects'), join(common, 'refs/heads'), join(common, 'hooks')]) {
		await mkdir(path, { recursive: true });
	}
	await writeFile(join(common, 'HEAD'), 'ref: refs/heads/main\n');
	await writeFile(join(trial, '.git'), 'gitdir: ' + linked + '\n');
	await writeFile(join(linked, 'HEAD'), 'ref: refs/heads/trial\n');
	await writeFile(join(linked, 'commondir'), '../..\n');
	await writeFile(join(linked, 'gitdir'), join(trial, '.git') + '\n');
	const object = (type: string, input: string) => {
		const result = spawnSync('git', ['hash-object', '-w', '-t', type, '--stdin'], {
			cwd: main, env: writerEnvironment(), input, encoding: 'utf8', timeout: 10_000
		});
		if (result.status !== 0 || !/^[a-f0-9]{40}\n$/.test(result.stdout)) throw new Error();
		return result.stdout;
	};
	const person = 'Hub <hub@example.invalid> 1000000000 +0000\n';
	const head = object('commit', 'tree ' + object('tree', '') + 'author ' + person + 'committer ' + person + '\nprobe\n');
	for (const name of ['main', 'trial']) await writeFile(join(common, 'refs/heads', name), head);
	return { main, trial, common, linked };
}

async function diagnose(files: string[]) {
	const dir = await mkdtemp(join(await realpath(tmpdir()), 'hub-writer-'));
	try {
		const { main, trial, common, linked } = await fixture(dir);
		const verify = async (root: string) => {
			const route = await hookRoute(root);
			if (!route || 'message' in route) throw new Error();
			const paths = await writerGit(root, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir',
				'--absolute-git-dir', '--git-path', 'hooks/pre-commit', '--symbolic-full-name', 'HEAD');
			const primary = root === main;
			if (paths !== [root, common, primary ? common : linked, files[0], primary ? 'refs/heads/main' : 'refs/heads/trial', ''].join('\n')) {
				throw new Error();
			}
			return hookProof(route, files);
		};
		const proof = await verify(main);
		if (await verify(trial) !== proof) throw new Error();
		// 같은 훅을 한 번만 놓는다. 종료 값뿐 아니라 Git이 받은 고유 응답도 확인한다.
		const nonce = randomUUID();
		const script = '#!/bin/sh\necho ' + nonce + ' >&2\n[ ! -f .reject ]\n';
		await writeFile(join(common, 'hooks/pre-commit'), script, { mode: 0o700, flag: 'wx' });
		for (const root of [main, trial]) {
			for (const expected of [0, 1]) {
				if (expected) await writeFile(join(root, '.reject'), '', { flag: 'wx' });
				if (await verify(root) !== proof) throw new Error();
				const result = spawnSync('git', ['hook', 'run', 'pre-commit'], {
					cwd: root, env: writerEnvironment(), encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'], timeout: 10_000
				});
				if (result.error || result.status !== expected || result.stderr.split('\n').filter((line) => line === nonce).length !== 1) {
					throw new Error();
				}
				if (await verify(root) !== proof) throw new Error();
			}
		}
		return proof;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

const [flag, ...files] = process.argv.slice(2);
if (flag !== '--trust' || !files.length) {
	console.error('신뢰한 전역 pre-commit과 전달 의존 파일을 검토한 뒤 --trust 뒤에 실제 절대 경로를 모두 지정해 주세요.');
	process.exitCode = 2;
} else {
	try {
		console.log(await diagnose(files));
	} catch {
		console.error('전역 pre-commit 전달을 입증하지 못했습니다. Git 훅 경로·권한과 두 워크트리의 공용 훅 호출 및 거부 전파를 확인해 주세요.');
		process.exitCode = 1;
	}
}
