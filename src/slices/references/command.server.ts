/** 같은 기기의 관리 작업 사본에서만 수집·재측정·중단된 저장 재개를 실행한다. */
import { basename, isAbsolute, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { collectCanvas } from './canvas.server.ts';
import { deckItem } from './collect-deck.server.ts';
import { effectItem, siteItem, type PreparedItem } from './collect.server.ts';
import { isItemFile, itemPath } from './files.wire.ts';
import { planReferenceImport } from './import.server.ts';
import type { LibraryItemJson } from './item.wire.ts';
import type { PrepareCollection, ReferenceFile, ReferenceMediaPorts, ReferenceResult } from './ports.ts';

const USAGE = [
	'허브가 준 작업 사본에서 실행하세요.',
	'  pnpm --dir <허브> ref:site <주소>',
	'  pnpm --dir <허브> ref:effect <영상 파일 또는 주소> --from <초> --to <초>',
	'  pnpm --dir <허브> ref:deck <PDF 파일> | ref:deck --item <덱 항목 id>',
	'  pnpm --dir <허브> ref:import --repo <체크아웃> --state <상태 폴더> [--set <묶음>] [--item <이름>]',
	'  pnpm --dir <허브> ref:canvas <폴더> --from <원래 항목 id> [--slug <이름>]',
	'공통 옵션은 --server <주소>, --checkout <작업 사본 절대 경로>입니다.',
	'승인된 저장이 중단됐으면 hub status 확인 후 입력 대신 --resume으로 이어 가세요.'
].join('\n');

/** 서버가 작업 사본을 대조할 때 쓸 실행 위치와 연결 설정이다. */
type Options = { cwd: string; env: NodeJS.ProcessEnv; server?: string };

/** CLI가 같은 판의 파일을 읽고 준비한 계획을 한 번만 승인받는다. */
export type ReferencePorts = ReferenceMediaPorts & {
	collect(options: Options, prepare: PrepareCollection): Promise<{ commit: string }>;
	resume(options: Options): Promise<{ commit: string }>;
	library(files: readonly ReferenceFile[]): ReferenceResult<Parameters<typeof planReferenceImport>[1]>;
};

/** 빈 문자열, 16진수, 부호, 무한대 등을 초로 해석하지 않는다. */
function seconds(raw?: string) {
	if (!raw || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || !Number.isFinite(Number(raw))) {
		throw new Error('시작과 끝을 각각 0 이상의 초로 지정하세요.');
	}
	return Number(raw);
}

type Command = { options: Options; prepare?: PrepareCollection };

/** 사이트·영상·덱 한 건을 가져오기와 캔버스가 쓰는 같은 저장 계획으로 만든다. */
function single(
	ports: ReferencePorts,
	create: (root: string, items: readonly LibraryItemJson[]) => Promise<PreparedItem> | ReturnType<typeof deckItem>,
	replace?: string
): PrepareCollection {
	return async ({ root, files }) => {
		const { items } = library(ports, files);
		const { item, media } = await create(root, items);
		const path = itemPath(item.id);
		if (!path || (replace && item.id !== replace)) throw new Error('수집 항목 이름을 확인하세요.');
		const text = JSON.stringify(item, null, '\t') + '\n';
		const others = replace ? files.filter((file) => file.path !== path) : files;
		library(ports, [...others, { path, bytes: new TextEncoder().encode(text) }]);
		return { files: [{ path, text, ...(replace && { replace: true }) }], media };
	};
}

const inputs = new Map<string, string[]>([
	['site', []], ['effect', ['from', 'to']], ['deck', ['item']],
	['import', ['repo', 'state', 'set', 'item']], ['canvas', ['from', 'slug']]
]);

/** 명령별로 허용한 조합 하나를 고른다. 사본이나 매체를 열기 전에 인수 오류를 알린다. */
function parse(args: string[], env: NodeJS.ProcessEnv, cwd: string, ports: ReferencePorts): Command | null {
	const [action, ...rest] = args;
	const allowed = inputs.get(action);
	const { values, tokens, positionals } = parseArgs({
		args: rest, allowPositionals: true, tokens: true,
		options: {
			server: { type: 'string' }, checkout: { type: 'string' }, help: { type: 'boolean', short: 'h' },
			from: { type: 'string' }, to: { type: 'string' }, item: { type: 'string' }, resume: { type: 'boolean' },
			repo: { type: 'string' }, state: { type: 'string' }, set: { type: 'string' }, slug: { type: 'string' }
		}
	});
	const { server, checkout, resume, help, ...fields } = values;
	if (!allowed || tokens.filter((token) => token.kind === 'option').length !== Object.keys(values).length ||
		positionals.length > 1 || server === '' || Object.entries(fields).some(([key, value]) =>
			resume || !allowed.includes(key) || !value?.trim())) throw new Error(USAGE);
	if (help) return null;
	// pnpm --dir에서 cwd는 허브다. 다른 명령이 물려준 INIT_CWD는 작업 사본으로 쓰지 않는다.
	const invoked = env.npm_lifecycle_event === 'ref:' + action ? env.INIT_CWD : cwd;
	const folder = checkout ?? invoked;
	if (!folder || !isAbsolute(folder)) throw new Error('작업 사본 절대 경로를 --checkout으로 지정하세요.');
	const options = { cwd: folder, env, server };
	const [input] = positionals;
	if (resume) {
		if (positionals.length) throw new Error(USAGE);
		return { options };
	}
	const web = env.NODE_ENV === 'test' && env.HUB_TEST_REFERENCE_ORIGIN ? { localOrigin: env.HUB_TEST_REFERENCE_ORIGIN } : {};
	if (action === 'import') {
		const { repo, state, set, item } = fields;
		if (positionals.length || !repo || !state) throw new Error(USAGE);
		const source = { repo: resolve(folder, repo), state: resolve(folder, state), ...(set && { set }), ...(item && { item }), ...web };
		return { options, prepare: ({ root, files }) =>
			planReferenceImport(source, library(ports, files), (media) => ports.prepare(root, media)) };
	}
	if (fields.item) {
		const id = fields.item;
		if (positionals.length || !id.startsWith('deck-') || !itemPath(id)) throw new Error(USAGE);
		return { options, prepare: single(ports, (root, items) => {
			const previous = items.find((item) => item.id === id);
			if (previous?.kind !== 'deck') throw new Error('작업 사본에 해당 덱 항목이 없습니다.');
			return deckItem(root, ports, previous);
		}, id) };
	}
	if (!input?.trim()) throw new Error(USAGE);
	if (action === 'canvas') {
		const { from, slug } = fields;
		if (!from || !itemPath(from)) throw new Error(USAGE);
		const canvas = { folder: resolve(folder, input), from, ...(slug && { slug }) };
		return { options, prepare: async (snapshot) => (await collectCanvas(canvas, snapshot, ports)).plan };
	}
	if (action === 'site') return { options, prepare: single(ports, (root) => siteItem(root, ports, input, web)) };
	if (action === 'deck') return { options, prepare: single(ports, (root) => deckItem(root, ports, resolve(folder, input))) };
	const from = seconds(fields.from), to = seconds(fields.to);
	if (from >= to) throw new Error('끝 시각은 시작 시각보다 커야 합니다.');
	const source = URL.canParse(input) ? input : resolve(folder, input);
	return { options, prepare: single(ports, (root) => effectItem(root, ports, source, from, to, web)) };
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
		const { options, prepare } = command;
		if (!prepare) {
			const { commit } = await ports.resume(options);
			console.log('저장을 마쳤습니다. HEAD ' + commit);
			return 0;
		}
		const ids: string[] = [];
		const { commit } = await ports.collect(options, async (snapshot) => {
			const plan = await prepare(snapshot);
			for (const { path } of plan.files) {
				if (isItemFile(path)) ids.push(basename(path, '.json'));
			}
			return plan;
		});
		for (const id of ids) console.log('항목 ' + id);
		console.log('HEAD ' + commit);
		return 0;
	} catch (error) {
		const message = error instanceof Error ? error.message : '참고를 수집하지 못했습니다.';
		console.error('ref: ' + (message === USAGE ? USAGE : message.replace(/\p{Cc}/gu, ' ')));
		return 1;
	}
}
