import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { SCENE_COMPILER_OPTIONS, sceneDynamicOptions } from './svelte-options.server.ts';

declare const __PH_BAKE_CODE__: string;
const signatures = new Map<string, Promise<string>>();

/**
 * 배포 빌드는 이 값을 빌더와 굽기 자식 양쪽에 넣는다. 빌드 전에 원본을 직접 실행하는 계약 시험도 같은 묶음을 쓴다.
 * 같은 프로세스 안에서는 덱·세대 수에 관계없이 한 번만 계산한다.
 */
export function bakeCode(root: string): Promise<string> {
	if (typeof __PH_BAKE_CODE__ !== 'undefined') return Promise.resolve(__PH_BAKE_CODE__);
	let value = signatures.get(root);
	if (!value) {
		value = bundleSignature(root);
		signatures.set(root, value);
	}
	return value;
}

/**
 * 다른 CLI와 청크를 공유하면 무관한 진입점의 변경도 파일 이름에 들어간다. 자동 굽기 자식만 따로 묶어
 * HTML·ZIP 조립과 출력 코드를 구별한다. 브라우저 쪽은 장면 표를 넣기 전의 boot와 그 JS·CSS·자산을 본다.
 */
async function bundleSignature(root: string): Promise<string> {
	const { build, defaultClientConditions } = await import('vite');
	const { svelte } = await import('@sveltejs/vite-plugin-svelte');
	const digest = createHash('sha256');
	for (const server of [true, false]) {
		const entry = join(root, server ? 'src/apps/cli/auto-bake.ts' : 'src/apps/player/baked.ts');
		const result = await build({
			root, configFile: false, envDir: false, publicDir: false, mode: 'production', logLevel: 'silent',
			ssr: { external: true },
			resolve: server ? {} : {
				conditions: defaultClientConditions.map((c) => c === 'development|production' ? 'production' : c)
			},
			plugins: server ? [] : [svelte({
				configFile: false, compilerOptions: { ...SCENE_COMPILER_OPTIONS, rootDir: root },
				dynamicCompileOptions: ({ filename }) => ({ ...SCENE_COMPILER_OPTIONS, ...sceneDynamicOptions(filename) })
			})],
			build: {
				ssr: server, write: false, reportCompressedSize: false, modulePreload: { polyfill: false },
				rolldownOptions: { input: entry, preserveEntrySignatures: 'strict', output: { codeSplitting: false } }
			}
		});
		if (!('output' in result)) throw new Error('굽기 코드 묶음을 확인하지 못했다');
		const files = result.output.map((item) => {
			const bytes = item.type === 'chunk' ? item.code : item.source;
			return [item.fileName, createHash('sha256').update(bytes).digest('hex')] as const;
		});
		if (!files.length) throw new Error('굽기 코드가 비어 있다');
		digest.update(JSON.stringify(files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
	}
	return digest.digest('hex');
}
