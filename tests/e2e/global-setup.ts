import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bakeProbe } from '../helpers/bake-probe.ts';
import { copyFixtureContent } from '../helpers/content.ts';

// 탐침을 리포 밖 임시 폴더에 세 벌 굽는다. 굽기가 끝나면 바로 내용 폴더를 되돌린다(HUB_TEST_CONTENT 이면 잠금도 푼다).
// 구운 파일은 내용 폴더 밖에 있다. 세 벌의 index.html 경로는 JSON 파일로 두고 그 경로를 PROBE_BAKE_MANIFEST 에 둔다.
// Playwright 작업자는 이 환경을 물려받는다. 돌려주는 함수는 Playwright 가 끝에 정리로 부른다.
export default async function globalSetup(): Promise<() => Promise<void>> {
	const dir = await mkdtemp(join(tmpdir(), 'ph-e2e-probe-'));
	try {
		const content = await copyFixtureContent();
		let baked: Awaited<ReturnType<typeof bakeProbe>>;
		try {
			baked = await bakeProbe({ outParent: dir, content: content.dir });
		} finally {
			await content.cleanup();
		}
		const manifest = join(dir, 'variants.json');
		await writeFile(manifest, `${JSON.stringify(baked.variants)}\n`, { flag: 'wx' });
		process.env.PROBE_BAKE_MANIFEST = manifest;
		return async () => {
			try {
				await baked.cleanup();
			} finally {
				await rm(dir, { recursive: true, force: true });
			}
		};
	} catch (e) {
		await rm(dir, { recursive: true, force: true });
		throw e;
	}
}
