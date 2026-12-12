import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bake, type BakeRequestJson, type BuildSingleFile } from '../../src/slices/bake/index.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildSingleFile, type BuildRequestJson, type ListScenes } from '../../src/slices/stage-build/index.server.ts';
import { HUB, quietLog, tempDir } from './build.ts';
import { copyFixtureContent } from './content.ts';
import { PROBE_IMAGE, PROBE_VIDEO, readFixtureMedia } from './media.ts';

// 시험용 셸(tests/fixtures/probe-shell/main.ts)을 굽는다. 빌더의 두 인자 함수 buildSingleFile 을
// 굽기 포트의 한 인자 함수로 묶는 자리가 여기다(5단계에서는 배선이 같은 일을 한다).

export const PROBE_SHELL = fileURLToPath(new URL('../fixtures/probe-shell/main.ts', import.meta.url));
/** 시험용 셸이 장면에 넘기는 제목 */
export const PROBE_TITLE = '굽기 시험 카드';
/** 영상은 주소로만 쓰고 그림은 픽셀을 읽는다 */
export const PROBE_MEDIA: readonly { ref: string; pixels: boolean }[] = [
	{ ref: PROBE_VIDEO, pixels: false },
	{ ref: PROBE_IMAGE, pixels: true }
];

export type ProbeOptions = {
	mode: 'inline' | 'folder';
	inlineVideo: 'data' | 'blob';
	/** data.scene. 기본값은 sample-card 다 */
	scene?: string;
	/** 굽는 장면. 기본값은 [scene] 이다 */
	sceneIds?: string[];
};

/** 허브 설정과 장면 목록 함수를 묶은 빌드 포트 */
export function buildPort(settings: BuildRequestJson, listScenes: ListScenes = scanScenes): BuildSingleFile {
	return (req) => buildSingleFile({ ...settings, ...req }, listScenes, quietLog);
}

/** 시험용 셸의 굽기 요청 */
export function probeRequest(o: ProbeOptions, outDir: string): BakeRequestJson {
	const scene = o.scene ?? 'sample-card';
	return {
		entry: PROBE_SHELL,
		sceneIds: o.sceneIds ?? [scene],
		mode: o.mode,
		inlineVideo: o.inlineVideo,
		media: PROBE_MEDIA.map((item) => ({ ...item })),
		data: { scene, props: { title: PROBE_TITLE } },
		outDir
	};
}

/** dir 는 구운 폴더, html 은 구운 HTML 의 절대 경로다. cleanup 이 구운 폴더를 지운다 */
export type BakedProbe = { dir: string; html: string; cleanup(): Promise<void> };

/** 시험용 내용을 리포 밖에 복사해 시험용 셸을 굽는다. 내용 복사본과 빌드 캐시는 굽고 나서 지운다 */
export async function bakeProbe(o: ProbeOptions): Promise<BakedProbe> {
	const content = await copyFixtureContent();
	const cache = await tempDir('ph-bake-cache-');
	const out = await tempDir('ph-bake-out-');
	try {
		const dir = join(out.dir, 'baked');
		const result = await bake(probeRequest(o, dir), {
			build: buildPort({ hubRoot: HUB, contentRoot: content.root, cacheDir: cache.dir }),
			readMedia: readFixtureMedia(content.root)
		});
		if (!result.ok) throw new Error(`굽기가 실패했다: ${JSON.stringify(result.errors)}`);
		return { dir, html: join(dir, result.html), cleanup: out.cleanup };
	} catch (error) {
		await out.cleanup();
		throw error;
	} finally {
		await cache.cleanup();
		await content.cleanup();
	}
}
