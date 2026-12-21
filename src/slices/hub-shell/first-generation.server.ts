/** 참고 목록은 장면 빌드가 없어도 읽는다. 테마와 장면은 같은 세대의 요약으로 나중에 보낸다. */
import { LIBRARY } from './pages.values.ts';
import type { GenerationSummary, LayoutGeneration } from './shell-generation.wire.ts';
import type { ShellWorkspaceJson } from './shell-workspace.wire.ts';

/** 첫 응답 뒤의 실패는 서버의 경로나 예외를 싣지 않고 화면에서 다시 읽게 한다. */
function pending(summary: Promise<GenerationSummary>): LayoutGeneration {
	return { id: null, pending: summary.catch(() => null) };
}

/** 덱과 장면은 종전과 같이 서버에서 세대를 확정한다. */
export async function liveLayout(route: string, read: () => Promise<GenerationSummary>) {
	return { generation: LIBRARY.route.holds(route) ? pending(read()) : await read() };
}

/** 작업 공간을 열 수 있는지 먼저 확인한다. 이름은 URL에서 그대로 내보내지 않는다. */
export async function workspaceLayout(
	route: string,
	open: () => Promise<ShellWorkspaceJson>,
	read: () => Promise<{ workspace: ShellWorkspaceJson; generation: GenerationSummary }>
) {
	if (!LIBRARY.route.holds(route)) return read();
	const workspace = await open();
	return { workspace, generation: pending(read().then((shell) => shell.generation)) };
}
