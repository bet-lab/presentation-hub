import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const allDeps: Record<string, string> = {
	...pkg.dependencies,
	...pkg.devDependencies
};

// 정확한 판 하나: 범위 기호나 별칭 없이 x.y.z 만 허용한다
const EXACT = /^\d+\.\d+\.\d+$/;

it('engines.node 는 >=22.17 이다', () => {
	expect(pkg.engines.node).toBe('>=22.17');
});

it('typescript 는 ~6.0 범위다', () => {
	expect(pkg.dependencies.typescript).toMatch(/^~6\.0\.\d+$/);
});

it('빌더가 실행 중에 부르는 typescript 와 svelte(컴파일러)는 dependencies 에 있다', () => {
	// 프로덕션 설치(--prod)만 한 허브에서도 빌더가 장면 파일을 검사한다
	for (const name of ['typescript', 'svelte']) {
		expect(pkg.dependencies, name).toHaveProperty(name);
		expect(pkg.devDependencies ?? {}, name).not.toHaveProperty(name);
	}
});

it('0.x 판 의존성에는 범위 기호가 없다', () => {
	// 0.x 는 마이너가 호환을 깨므로 판을 고정한다
	for (const [name, range] of Object.entries(allDeps)) {
		if (/^[~^]?0\./.test(range)) expect(range, name).toMatch(EXACT);
	}
});

it('pnpm 작업 공간은 src/scene-kit 하나만 담는다', () => {
	const text = readFileSync('pnpm-workspace.yaml', 'utf8');
	const packages = [...text.matchAll(/^\s*-\s*['"]?([^'"\s]+)['"]?\s*$/gm)].map((m) => m[1]);
	expect(packages).toEqual(['src/scene-kit']);
	// 예제 내용은 제 package.json 과 잠금 파일을 가진 따로 설치되는 패키지다
	expect(existsSync('examples/content/package.json')).toBe(true);
	expect(existsSync('examples/content/pnpm-lock.yaml')).toBe(true);
});

it('.node-version, CI 의 node-version, packageManager 가 정확한 판 하나씩이고 서로 맞는다', () => {
	const nodeVersion = readFileSync('.node-version', 'utf8').trim();
	expect(nodeVersion).toMatch(EXACT);

	// CI 는 setup-node 가 .node-version 을 읽게 한다. 그러면 CI 의 판은 .node-version 하나뿐이다
	const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
	const setups = ci.match(/uses: actions\/setup-node@/g) ?? [];
	const fileRefs = ci.match(/node-version-file: \.node-version\s*$/gm) ?? [];
	expect(setups.length).toBeGreaterThan(0);
	expect(fileRefs.length).toBe(setups.length);
	expect(ci).not.toMatch(/^\s*node-version:/m);

	expect(pkg.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/);
});
