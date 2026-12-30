import { join } from 'node:path';
import { interruptionMessage, runBuilder } from './builder-process.server.ts';
import { openCandidateFolder, removeCandidateFolder } from './candidate-folder.server.ts';
import { extractCandidate } from './candidate-source.server.ts';
import type { BuiltGenerationJson } from './generation.wire.ts';

/** 장면과 덱, 매체는 꺼내지 않는다. 묶은 장면은 빌더가 저장소의 커밋에서 읽는다 */
const NOT_NEEDED = /^(?:scenes|decks|media|library|finals)\//;

/**
 * 커밋에 묶은 장면만 담은 작은 세대를 임시 폴더에 지어 use 에 준다. 테마와 패키지는 commit 의 것이다. 폴더와 세대는 use 가 끝날 때까지만 있다.
 * signal 이 오면 빌더와 그것이 띄운 설치를 끝낸다. 짓지 못하면 까닭을 던진다. 묶은 장면 하나만 짓지 못했으면 세대의 failedPins 에 있다
 */
export async function withPinnedGeneration<T>(
	{ hubRoot, contentRoot, commit, scenes, testResources, signal }: {
		hubRoot: string; contentRoot: string; commit: string; scenes: readonly string[]; testResources: boolean; signal: AbortSignal;
	},
	use: (generation: BuiltGenerationJson) => Promise<T>
): Promise<T> {
	const dir = await openCandidateFolder();
	try {
		const root = join(dir, 'content');
		if (!await extractCandidate(contentRoot, commit, root, testResources, (path) => !NOT_NEEDED.test(path))) {
			throw new Error('작은 세대를 지을 파일을 꺼내지 못했습니다.');
		}
		signal.throwIfAborted();
		const { reply, lingering } = await runBuilder(
			{
				hubRoot, contentRoot: root, cacheDir: join(dir, 'cache'), isolatedInstall: true,
				pins: { repository: contentRoot, written: [...scenes].sort(), kept: [] }
			},
			{ builderJs: join(hubRoot, 'build/builder.js'), timeoutMs: 120_000, signal }
		);
		if (lingering) await lingering.gone(signal);
		if (!reply.ok && reply.interrupted === 'timeout') throw new Error('고정 세대 빌드가 제한 시간을 넘겼습니다. 잠시 뒤 다시 시도하세요.');
		if (!reply.ok && reply.interrupted) throw new Error(interruptionMessage(reply.interrupted));
		if (!reply.ok) throw new Error(reply.errors.map(({ rule, message }) => `[${rule}] ${message}`).join('\n'));
		return await use(reply);
	} finally {
		await removeCandidateFolder(dir);
	}
}
