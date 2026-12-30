import { writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { ContentDeclaresHubPackage, InstallFailed, InstallNetworkFailure } from '../../src/slices/stage-build/build.model.ts';
import { checkContentPackage, ensureInstalled } from '../../src/slices/stage-build/content-package.server.ts';
import { tempDir } from '../helpers/build.ts';

// 내용 package.json 이 허브의 패키지(svelte, scene-kit)를 의존성으로 적으면 거절한다(설계 7.2절). 거절은 패키지 둘 × 의존성
// 칸 넷, 모두 여덟 칸에서 각각 그 패키지 이름과 함께 나와야 한다. 목록에서 패키지나 칸 하나가 빠지면 그 칸이 빨개진다.
// 목록은 설계가 정한 값을 시험에 따로 적는다. 제품의 목록을 가져다 쓰면 목록이 줄어도 시험이 같이 줄어든다.

const HUB_PACKAGES = ['svelte', '@presentation-hub/scene-kit'] as const;
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const;

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});

/** package.json 하나만 가진 임시 내용 폴더에 checkContentPackage 를 돌려, 거절된 패키지 이름을 돌려준다 */
async function rejectedPackages(pkg: unknown): Promise<string[]> {
	const tmp = await tempDir('ph-content-package-');
	cleanups.push(tmp.cleanup);
	await writeFile(join(tmp.dir, 'package.json'), JSON.stringify(pkg));
	return (await checkContentPackage(tmp.dir)).map((rejection) => {
		if (!(rejection instanceof ContentDeclaresHubPackage)) throw new Error(`패키지 선언 거절이 아니다: ${JSON.stringify(rejection)}`);
		return rejection.packageName.text;
	});
}

describe('checkContentPackage', () => {
	const CELLS = HUB_PACKAGES.flatMap((name) => DEPENDENCY_FIELDS.map((field) => [name, field] as const));

	it.each(CELLS)('%s 를 %s 에 적으면 그 패키지 이름과 함께 거절된다', async (name, field) => {
		expect(await rejectedPackages({ name: 'content', [field]: { [name]: '1.0.0' } })).toEqual([name]);
	});

	it('여러 칸에 적어도 패키지마다 한 번씩만 거절한다', async () => {
		const pkg = {
			dependencies: { svelte: '1', '@presentation-hub/scene-kit': 'workspace:*' },
			devDependencies: { svelte: '1' }
		};
		expect((await rejectedPackages(pkg)).toSorted()).toEqual(['@presentation-hub/scene-kit', 'svelte']);
	});

	it('허브의 것이 아닌 패키지만 적으면 거절하지 않는다', async () => {
		const pkg = Object.fromEntries(DEPENDENCY_FIELDS.map((field) => [field, { 'd3-ease': '3.0.1', 'svelte-x': '1' }]));
		expect(await rejectedPackages(pkg)).toEqual([]);
	});
});

it.each(['ERR_PNPM_META_FETCH_FAIL', 'ERR_PNPM_ECONNRESET', 'ETIMEDOUT', 'ERR_PNPM_OUTDATED_LOCKFILE'])(
	'설치 중 네트워크 중단과 잠금 오류를 구별한다 (%s)', async (code) => {
		const { dir, cleanup } = await tempDir('ph-package-failure-');
		cleanups.push(cleanup);
		await writeFile(join(dir, 'pnpm'), '#!/bin/sh\necho "[' + code + '] 의존성 설치 실패"\nexit 1\n', { mode: 0o755 });
		await writeFile(join(dir, 'package.json'), '{}');
		await writeFile(join(dir, 'pnpm-lock.yaml'), '');
		vi.stubEnv('PATH', dir + delimiter + process.env.PATH);
		try {
			const result = await ensureInstalled(dir, dir, () => {}, true);
			expect(result).toBeInstanceOf(code === 'ERR_PNPM_OUTDATED_LOCKFILE' ? InstallFailed : InstallNetworkFailure);
		} finally {
			vi.unstubAllEnvs();
		}
	}
);
