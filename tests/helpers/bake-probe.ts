import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bake, type BakeOptions } from '../../scripts/bake/build.ts';
import type { MediaRef } from '../../src/lib/scene-kit/types.ts';
import { parseManifest, type MediaRecord } from '../../src/lib/server/media/manifest.ts';
import { resolveContentPaths } from '../../vite/content.ts';
import { HUB_ROOT } from '../../vite/paths.ts';
import { TRICKY_TITLE } from '../fixtures/probe-shell/probe-strings.ts';

export type ProbeVariant = 'inline-data' | 'inline-blob' | 'folder';

const SHELL = fileURLToPath(new URL('../fixtures/probe-shell/main.ts', import.meta.url));

// 탐침 장면(probe-media) 하나를 탐침 셸로 세 벌 굽는다. 영상을 data URL 로 넘기는 inline, blob URL 로 넘기는
// inline, 영상을 media/ 에 두는 folder. 텍스처 그림은 pixels:true 라 세 벌 모두 HTML 안에 든다.
// content 는 copyFixtureContent() 가 준 폴더다. 구운 파일은 outParent 아래 새 폴더에 두고, cleanup 이 그 폴더를 지운다.
export async function bakeProbe(o: {
	outParent: string;
	content: string;
}): Promise<{ variants: Record<ProbeVariant, string>; cleanup(): Promise<void> }> {
	const content = resolveContentPaths(o.content, HUB_ROOT);
	const records = parseManifest(await readFile(join(content.media, 'manifest.jsonl'), 'utf8'));
	const clip = ref(probeRecord(records, 'probe-rgb.mp4'));
	const texture = ref(probeRecord(records, 'probe-texture.png'));

	const root = await mkdtemp(join(o.outParent, 'ph-probe-'));
	const cleanup = () => rm(root, { recursive: true, force: true });
	const common: Omit<BakeOptions, 'mode' | 'videoAs' | 'outDir'> = {
		hubRoot: HUB_ROOT,
		content,
		shell: SHELL,
		sceneIds: ['probe-media'],
		// 제목에 넣은 글이 HTML 을 깨지 않고 그대로 보여야 한다(Review Focus 4).
		data: { title: TRICKY_TITLE, clip, texture },
		mediaRefs: [
			{ ref: clip, pixels: false },
			{ ref: texture, pixels: true }
		]
	};
	try {
		const inlineData = await bake({ ...common, mode: 'inline', videoAs: 'data-url', outDir: join(root, 'inline-data') });
		const inlineBlob = await bake({ ...common, mode: 'inline', videoAs: 'blob-url', outDir: join(root, 'inline-blob') });
		const folder = await bake({ ...common, mode: 'folder', outDir: join(root, 'folder') });
		return { variants: { 'inline-data': inlineData.index, 'inline-blob': inlineBlob.index, folder: folder.index }, cleanup };
	} catch (e) {
		await cleanup();
		throw e;
	}
}

// 시험 매체는 scripts/fixtures/make-probe-media.sh 가 만든 둘이다. 목록의 원래 이름으로 찾는다.
function probeRecord(records: MediaRecord[], name: string): MediaRecord {
	const found = records.filter((r) => r.name.split(' ', 1)[0] === name);
	if (found.length !== 1) throw new Error(`매체 목록에 ${name} 가 하나만 있어야 한다(${found.length}개)`);
	return found[0]!;
}

function ref(r: MediaRecord): MediaRef {
	return `media:${r.sha256}`;
}
