/** 장면끼리 견주는 화면. 실험에만 있으므로 예제 내용의 리포에 실험 하나를 더하고 그 리포로 허브를 띄운다. 통합 시험도 쓰므로 Playwright 를 부르지 않는다. */
import { cleanAll } from './clean-all.ts';
import { contentRepo } from './content-repo.ts';
import { startHub, type Hub, type HubOptions } from './hub.ts';

/** root 는 실험의 워크트리이고 url 은 그 실험의 화면 주소 앞부분(/w/lab)이다. 장면을 더하거나 고칠 때는 root 에 쓴다 */
export type SceneSite = { hub: Hub; root: string; url: string; close(): Promise<void> };

/**
 * prepare 는 허브를 띄우기 전에 실험의 내용을 고치고, copy 는 예제 내용 대신 쓸 내용을 만들며, options 는 허브를 띄우는 값이다.
 * 실험의 첫 빌드가 끝난 뒤에 돌려준다
 */
export async function sceneSite({ prepare, copy, options }: {
	prepare?: (root: string) => Promise<void>;
	copy?: Parameters<typeof contentRepo>[0];
	options?: Omit<HubOptions, 'content'>;
} = {}): Promise<SceneSite> {
	const repo = await contentRepo(copy);
	let hub: Hub | undefined;
	const close = () => cleanAll([async () => hub?.close(), repo.cleanup]);
	try {
		const root = await repo.addWorktree('lab', 'lab');
		await prepare?.(root);
		hub = await startHub({ content: repo.root, ...options });
		const url = hub.url + '/w/lab';
		const response = await fetch(url + '/scenes');
		await response.body?.cancel();
		if (!response.ok) throw new Error(`실험의 장면 화면이 열리지 않는다(응답 ${response.status}): ${hub.output()}`);
		return { hub, root, url, close };
	} catch (error) {
		await close();
		throw error;
	}
}
