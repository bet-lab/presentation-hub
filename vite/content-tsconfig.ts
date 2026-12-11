import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ContentPaths } from './content.ts';

// 내용 리포의 장면만 담는 tsconfig 를 허브의 .svelte-kit 아래에 쓴다.
// 내용 리포에는 node_modules 가 없으므로 공개 이름과 맨 이름을 paths 로 허브의 파일에 잇는다.
// 2단계의 check:scenes 가 이 파일로 svelte-check 를 돌린다.
export function writeContentTsconfig(hubRoot: string, c: ContentPaths): string {
	const dir = join(hubRoot, '.svelte-kit');
	const file = join(dir, 'ph-content-tsconfig.json');
	const config = {
		extends: join(hubRoot, 'tsconfig.json'),
		compilerOptions: {
			paths: {
				'@presentation-hub/scene-kit': [join(hubRoot, 'src/lib/scene-kit/index.ts')],
				'*': [join(hubRoot, 'node_modules/*')]
			}
		},
		include: [join(c.scenes, '**/*.ts'), join(c.scenes, '**/*.svelte')]
	};
	mkdirSync(dir, { recursive: true });
	writeFileSync(file, `${JSON.stringify(config, null, '\t')}\n`);
	return file;
}
