// 손 점검(docs/checks/safari-manual.md)에 쓸 탐침 세 벌을 굽고, 열 파일의 경로를 찍는다.
// 쓰는 법: node tests/safari/manual-bake.ts <리포 밖 폴더>
// 그 폴더 아래 새 폴더(ph-probe-…)를 만들어 굽는다. 있던 파일은 건드리지 않고, 리포 안 폴더는 거절한다.
// 구운 파일은 점검이 끝날 때까지 남는다. 다 쓰면 찍힌 ph-probe-… 폴더를 지운다.
import { mkdir, realpath } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { HUB_ROOT } from '../../vite/paths.ts';
import { isInside } from '../../vite/scenes/real-path.ts';
import { bakeProbe } from '../helpers/bake-probe.ts';
import { copyFixtureContent } from '../helpers/content.ts';

const arg = process.argv[2];
if (!arg) {
	console.error('쓰는 법: node tests/safari/manual-bake.ts <리포 밖 폴더>');
	process.exit(2);
}
// 아직 없는 폴더면 있는 가장 가까운 조상의 실제 경로로 판정한다. 리포 안이면 아무것도 만들지 않고 멈춘다.
const outParent = await realReach(resolve(arg));
if (outParent === HUB_ROOT || isInside(HUB_ROOT, outParent)) {
	console.error('구운 파일은 리포 밖에 둔다. 리포 밖 폴더를 주어라.');
	process.exit(2);
}
await mkdir(outParent, { recursive: true });

const content = await copyFixtureContent();
let variants: Record<string, string>;
try {
	({ variants } = await bakeProbe({ outParent, content: content.dir }));
} finally {
	await content.cleanup();
}
for (const [name, index] of Object.entries(variants)) console.log(`${name}\t${index}`);

async function realReach(path: string): Promise<string> {
	try {
		return await realpath(path);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || dirname(path) === path) throw e;
		const parent = dirname(path);
		return join(await realReach(parent), relative(parent, path));
	}
}
