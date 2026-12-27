import type { WorkspaceGate } from './gate.server.ts';
import { recentWorkspaces } from './worktrees.server.ts';

/**
 * 실험을 처음 열면 첫 빌드가 끝나기까지 10초쯤 걸리고 그동안 앞 화면이 남는다. 허브가 켜진 뒤 최근에 쓴 실험부터 감시 한도까지
 * 두 개씩 미리 연다. 기다리는 사람이 없는 일이라 실패는 그 실험을 열 때 알린다. 자리가 차거나 문이 닫히면 그만둔다.
 */
export async function warmRecent(
	o: { on: boolean; contentRoot: string; limit: number; after: () => Promise<unknown> },
	gate: Pick<WorkspaceGate, 'warm'>, build: (opened: { name: string }) => Promise<unknown>
): Promise<void> {
	if (!o.on) return;
	await o.after().catch(() => undefined);
	const names = (await recentWorkspaces(o.contentRoot)).slice(0, o.limit);
	// 문은 순서대로 열되 첫 빌드를 기다리는 동안 다음 실험도 준비한다.
	for (let i = 0; i < names.length; i += 2) {
		await Promise.all(names.slice(i, i + 2).map(async (name) => {
			const opened = await gate.warm(name);
			if (opened) await build(opened).catch(() => undefined);
		}));
	}
}
