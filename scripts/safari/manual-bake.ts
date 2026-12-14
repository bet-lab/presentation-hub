// 손 점검(docs/checks/safari-manual.md)에 쓸 탐침 셋을 굽고, 꼴 이름과 열 파일의 경로를 한 줄씩 알린다.
// 쓰는 법: pnpm safari:bake <리포 밖 폴더>
//
// Node 는 이 파일을 타입만 지우고 바로 돌린다. 굽는 코드(tests/helpers/manual-bake.ts 와 그것이 쓰는 슬라이스)는 그렇게
// 돌릴 수 없는 TypeScript 문법을 쓰므로, Vite 의 모듈 실행기로 불러 부른다. 이 프로세스는 허브 서버가 아니다.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const HUB = fileURLToPath(new URL('../..', import.meta.url));
const USAGE = '쓰는 법: pnpm safari:bake <리포 밖 폴더>';

const arg = process.argv[2];
if (arg === undefined || arg === '') {
	console.error(USAGE);
	process.exit(2);
}
// pnpm 은 스크립트를 리포 뿌리에서 돌린다. 상대 경로는 명령을 친 폴더(INIT_CWD) 기준으로 푼다
const out = resolve(process.env.INIT_CWD ?? process.cwd(), arg);

const server = await createServer({
	root: HUB,
	configFile: false,
	logLevel: 'error',
	appType: 'custom',
	server: { middlewareMode: true, hmr: false, ws: false, watch: null }
});
try {
	const mod = await server.ssrLoadModule(fileURLToPath(new URL('../../tests/helpers/manual-bake.ts', import.meta.url)));
	const manualBake: unknown = mod.manualBake;
	const Refused: unknown = mod.ManualBakeRefused;
	if (typeof manualBake !== 'function') throw new Error('tests/helpers/manual-bake.ts 가 manualBake 를 내보내지 않는다');
	try {
		await manualBake(out, (line: string) => console.log(line));
	} catch (error) {
		if (error instanceof Error && typeof Refused === 'function' && error instanceof Refused) {
			console.error(error.message);
			process.exitCode = 2;
		} else throw error;
	}
} catch (error) {
	console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
	process.exitCode = 1;
} finally {
	await server.close();
}
