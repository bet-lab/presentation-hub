/** 참고와 요청, 슬라이드 목록은 장면 빌드가 없어도 읽는다. 테마와 장면은 같은 세대의 요약으로 나중에 보낸다. */
import { setImmediate as nextTurn } from 'node:timers/promises';
import { DECKS, LIBRARY, REQUESTS, SLIDES } from './pages.values.ts';
import type { GenerationSummary, LayoutGeneration } from './shell-generation.wire.ts';
import type { ShellWorkspaceJson } from './shell-workspace.wire.ts';

/** 화면이 스스로 목록을 받아 빌드를 기다리지 않는 페이지인지 */
const standsAlone = (route: string): boolean => [LIBRARY, REQUESTS, SLIDES].some((page) => page.route.holds(route));

/** 첫 응답 뒤의 실패는 서버의 경로나 예외를 싣지 않고 화면에서 다시 읽게 한다. */
function pending(summary: Promise<GenerationSummary>): LayoutGeneration {
	return { id: null, pending: summary.catch(() => null) };
}

/** 덱의 첫 HTML은 지금 읽을 수 있는 세대만 싣는다. 빌드 중이면 문서를 닫고 브라우저에서 같은 레이아웃을 다시 읽는다. */
export async function liveLayout(route: string, read: () => Promise<GenerationSummary>, isDataRequest: boolean) {
	if (standsAlone(route)) return { generation: pending(read()) };
	if (route !== DECKS.route.live.id || isDataRequest) return { generation: await read() };
	const ready = await Promise.race([read(), nextTurn()]);
	return { generation: ready ?? { id: null, starting: true as const } };
}

/** 작업 공간을 열 수 있는지 먼저 확인한다. 이름은 URL에서 그대로 내보내지 않는다. */
export async function workspaceLayout(
	route: string,
	open: () => Promise<ShellWorkspaceJson>,
	read: () => Promise<{ workspace: ShellWorkspaceJson; generation: GenerationSummary }>
) {
	if (!standsAlone(route)) return read();
	const workspace = await open();
	return { workspace, generation: pending(read().then((shell) => shell.generation)) };
}
