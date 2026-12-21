/** 같은 기기의 관리 작업 사본에서만 수집·재측정·중단된 저장 재개를 실행한다. */
import { isAbsolute, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { deckItem } from './collect-deck.server.ts';
import { effectItem, siteItem } from './collect.server.ts';
import { itemPath } from './files.wire.ts';
import type { LibraryItemJson } from './item.wire.ts';
import type { PrepareCollection, ReferenceFile, ReferenceMediaPorts, ReferenceResult } from './ports.ts';

const USAGE = [
	'허브가 준 작업 사본에서 실행하세요.',
	'  pnpm --dir <허브> ref:site <주소>',
	'  pnpm --dir <허브> ref:effect <영상 파일 또는 주소> --from <초> --to <초>',
	'  pnpm --dir <허브> ref:deck <PDF 파일> | ref:deck --item <덱 항목 id>',
	'공통 옵션은 --server <주소>, --checkout <작업 사본 절대 경로>입니다.',
	'승인된 저장이 중단됐으면 hub status 확인 후 입력 대신 --resume으로 이어 가세요.'
].join('\n');

/** 서버가 작업 사본을 대조할 때 쓸 실행 위치와 연결 설정이다. */
type Options = { cwd: string; env: NodeJS.ProcessEnv; server?: string };

/** CLI가 같은 판의 파일을 읽고 준비한 계획을 한 번만 승인받는다. */
export type ReferencePorts = ReferenceMediaPorts & {
	collect(options: Options, prepare: PrepareCollection): Promise<{ commit: string }>;
	resume(options: Options): Promise<{ commit: string }>;
	library(files: readonly ReferenceFile[]): ReferenceResult<{ items: LibraryItemJson[] }>;
};

/** 빈 문자열, 16진수, 부호, 무한대 등을 초로 해석하지 않는다. */
function seconds(raw?: string) {
	if (!raw || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || !Number.isFinite(Number(raw))) {
		throw new Error('시작과 끝을 각각 0 이상의 초로 지정하세요.');
	}
	return Number(raw);
}

/** 명령별로 허용한 조합 하나를 고른다. 사본이나 매체를 열기 전에 인수 오류를 알린다. */
function parse(args: string[], env: NodeJS.ProcessEnv, cwd: string, ports: ReferencePorts) {
	const [action, ...rest] = args;
	const { values, tokens, positionals } = parseArgs({
		args: rest, allowPositionals: true, tokens: true,
		options: {
			server: { type: 'string' }, checkout: { type: 'string' }, help: { type: 'boolean', short: 'h' },
			from: { type: 'string' }, to: { type: 'string' }, item: { type: 'string' }, resume: { type: 'boolean' }
		}
	});
	if (!['site', 'effect', 'deck'].includes(action) ||
		tokens.filter((token) => token.kind === 'option').length !== Object.keys(values).length ||
		positionals.length > 1 || values.server === '') throw new Error(USAGE);
	if (values.help) return null;
	// pnpm --dir에서 cwd는 허브다. 다른 명령이 물려준 INIT_CWD는 작업 사본으로 쓰지 않는다.
	const invoked = env.npm_lifecycle_event === 'ref:' + action ? env.INIT_CWD : cwd;
	const folder = values.checkout ?? invoked;
	if (!folder || !isAbsolute(folder)) throw new Error('작업 사본 절대 경로를 --checkout으로 지정하세요.');
	const options = { cwd: folder, env, server: values.server };
	const [input] = positionals;
	const interval = values.from !== undefined || values.to !== undefined;
	if (values.resume) {
		if (positionals.length || interval || values.item !== undefined) throw new Error(USAGE);
		return { options };
	}
	if (values.item !== undefined) {
		const id = values.item;
		if (action !== 'deck' || positionals.length || interval || !id.startsWith('deck-') || !itemPath(id)) throw new Error(USAGE);
		return { options, replace: id, prepare: (root: string, items: LibraryItemJson[]) => {
			const previous = items.find((item) => item.id === id);
			if (previous?.kind !== 'deck') throw new Error('작업 사본에 해당 덱 항목이 없습니다.');
			return deckItem(root, ports, previous);
		} };
	}
	if (!input?.trim() || (action !== 'effect' && interval)) throw new Error(USAGE);
	const web = env.NODE_ENV === 'test' ? { localOrigin: env.HUB_TEST_REFERENCE_ORIGIN } : {};
	if (action === 'site') return { options, prepare: (root: string) => siteItem(root, ports, input, web) };
	if (action === 'deck') return { options, prepare: (root: string) => deckItem(root, ports, resolve(folder, input)) };
	const from = seconds(values.from), to = seconds(values.to);
	if (from >= to) throw new Error('끝 시각은 시작 시각보다 커야 합니다.');
	const source = URL.canParse(input) ? input : resolve(folder, input);
	return { options, prepare: (root: string) => effectItem(root, ports, source, from, to, web) };
}

/** 실패한 파일과 칸을 알리고, 판정이나 추출 원문은 출력하지 않는다. */
function library(ports: ReferencePorts, files: ReferenceFile[]) {
	const result = ports.library(files);
	if (result.ok) return result.value;
	const issue = result.issues[0];
	throw new Error(issue ? issue.file + '#' + issue.path + ' ' + issue.message : '라이브러리를 확인하세요.');
}

/** 서버의 완료 응답을 받은 뒤에만 커밋을 표시한다. 실패한 요청은 자동으로 반복하지 않는다. */
export async function referenceMain(
	args: string[], env: NodeJS.ProcessEnv, cwd: string, ports: ReferencePorts
): Promise<number> {
	try {
		const command = parse(args, env, cwd, ports);
		if (!command) {
			console.log(USAGE);
			return 0;
		}
		const { options, prepare, replace } = command;
		if (!prepare) {
			const { commit } = await ports.resume(options);
			console.log('저장을 마쳤습니다. HEAD ' + commit);
			return 0;
		}
		let id: string | undefined;
		const { commit } = await ports.collect(options, async ({ root, files }) => {
			const { items } = library(ports, files);
			const { item, media } = await prepare(root, items);
			const path = itemPath(item.id);
			if (!path || (replace && item.id !== replace)) throw new Error('수집 항목 이름을 확인하세요.');
			const text = JSON.stringify(item, null, '\t') + '\n';
			const others = replace ? files.filter((file) => file.path !== path) : files;
			library(ports, [...others, { path, bytes: new TextEncoder().encode(text) }]);
			id = item.id;
			return { files: [{ path, text, ...(replace && { replace: true }) }], media };
		});
		console.log(`항목 ${id}\nHEAD ${commit}`);
		return 0;
	} catch (error) {
		const message = error instanceof Error ? error.message : '참고를 수집하지 못했습니다.';
		console.error('ref: ' + (message === USAGE ? USAGE : message.replace(/\p{Cc}/gu, ' ')));
		return 1;
	}
}
