import { realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hubRootFrom } from '../../platform/settings.server.ts';
import { ENCODING } from './derive.server.ts';
import { exampleContentDir } from './homes.server.ts';
import { addMedia } from './ingest.server.ts';
import type { ReadCheckout } from './ports.ts';

// 매체를 들이는 명령. 내용 폴더에서는 링크 .hub/media-add 로, 허브 폴더에서는 pnpm media:add 로 부른다. 둘 다 그 자리에서 돈다:
// 서버를 거치지 않고, 커밋하지 않는다. 허브는 이 모듈의 링크를 푼 자리에서 찾는다. 환경 변수로 허브를 찾지 않는다.

const USAGE = [
	'쓰는 법:',
	'  .hub/media-add <파일>...                         내용 리포의 작업 워크트리 맨 위에서',
	'  pnpm media:add --content <내용 폴더> <파일>...   허브 폴더에서',
	'  pnpm media:add --source <출처> <파일>...         허브의 예제 매체(examples/content)'
].join('\n');

/** 읽은 인자. content 와 source 는 적지 않았으면 null 이다 */
type Args = { content: string | null; source: string | null; files: string[] };

/** 값을 받는 선택 인자(--이름 <값>, --이름=<값>)의 값과 그 뒤에 볼 자리. 그 인자가 아니면 null, 값이 없으면 빈 글이다 */
const optionAt = (args: readonly string[], at: number, name: string): { value: string; next: number } | null => {
	const arg = args[at] ?? '';
	if (arg === name) return { value: args[at + 1] ?? '', next: at + 2 };
	return arg.startsWith(`${name}=`) ? { value: arg.slice(name.length + 1), next: at + 1 } : null;
};

/** 인자를 읽는다. 쓰는 법과 다르면 null 이다 */
const readArgs = (given: readonly string[]): Args | null => {
	// pnpm 이 스크립트 이름 뒤의 -- 를 그대로 넘길 수 있다
	const args = given.filter((arg) => arg !== '--');
	const read: Args = { content: null, source: null, files: [] };
	for (let at = 0; at < args.length; ) {
		const content = optionAt(args, at, '--content');
		const source = optionAt(args, at, '--source');
		const option = content ?? source;
		if (option !== null) {
			if (option.value === '') return null;
			if (content !== null) read.content = content.value;
			else read.source = option.value;
			at = option.next;
			continue;
		}
		const arg = args[at] ?? '';
		if (arg.startsWith('-')) return null;
		read.files.push(arg);
		at += 1;
	}
	return read.files.length > 0 ? read : null;
};

/** 작업 폴더의 .hub/media-add 가 이 모듈로 가면 그 폴더의 실제 경로(내용 폴더에서 링크로 불렀다), 아니면 null */
const linkedFolder = async (cwd: string, self: string): Promise<string | null> => {
	const real = await realpath(cwd);
	const linked = await realpath(join(real, '.hub', 'media-add')).catch(() => null);
	return linked !== null && linked === (await realpath(self)) ? real : null;
};

/**
 * 들이기 명령의 본체. moduleUrl 은 빌드한 media-add.js 의 주소다. 들일 내용 폴더는 --content 로 적은 폴더, 적지 않았으면
 * 링크로 부른 작업 폴더(.hub/media-add), 그것도 아니면 이 허브 체크아웃의 예제 내용이다. 상대 경로는 링크로 불렀으면 작업 폴더,
 * 아니면 pnpm 을 부른 폴더(INIT_CWD. 없으면 작업 폴더) 기준이다.
 * 파일마다 참조(media:<sha256>), 형식, 크기, 원래 이름을 한 줄로 찍고 커밋에 담을 파일을 찍는다. 영상이면 파생본(재생용,
 * 포스터)을 ffmpeg 로 만들고, 만들기 시작할 때 표준 오류에 한 줄 알린다. 파생본의 메타 파일과 관계 파일도 커밋에 담을 파일에 든다.
 * 종료 코드를 돌려준다(0 들였다, 1 들이지 않았다, 2 쓰는 법)
 */
export async function mediaAddMain(
	args: readonly string[],
	env: NodeJS.ProcessEnv,
	cwd: string,
	moduleUrl: string,
	ports: { readCheckout: ReadCheckout }
): Promise<number> {
	const read = readArgs(args);
	if (read === null) {
		process.stderr.write(`${USAGE}\n`);
		return 2;
	}
	const self = fileURLToPath(moduleUrl);
	const hubRoot = hubRootFrom(self);
	const linked = await linkedFolder(cwd, self);
	const base = linked ?? (env.INIT_CWD !== undefined && env.INIT_CWD !== '' ? env.INIT_CWD : cwd);
	const contentDir = read.content !== null ? resolve(base, read.content) : (linked ?? exampleContentDir(hubRoot));
	const result = await addMedia(
		{ contentDir, hubRoot, files: read.files.map((file) => resolve(base, file)), source: read.source, encoding: ENCODING },
		{ ...ports, report: (line) => void process.stderr.write(`${line}\n`) }
	);
	if (!result.ok) {
		process.stderr.write(`${result.message}\n`);
		return 1;
	}
	const lines = result.added.map((media) => `${media.ref}\t${media.type}\t${media.size}\t${media.name}`);
	const commit = result.commit.map((path) => `  ${path}`);
	process.stdout.write(`${lines.join('\n')}\n커밋에 담을 파일(${contentDir} 기준):\n${commit.join('\n')}\n`);
	return 0;
}
