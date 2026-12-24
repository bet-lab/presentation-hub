/** 저장한 커밋의 검사·촬영·목록. 내용을 쓰지 않고 몇 분이 걸릴 수 있어, 쓰기 차례에서는 할 일만 정하고 차례를 내준 뒤에 한다. */
import { bindCheckout, type WriteTarget } from './checkout.server.ts';
import type { ExperimentCommandJson, ExperimentCommandResponseJson } from './command-experiment.wire.ts';
import { readCatalogFiles } from './committed-files.server.ts';
import { experimentUnknown, reply } from './experiment-request.server.ts';
import type { ThemePorts } from './ports.ts';

export type AuthoringCommand = { action: 'check' | 'scenes' | 'themes' } | { action: 'shot'; deck: string; stop: number };
export type AuthoringResult = Exclude<ExperimentCommandResponseJson, { state: 'ready' | 'updated' }>;
/** base는 저장한 때의 라이브 커밋이다. 도는 사이에 라이브가 움직여도 견줄 판은 그대로다. */
export type Author = (commit: string, command: AuthoringCommand, base: string) => Promise<AuthoringResult>;
export type AuthoringJob = () => Promise<Response>;

/** 도는 사이에 실험을 버리거나 브랜치를 바꿀 수 있어, 커밋은 작업 사본이 아니라 라이브에서 읽는다. */
type Target = { live: WriteTarget; commit: string; base: string };

export function authoringJob(
	author: Author, command: Extract<ExperimentCommandJson, { action: AuthoringCommand['action'] }>,
	{ live, commit, base }: Target, themes?: ThemePorts
): AuthoringJob {
	const input = command.action === 'shot'
		? { action: command.action, deck: command.deck, stop: command.stop }
		: { action: command.action };
	return async () => {
		try {
			const result = await author(commit, input, base);
			if (themes && command.action === 'themes' && result.state === 'themes' && result.commit === commit) {
				const files = await readCatalogFiles(await bindCheckout(live), commit);
				const catalog = themes.read([...files.library, ...files.themes]);
				return reply({ ...result, catalog: {
					statuses: catalog.themes.map(({ meta }) => ({ id: meta.id, status: meta.status })),
					issues: catalog.issues.map(({ file, path, rule }) => ({ file, path, rule }))
				} });
			}
			return reply(result, result.state === 'rejected' ? 422 : 200);
		} catch {
			return reply({ state: 'rejected', code: 'authoring', commit, message: '저장한 커밋을 열지 못했습니다.' }, 422);
		}
	};
}

/** 빌더와 브라우저가 한꺼번에 여러 벌 뜨지 않게 온 순서로 하나씩 한다. */
export function createAuthoringTurns() {
	let tail: Promise<unknown> = Promise.resolve();
	let closed = false;
	return {
		/** 기다리는 사이에 요청이 끊겼거나 서버가 닫혔으면 시작하지 않는다. 신호만 붙들면 Request가 회수된 뒤의 끊김은 전달되지 않는다. */
		run(job: AuthoringJob, request: Request): Promise<Response> {
			const turn = tail.then(() => closed || request.signal.aborted ? experimentUnknown() : job());
			tail = turn.catch(() => undefined);
			return turn;
		},
		/** 도는 일은 기다리지 않는다. 저장은 이미 끝나 있어 끊겨도 잃을 것이 없다. */
		close() { closed = true; }
	};
}
