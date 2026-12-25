/**
 * 작업 사본의 장면 코드를 커밋과 견준다. 세대를 짓지 않고 파일만 보므로, 덱을 고치는 명령이 허브의 답을 기다리지 않고 쓴다. 장면이 닿을 수
 * 있는 폴더를 넉넉히 잡으므로 같은 코드를 다르다고 할 수는 있어도 다른 코드를 같다고 하지는 않는다.
 */
import { gitText } from '../../platform/git.server.ts';
import { pinOf } from './pinned-scene.values.ts';
import { committedFiles, folderFiles, inHubScenes, lastSceneCommit, neededPins } from './pinned-scenes.server.ts';

/** 묶인 이름(`<장면>@<커밋>`)이면 at 이 없고, 묶이지 않은 이름에 at 이 없으면 작업 폴더의 지금 코드다 */
type Drawn = { scene: string; at?: string };

/** 구간을 여럿 다루는 명령이 같은 폴더와 이력을 거듭 읽지 않게, 한 번 만든 동안은 처음 읽은 것을 쓴다 */
function once<T>(read: (key: string) => Promise<T>): (key: string) => Promise<T> {
	const known = new Map<string, Promise<T>>();
	return (key) => {
		const found = known.get(key) ?? read(key);
		known.set(key, found);
		return found;
	};
}

export function sceneCode(contentRoot: string, hubRoot: string) {
	const folder = once(folderFiles(contentRoot));
	const lastCommit = once((from) => lastSceneCommit(contentRoot, from));
	const inHub = inHubScenes(hubRoot);
	const judge = (name: string, written: boolean, current = folder) => neededPins(
		{ repository: contentRoot, written: written ? [name] : [], kept: written ? [] : [name] }, current, inHub
	);
	const placeOf = ({ scene, at }: Drawn) => pinOf(scene) ?? { scene, commit: at ?? null };

	return {
		/** 장면의 지금 코드가 그대로 담긴 커밋. 덱만 저장하는 동안 이름이 그대로다 */
		async keptAt(scene: string): Promise<{ commit: string } | { problem: string }> {
			const commit = await lastCommit('HEAD');
			if (commit === null) return { problem: '작업 사본의 커밋 이름이 40자가 아니라 버전에 적을 수 없습니다.' };
			if (!(await judge(`${scene}@${commit}`, false)).length) return { commit };
			const unsaved = await gitText(contentRoot, ['status', '--porcelain', '--untracked-files=all', '--', 'scenes']);
			return { problem: unsaved ?
				`${scene} 장면이 쓰는 코드에 저장하지 않은 변경이 있어, 지금 모습을 어느 커밋의 코드로 그리는지 적을 수 없습니다. hub save를 먼저 실행하세요.` :
				`${scene} 장면의 코드를 커밋 ${commit.slice(0, 12)}에서 확인할 수 없습니다. 장면이 없거나 링크를 거쳐 쓰는 파일이 있습니다.` };
		},
		/** 그 모습을 그릴 장면 이름. 그때와 지금의 코드가 같으면 지금 장면이다 */
		async drawn(look: Drawn): Promise<{ scene: string } | { problem: string }> {
			const { scene, commit } = placeOf(look);
			if (commit === null) return { scene };
			const name = `${scene}@${commit}`;
			const written = look.scene === name;
			const [pin] = await judge(name, written);
			if (!pin) return { scene };
			return pin.problem === null ? { scene: name } : { problem: pin.problem };
		},
		/** 두 모습이 같은 장면을 같은 코드로 그리는가 */
		async same(a: Drawn, b: Drawn): Promise<boolean> {
			const [left, right] = [placeOf(a), placeOf(b)];
			const [one, other] = left.commit === null ? [right, left] : [left, right];
			if (one.scene !== other.scene) return false;
			if (one.commit === other.commit) return true;
			return !(await judge(`${one.scene}@${one.commit}`, false, other.commit === null ? folder : committedFiles(contentRoot, other.commit))).length;
		},
		lastSceneCommit: lastCommit
	};
}
