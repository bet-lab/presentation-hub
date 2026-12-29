/**
 * 두 커밋의 장면 코드가 같은 그림을 그리는지 서버가 묻는 자리. 부를 수 있는 파일이 모두 같은 장면은 글과 Git 의 파일 이름만으로
 * 가리고(scene-files.server.ts), 나머지만 따로 띄운 프로세스에서 묶어 견준다(scene-bundle.server.ts). 가리지 못하면 다르다고 답하고
 * 던지지 않는다.
 */
import { runJsonChild } from '../../platform/child-json.server.ts';
import { gitText } from '../../platform/git.server.ts';
import { committedReach, committedScenes, within, type TreeFile } from './pinned-scenes.server.ts';
import { readSceneCodesReply, type SceneCodeAnswerJson, type SceneCodePairJson, type SceneCodesRequestJson } from './scene-codes.wire.ts';
import { committedSceneFiles } from './scene-files.server.ts';

/** 묶어 견주는 프로세스가 답을 낼 기한이다. 넘기면 그때까지 견준 것만 답한다. 프로세스는 그 뒤에도 답이 없을 때만 끝낸다 */
const ANSWER_MS = 30_000;
const TIMEOUT_MS = ANSWER_MS + 15_000;

const listed = (files: readonly TreeFile[]): string => files.map(({ path, oid, link }) => [path, oid, link].join('\0')).sort().join('\n');

/** 파일만으로 가린 답. 묶어 봐야 알면 null 이다 */
async function sameFiles(
	repository: string, { scene, a, b }: SceneCodePairJson, filesOf: (commit: string) => ReturnType<typeof committedSceneFiles>
): Promise<boolean | null> {
	const [first, second] = await Promise.all([committedScenes(repository, a), committedScenes(repository, b)]);
	if (!first || !second) return false;
	const [had, has] = [first, second].map((files) => files.some(({ path }) => path === scene + '/scene.ts'));
	// 내용의 커밋에 없는 장면은 허브의 장면이다. 앞 모습과 새 모습을 같은 허브가 그린다
	if (!had || !has) return had === has;
	const [was, now] = (await Promise.all([filesOf(a), filesOf(b)])).map((called) => called?.(scene) ?? null);
	if (was && now) return listed(was) === listed(now) || null;
	// 무엇을 부르는지 글만으로 알 수 없는 장면은 닿을 수 있는 폴더까지 넓혀 견준다
	const reach = await committedReach(repository, a, scene);
	// 읽지 못한 파일이 있으면 그 파일이 무엇을 부르는지 모른다
	if (!reach?.whole) return false;
	return listed(within(first, reach.prefixes)) === listed(within(second, reach.prefixes)) || null;
}

/** script 는 견주는 프로세스의 파일이다 */
export function createSceneCodes(repository: string, script: string) {
	async function compare(pairs: readonly SceneCodePairJson[]): Promise<SceneCodeAnswerJson[]> {
		const opened = new Map<string, ReturnType<typeof committedSceneFiles>>();
		const filesOf = (commit: string) => {
			const files = opened.get(commit) ?? committedSceneFiles(repository, commit).catch(() => null);
			opened.set(commit, files);
			return files;
		};
		const known = await Promise.all(pairs.map((pair) => sameFiles(repository, pair, filesOf).catch(() => false)));
		const rest = pairs.filter((_, index) => known[index] === null);
		const fromFiles = known.map((answer) => (answer ? 'same' : 'different'));
		if (!rest.length) return fromFiles;
		const input: SceneCodesRequestJson = { repository, pairs: rest, withinMs: ANSWER_MS };
		const result = await runJsonChild({ command: process.execPath, args: [script], input, timeoutMs: TIMEOUT_MS, ownGroup: true });
		const answers = result.ok ? readSceneCodesReply(result.value, rest.length) : null;
		if (!answers) console.error('장면 코드를 견주지 못해 달라진 것으로 봅니다.', result.ok ? '답을 읽을 수 없습니다.' : result.message);
		const late = answers?.filter((answer) => answer === null).length;
		if (late) console.error(`장면 코드 ${late}짝을 시간 안에 견주지 못해 달라진 것으로 봅니다.`);
		const found = new Map(rest.map((pair, index) => [pair, answers?.[index] ?? 'different']));
		return pairs.map((pair, index) => found.get(pair) ?? fromFiles[index]);
	}

	const same = async (pairs: readonly SceneCodePairJson[]): Promise<boolean[]> =>
		(await compare(pairs)).map((answer) => answer === 'same');

	/** head 에서 닿는, scenes/ 를 마지막으로 바꾼 커밋. 덱에는 40자 이름만 적는다 */
	async function commitOf(head: string): Promise<string | null> {
		const last = await gitText(repository, ['log', '-1', '--format=%H', head, '--', 'scenes']).catch(() => null);
		if (last === null) return null;
		const treeOf = (commit: string) => gitText(repository, ['rev-parse', '--verify', '--quiet', commit + ':scenes']).catch(() => '');
		// 이력이 갈라졌다 합쳐진 저장소에서는 그 커밋의 장면이 head 와 다를 수 있다
		const commit = last !== '' && await treeOf(last) === await treeOf(head) ? last : head;
		return /^[0-9a-f]{40}$/.test(commit) ? commit : null;
	}

	return { compare, same, commitOf };
}
