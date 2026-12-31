/** 동기화 서비스를 실제 Git·폴더·쓰기 큐로 띄우는 준비물이다. 검사와 게시만 시험이 정한다. */
import { mkdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { onTestFinished, vi } from 'vitest';
import { syncPorts } from '../../src/apps/hub-server/sync-media.server.ts';
import {
	createWriteService, readTransferCommandResponse, type SyncOptions, HUB_COMMAND_VERSION
} from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from './build.ts';
import { gitIn } from './content-repo.ts';
import { syncRepos } from './sync-repos.ts';

export const origin = 'http://127.0.0.1:3075';
export const headers = { origin, 'content-type': 'application/json', 'x-hub-command-version': HUB_COMMAND_VERSION };
export const syncUrl = origin + '/api/hub/sync';

/** 요청에 폴더를 넣을 수 없다. 브랜치와 체크아웃 식별자만 전달한다. */
export const post = (input: object | string, extra: Record<string, string> = {}) => new Request(origin + '/api/hub/transfer', {
	method: 'POST', headers: { ...headers, ...extra }, body: typeof input === 'string' ? input : JSON.stringify(input)
});

/**
 * 관리 기록과 편집 링크를 실제로 준비한다. 장면의 유효성 판정과 게시 시점을 시험이 선택한다. 매체는 함께 쓰는 폴더나 커밋의 Git 원격으로
 * 주고받는다.
 */
export async function syncService(place: 'folder' | 'git' = 'folder') {
	const repos = await syncRepos();
	const { dir, first, second, a, b, store, close } = repos;
	const hubRoot = join(dir, 'hub');
	await mkdir(hubRoot);
	await gitIn(hubRoot)('init', '-b', 'main');
	for (const file of ['node_modules', 'skills']) await symlink(join(HUB, file), join(hubRoot, file));
	/** 서버마다 새로 만든다. 끈 서버의 전송 통로는 다시 쓸 수 없다. */
	const ports = (contentRoot = first) => syncPorts(
		{ HUB_SYNC_REMOTE: 'origin', ...(place === 'folder' && { HUB_MEDIA_STORE: store }) }, { hubRoot, contentRoot }
	);
	const config = ports();
	const policy = { check: false, valid: true, prepared: true, interrupt: false, publishing: true };
	const published: string[] = [];

	/** 원격에만 커밋을 만들고 두 번째 기기에서 보낸다. */
	async function advance(text: string, name = 'main') {
		await writeFile(join(second, 'article.txt'), text);
		await b('commit', '-qam', '다른 기기 변경');
		await b('push', '-q', 'origin', 'HEAD:refs/heads/' + name);
		return (await b('rev-parse', 'HEAD')).trim();
	}

	/** 같은 서버에서 CLI와 브라우저 상태가 한 회차를 함께 본다. contentRoot를 주면 다른 기기의 허브다. */
	function open(overrides: Partial<SyncOptions> = {}, firstBuild?: () => Promise<void>, contentRoot = first, finalsChanged?: () => void) {
		const writes = createWriteService({ hubRoot, contentRoot }, {
			readCheckout, firstBuild, validate: async () => true, sync: { ...ports(contentRoot), ...overrides },
			finals: finalsChanged && {
				baked: async () => ({ state: 'checking' }), cover: async () => null,
				pin: async () => ({ ok: false, message: '' }), reopen: async () => ({ ok: false, issues: [], message: '' }), blocked: async () => null,
				withoutNotes: async () => null, eventRevision: () => '', changed: finalsChanged
			},
			experiments: {
				delayMs: 120000,
				prepare: async () => {
					if (!policy.prepared) throw new Error('설치 중단');
					return true;
				},
				authoring: async (commit) => ({ state: 'checked', commit, errors: [] }),
				builds: { pause: async () => {}, resume: async () => {}, errors: async () => [] }
			},
			landing: {
				withCandidate: async (commit, use, _library, _tell, _remote, interrupted) => {
					if (policy.check) {
						const { withValidatedWriteCandidate } = await import('../../src/apps/hub-server/validate-write.server.ts');
						return withValidatedWriteCandidate({ hubRoot, contentRoot, commit, testResources: true, interrupted }, use);
					}
					if (!policy.valid) return false;
					await use({ commit });
					return true;
				},
				publish: async (candidate, apply) => {
					if (!policy.publishing) throw new Error('게시 종료');
					if (policy.interrupt) {
						policy.interrupt = false;
						await writeFile(join(first, '.git/index.lock'), '');
					}
					if (await apply() !== true) return false;
					published.push(candidate.commit);
					return true;
				}
			}
		}, { testResources: true, localOrigin: origin });
		close.push(writes.close);
		const run = async () => {
			const response = await writes.transfer(post({ action: 'sync' }));
			const result = readTransferCommandResponse(await response.json());
			if (result?.state !== 'sync') throw new Error('동기화 응답 오류 ' + JSON.stringify(result));
			return result.report;
		};
		const status = async () => (await writes.sync(new Request(syncUrl))).json();
		return { ...writes, run, status };
	}
	const head = async () => (await a('rev-parse', 'HEAD')).trim();
	return { ...repos, hubRoot, open, advance, head, policy, published, config, ports };
}

/** 예약한 시간과 신호를 붙잡아 두고, 시험이 정한 때에만 만료시킨다. */
export function manualClock() {
	const ticks = new Map<() => void, number>();
	return {
		ticks,
		clock: (ms: number, tick: () => void) => {
			ticks.set(tick, ms);
			return () => { ticks.delete(tick); };
		},
		/** ms를 주면 그만큼 기다리기로 한 것만 만료시킨다. */
		expire: (only?: number) => {
			for (const [tick, ms] of [...ticks]) {
				if (only !== undefined && ms !== only) continue;
				ticks.delete(tick);
				tick();
			}
		}
	};
}

/**
 * 원격을 ssh로 바꾸고 그 ssh를 시험이 맡는다. 연결은 받되 문을 열기 전에는 답하지 않는다. answer로 열면 이 시험의 원격 저장소로 이어 주고,
 * cut으로 열면 끊는다.
 */
export async function silentRemote({ dir, a, remote }: Pick<Awaited<ReturnType<typeof syncRepos>>, 'dir' | 'a' | 'remote'>) {
	const at = (name: string) => join(dir, 'ssh', name);
	await mkdir(at('bin'), { recursive: true });
	await writeFile(at('asked'), '');
	await writeFile(at('pids'), '');
	// git은 원격에서 실행할 명령을 ssh의 마지막 인자로 준다
	await writeFile(at('bin/ssh'), `#!/bin/sh
for last; do :; done
service=\${last%% *}
echo $$ >> '${at('pids')}'
echo "$service" >> '${at('asked')}'
while [ -d '${at('')}' ] && [ ! -e '${at('answer')}' ] && [ ! -e '${at('cut')}' ]; do sleep 0.02; done
[ -e '${at('answer')}' ] || exit 255
exec git "\${service#git-}" '${remote}'
`, { mode: 0o755 });
	vi.stubEnv('PATH', at('bin') + delimiter + process.env.PATH);
	// 시험이 중간에 실패해도 기다리던 회차가 바로 끝난다. 그사이 폴더가 지워지면 ssh 도 스스로 끝난다
	onTestFinished(() => writeFile(at('cut'), ''));
	await a('remote', 'set-url', 'origin', 'ssh://hub.invalid/local.git');
	return {
		/** 원격에 물은 명령을 물은 차례대로 */
		asked: async () => (await readFile(at('asked'), 'utf8')).split('\n').filter(Boolean),
		/** 아직 답을 기다리는 ssh의 수 */
		held: async () => (await readFile(at('pids'), 'utf8')).split('\n').filter(Boolean).filter((pid) => {
			try {
				return process.kill(Number(pid), 0);
			} catch {
				return false;
			}
		}).length,
		open: (how: 'answer' | 'cut') => writeFile(at(how), ''),
		shut: (how: 'answer' | 'cut') => unlink(at(how))
	};
}
