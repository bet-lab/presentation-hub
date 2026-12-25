/** 요청이 속한 작업 공간에 덱과 요청 id만 알린다. 라이브의 최종본이 바뀌면 무엇이 바뀌었는지는 싣지 않고 목록을 다시 읽게 한다. */
import { gitText } from '../../platform/git.server.ts';
import type { LandingPorts } from './land-service.server.ts';
import type { FinalPorts, RequestPorts } from './ports.ts';

type LivePorts = { requests?: RequestPorts; finals?: Pick<FinalPorts, 'changed'> };
const ofFinal = (path: string) => path.startsWith('finals/');

export function notifyRequests(ports: RequestPorts | undefined, paths: readonly string[], name?: string) {
	if (!ports) return;
	for (const path of paths) {
		const location = ports.location(path);
		if (!location) continue;
		if (name === undefined) ports.changed(location);
		else ports.workspaceChanged(name, location);
	}
}

/** 허브의 저장이 아닌 길(실험, 동기화, 받아들인 외부 변경)로 라이브가 바뀐 뒤에 부른다. */
export function notifyLive({ requests, finals }: LivePorts, paths: readonly string[]) {
	notifyRequests(requests, paths);
	if (paths.some(ofFinal)) finals?.changed();
}

/** 검사한 커밋과 원래 라이브의 차이만 본다. 요청과 최종본만 바뀌면 발표 입력·세대·자동 굽기에 손대지 않는다. */
export function requestPublication<C extends { commit: string }>(
	root: string, landing: LandingPorts<C> | undefined, ports: LivePorts
): LandingPorts<C> | undefined {
	const { requests, finals } = ports;
	if (!landing || (!requests && !finals)) return landing;
	return {
		...landing,
		publish: async (candidate, apply, expected) => {
			if (!expected || expected === candidate.commit) return landing.publish(candidate, apply);
			const diff = await gitText(root, ['diff-tree', '-r', '--no-renames', '--name-only', '-z', expected, candidate.commit, '--']);
			const paths = diff.split('\0');
			if (paths.pop() !== '') throw new Error('반영할 경로를 확인할 수 없습니다.');
			const apart = paths.length > 0 && paths.every((path) => ofFinal(path) || requests?.location(path));
			// 게시를 새 빌드에 넘긴 external도 커밋과 파일은 이미 옮겼으므로 요청과 최종본의 목록은 다시 읽게 한다.
			const published = apart ? await apply() === true : await landing.publish(candidate, apply);
			if (published) notifyLive(ports, paths);
			return published;
		}
	};
}
