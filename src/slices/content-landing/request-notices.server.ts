/** 요청이 속한 작업 공간에 덱과 요청 id만 알린다. */
import { gitText } from '../../platform/git.server.ts';
import type { LandingPorts } from './land-service.server.ts';
import type { RequestPorts } from './ports.ts';

export function notifyRequests(ports: RequestPorts | undefined, paths: readonly string[], name?: string) {
	if (!ports) return;
	for (const path of paths) {
		const location = ports.location(path);
		if (!location) continue;
		if (name === undefined) ports.changed(location);
		else ports.workspaceChanged(name, location);
	}
}

/** 검사한 커밋과 원래 라이브의 차이만 본다. 요청만 바뀌면 발표 입력·세대·자동 굽기에 손대지 않는다. */
export function requestPublication<C extends { commit: string }>(
	root: string, landing?: LandingPorts<C>, requests?: RequestPorts
): LandingPorts<C> | undefined {
	if (!landing || !requests) return landing;
	return {
		...landing,
		publish: async (candidate, apply, expected) => {
			if (!expected || expected === candidate.commit) return landing.publish(candidate, apply);
			const diff = await gitText(root, ['diff-tree', '-r', '--no-renames', '--name-only', '-z', expected, candidate.commit, '--']);
			const paths = diff.split('\0');
			if (paths.pop() !== '') throw new Error('반영할 경로를 확인할 수 없습니다.');
			const onlyRequests = paths.length > 0 && paths.every((path) => requests.location(path));
			// 게시를 새 빌드에 넘긴 external도 커밋과 파일은 이미 옮겼으므로 요청 목록은 다시 읽게 한다.
			const published = onlyRequests ? await apply() === true : await landing.publish(candidate, apply);
			if (published) notifyRequests(requests, paths);
			return published;
		}
	};
}
