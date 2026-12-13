import { access, cp, mkdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { bakeProbe } from './bake-probe.ts';
import { HUB } from './build.ts';
import { PROBE_IMAGE, PROBE_VIDEO } from './media.ts';
import { PROBE_FORMS } from './probe-forms.ts';

// 손 점검(docs/checks/safari-manual.md)에 쓸 탐침을 굽는다. `pnpm safari:bake <낼 폴더>` 가 scripts/safari/manual-bake.ts
// 로 이 함수를 부른다. probe-media 장면을 꼴 셋으로 구워 낼 폴더 아래 꼴 이름의 폴더(inline-blob, inline-data, folder)에
// 두고, 꼴 이름과 열 index.html 의 경로를 한 줄씩 알린다. 구운 파일은 점검이 끝날 때까지 남는다.

/** 사람이 고칠 수 있는 까닭으로 굽지 않았다. 명령은 종료 코드 2 로 끝난다 */
export class ManualBakeRefused extends Error {}

export const folderName = (formName: string): string => formName.replaceAll('+', '-');

const exists = (path: string): Promise<boolean> =>
	access(path).then(
		() => true,
		() => false
	);

/** 아직 없는 경로면 있는 가장 가까운 조상의 실제 경로에 남은 이름을 붙인다 */
async function realReach(path: string): Promise<string> {
	try {
		return await realpath(path);
	} catch (error) {
		const parent = dirname(path);
		if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT') || parent === path) throw error;
		return join(await realReach(parent), relative(parent, path));
	}
}

export async function manualBake(out: string, log: (line: string) => void): Promise<void> {
	if (!isAbsolute(out)) throw new ManualBakeRefused(`낼 폴더는 절대 경로로 준다: ${out}`);
	const real = await realReach(out);
	const fromHub = relative(HUB, real);
	// 리포 밖인지는 경로 조각으로 가린다. '..' 로 시작하는 이름의 폴더('..x')는 리포 안이다
	const outside = isAbsolute(fromHub) || fromHub.split(sep)[0] === '..';
	if (!outside)
		throw new ManualBakeRefused('구운 파일은 리포 밖에 둔다. 리포 밖 폴더를 준다');
	const targets = PROBE_FORMS.map((form) => ({ form, dir: join(out, folderName(form.name)) }));
	for (const { dir } of targets)
		if (await exists(dir)) throw new ManualBakeRefused(`이미 있다: ${dir}. 빈 폴더나 새 폴더를 준다`);

	await mkdir(out, { recursive: true });
	for (const { form, dir } of targets) {
		const probe = await bakeProbe({
			...form.options,
			scene: 'probe-media',
			props: { clip: PROBE_VIDEO, texture: PROBE_IMAGE }
		});
		try {
			await cp(probe.dir, dir, { recursive: true, errorOnExist: true, force: false });
		} finally {
			await probe.cleanup();
		}
		log(`${folderName(form.name)}\t${join(dir, 'index.html')}`);
	}
}
