import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gitText } from '../../platform/git.server.ts';
import { hubRootFrom } from '../../platform/settings.server.ts';
import { transfer, type PrepareMedia } from './command-transfer.server.ts';
import { HUB_TRANSFER_PATH } from './command-transfer.wire.ts';
import type { CollectCommand } from './collect.wire.ts';
import { drop, restore } from './command-drop.server.ts';
import { HUB_DROP_PATH, type DropCommandJson } from './command-drop.wire.ts';
import { readCommandBody } from './command-response.server.ts';
import { noteCommand, NOTE_USAGE } from './command-note.server.ts';
import { NOTE_REQUEST_PATH } from './command-note.wire.ts';
import { replyToRequest, takeRequest } from './command-reply.server.ts';
import { HUB_REQUEST_PATH, type ReplyCommandJson } from './command-reply.wire.ts';
import type { ReplyPorts } from './ports.ts';
import { collectionNotice } from './command-status.server.ts';
import { prepareDeck } from './command-deck.server.ts';
import { scenesCopy, type CopyPort } from './command-copy.server.ts';
import { deckHistory, deckRestore, type DeckPorts } from './command-history.server.ts';
import { staleError, type ConnectHub } from './command-line.server.ts';
import { requestList, requestShow, takenLines, type RequestReadPorts } from './command-requests.server.ts';
import { deckSegment, type SegmentPorts } from './command-segment.server.ts';
import { deckTake, type TakePorts } from './command-take.server.ts';
import { requestWait } from './command-wait.server.ts';
import { COMMAND_WAIT_MINUTES, commandDeadline, post } from './command-post.server.ts';
import {
	HUB_EXPERIMENT_PATH, readExperimentCommand, readExperimentCommandResponse, validDeckId,
	type ExperimentCommandJson, type ExperimentCommandResponseJson
} from './command-experiment.wire.ts';
import { unfinished } from './experiment-media-files.server.ts';
import { commandCheckout, landCommandFromCheckout } from './command-checkout.server.ts';
import { bindCheckout, checkAnchor, readHead } from './checkout.server.ts';
import {
	HUB_COMMAND_VERSION,
	HUB_COMMAND_VERSION_PATH,
	HUB_LAND_PATH,
	readCommandVersion,
	readLandCommand,
	readLandCommandResponse,
	type LandCommandJson,
	type LandCommandResponseJson
} from './command.wire.ts';

const DEFAULT_SERVER = 'http://127.0.0.1:3000';
const USAGE = [
	'사용법: hub [--server <주소>] <명령>',
	'  try <이름> | save | land [<브랜치>] [--confirm-missing <확인값>] | catchup [--abort]',
	'  resolve <작업 사본 기준 경로> [--ours|--theirs] [--force]',
	'  status | check | scenes | themes | deck new <덱 id> | shot <덱 id> [정지 자리, 0부터]',
	'  request reply <덱 id> <요청 id> | request reply --library <요청 id>',
	'    --status doing 또는 --revision <요청 판> [--replace] ([--status done] (--reply <답> | --stdin) 또는 --status open)',
	'  sync | share | shared | media add <파일...>',
	'  drop [이름] [--preview | --confirm <토큰> [--delete-remote <원격 커밋>]]',
	'  restore [<보관 ref> <보관 커밋>]',
	'  hub pdf <덱 id> [--out <파일>] [--pages stop|slide|script] [--paper A4|Letter] [--notes all|noted] [--content <내용 폴더>] [--engine chromium|webkit]',
	'  hub deck check <덱 id> [--json] [--no-draw] [--content <내용 폴더>]',
	'  hub deck segment dup|rm <덱> <구간 id...>',
	'  hub deck segment mv <덱> <구간 id...> [--to <덱>] (--first | --last | --after <구간 id>) [--fit keep|redraw]',
	'  hub deck segment cp <덱> <구간 id...> --to <덱> [--first | --last | --after <구간 id>] [--fit keep|redraw]',
	'  hub deck take ls <덱> [<구간 id>] | keep <덱> <구간 id> | add <덱> <구간 id> --from <커밋>',
	'  hub deck take use|rm <덱> <구간 id> <버전> | name <덱> <구간 id> <버전> <새 이름> | pair <덱> [--off] <구간 id> <버전> ...',
	'  hub deck take merge <덱> <남길 구간 id> <합칠 구간 id...> | split <덱> <구간 id> <버전>',
	'  hub scenes copy <장면>[@<커밋>] <새 장면 id>',
	'  hub deck history [<덱>] [--more <커밋>] [--json]',
	'  hub deck restore <덱> <커밋>',
	'  hub request list [--deck <덱>] [--all] [--json]',
	'  hub request show <요청 id> [--deck <덱>] [--json]',
	'  hub request wait [--deck <덱>] [--take] [--timeout <분>] [--json]',
	NOTE_USAGE
].join('\n');
const UNKNOWN = '라이브 HEAD와 허브의 쓰기 복구 상태를 확인하세요. 중단 원인을 없앤 뒤 같은 hub land 명령을 다시 실행하면 복구부터 진행합니다. 시작 복구가 막혔다면 서버를 다시 시작하세요.';

/** 이어서 실행할 명령의 앞부분이다. 같은 셸의 hub가 다른 서버를 고를 수 있으면 서버를 붙인다. */
export const hubCommand = (server: URL, env: NodeJS.ProcessEnv) =>
	server.origin === DEFAULT_SERVER && (env.HUB_SERVER ?? DEFAULT_SERVER) === DEFAULT_SERVER ? 'hub' : `HUB_SERVER=${server.origin} hub`;

const isLoopback = (url: URL) => ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);

function serverOrigin(raw: string): URL {
	if (!/^https?:\/\/[^/?#@\\\s]+\/?$/.test(raw)) {
		throw new Error('서버 주소는 경로와 자격 증명이 없는 HTTP 또는 HTTPS origin이어야 합니다.');
	}
	const url = new URL(raw);
	if (!isLoopback(url) && !(url.protocol === 'https:' && url.hostname.endsWith('.ts.net'))) {
		throw new Error('서버 주소에는 루프백 또는 Tailnet HTTPS 주소를 사용하세요.');
	}
	return url;
}

async function checkVersion(server: URL): Promise<void> {
	let response: Response;
	try {
		response = await fetch(new URL(HUB_COMMAND_VERSION_PATH, server), {
			redirect: 'error',
			cache: 'no-store',
			signal: AbortSignal.timeout(5_000)
		});
	} catch {
		throw new Error(`허브에 연결하지 못했습니다 (${server.origin}). 허브 서버를 켜고 주소를 확인하세요.`);
	}
	const version = response.status === 200 ? await readCommandBody(response, 4096, readCommandVersion).catch(() => null) : null;
	if (version === null) {
		throw new Error(`서버의 CLI 판을 확인하지 못했습니다 (${server.origin}, HTTP ${response.status}).`);
	}
	if (version !== HUB_COMMAND_VERSION) {
		throw new Error(`CLI와 서버의 판이 다릅니다 (CLI ${HUB_COMMAND_VERSION}, 서버 ${version}).`);
	}
}

/** 수집 CLI도 hub와 같은 출처·명령 판·리디렉션 정책으로만 전송한다. */
export async function collectionClient(raw?: string) {
	const server = serverOrigin(raw ?? DEFAULT_SERVER);
	if (server.protocol !== 'http:' || server.hostname !== '127.0.0.1') {
		throw new Error('같은 기기의 허브에 설정된 127.0.0.1 HTTP 주소로 실행하세요.');
	}
	await checkVersion(server);
	return (path: string, command: CollectCommand) => post(server, path, command);
}

/** 저절로 버전으로 남긴 앞 모습을 덱마다 한 줄로, 남기지 못한 것은 까닭과 함께 알린다. */
const keptLines = ({ kept = [], unkept = [] }: Extract<LandCommandResponseJson, { state: 'landed' }>) => [
	...kept.map(({ deck, segments }) => `앞 모습을 버전으로 남긴 슬라이드 · ${deck}: ${segments.join(', ')}`),
	...unkept.map(({ deck, message }) => `앞 모습을 버전으로 남기지 못한 덱 · ${deck ?? '모두'}: ${message}`)
].map(clean);

const RECEIVE = '이 실험에서 이어 고치려면 먼저 그 작업 사본에 라이브를 받으세요. hub try로 받은 사본은 hub catchup, 직접 만든 사본은 main 합치기입니다.';

/** 이 저장소의 실험 브랜치가 라이브의 그 커밋을 아직 품지 않았다. 그 커밋이 여기 없으면(다른 저장소의 허브) 알 수 없어 아니라고 답한다. */
const behind = (branch: string, head: string, cwd: string): Promise<boolean> =>
	gitText(cwd, ['rev-list', '--max-count=1', head, `^refs/heads/${branch}`]).then((left) => left !== '', () => false);

/**
 * 반영이 라이브의 덱에 버전을 더하면 작업 사본의 덱은 한 판 뒤처진다. 그대로 이어 고치면 다음 반영에서 부딪힐 수 있어 바로 맞춘다.
 * 이미 끝난 반영의 결과는 바꾸지 않는다.
 */
async function follow(server: URL, branch: string, cwd: string, env: NodeJS.ProcessEnv): Promise<void> {
	const here = await commandCheckout(cwd, env).catch(() => null);
	const local = server.protocol === 'http:' && server.hostname === '127.0.0.1';
	const command = here?.branch === branch && local
		? readExperimentCommand({ action: 'catchup', branch, checkout: here.checkout }) : null;
	if (!command) {
		console.log(RECEIVE);
		return;
	}
	try {
		const result = await experiment(server, command);
		if (result.state !== 'updated') return;
		if (!result.active) console.log(`작업 사본도 라이브에 맞췄습니다. HEAD ${result.commit}`);
		conflicts(result);
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		console.error(`hub: 반영은 마쳤지만 작업 사본을 라이브에 맞추지 못했습니다. ${reason}\n${RECEIVE}`);
	}
}

/** receive는 작업 사본을 라이브에 맞춘다. 둘째 인자가 거짓이면 라이브보다 뒤인지 보고 나서 맞춘다. */
async function land(server: URL, command: LandCommandJson, receive: (head: string, added: boolean) => Promise<void>): Promise<number> {
	await checkVersion(server);
	// 버전 확인과 별개다. 클라이언트가 기다리기를 멈춰도 큐에 들어간 서버 작업은 계속될 수 있다.
	const deadline = commandDeadline();
	try {
		const response = await post(server, HUB_LAND_PATH, command, { signal: deadline });
		const result = readLandCommandResponse(await response.json().catch(() => null));
		deadline.throwIfAborted();
		if (response.status === 200 && result?.state === 'landed') {
			console.log([`라이브에 반영했습니다. HEAD ${result.head}`, ...keptLines(result)].join('\n'));
			// 남기지 못했다는 덱에도 그릴 수 없는 버전이 더해졌을 수 있다
			if (result.kept || result.unkept) await receive(result.head, !!result.kept);
			return 0;
		}
		if (response.status === 200 && result?.state === 'unchanged') {
			console.log(`라이브에 이미 포함되어 있습니다. HEAD ${result.head}`);
			// 앞선 반영의 응답을 잃고 다시 불렀으면 그때 더한 버전이 작업 사본에는 없다
			await receive(result.head, false);
			return 0;
		}
		const detail = result !== null && 'message' in result ? result.message.split('\n').map(clean).join('\n') : null;
		if (response.status === 409 && result?.state === 'warning') {
			console.error(`hub: 라이브에 반영하지 않았습니다. ${detail}\n그래도 합치려면 같은 명령 끝에 --confirm-missing ${result.token} 을 붙이세요.`);
			return 1;
		}
		if (response.status >= 400 && response.status < 500 && result?.state === 'rejected') {
			console.error(`hub: 반영 요청이 거절됐습니다 (${response.status}). ${detail}`);
			return 1;
		}
		console.error([`hub: 반영 결과를 확인하지 못했습니다 (HTTP ${response.status}).`, detail, UNKNOWN].filter(Boolean).join(' '));
	} catch {
		const message = deadline.aborted ? `반영 응답을 ${COMMAND_WAIT_MINUTES}분 동안 기다렸습니다. 서버가 아직 처리 중일 수 있습니다.` : '반영 응답을 받지 못했습니다.';
		console.error(`hub: ${message} ${UNKNOWN}`);
	}
	return 1;
}

type HubPorts = {
	requests: ReplyPorts;
	readRequests: RequestReadPorts;
	prepareMedia: PrepareMedia;
	emptyDeck: (id: string) => string;
	pdf: (args: string[]) => Promise<number>;
	deckCheck: (args: string[]) => Promise<number>;
	segments: SegmentPorts;
	takes: TakePorts;
	copyScene: CopyPort;
	decks: DeckPorts;
};

const clean = (text: string) => text.replace(/\p{Cc}/gu, ' ');

/** 차례 8의 상태 조회로 편집 주체와 경로를 확인한다. 반환한 검사는 파일을 놓기 직전에 부른다. */
export async function fileExperiment(cwd: string, env: NodeJS.ProcessEnv, raw?: string) {
	const server = serverOrigin(raw ?? env.HUB_SERVER ?? DEFAULT_SERVER);
	if (server.protocol !== 'http:' || server.hostname !== '127.0.0.1') {
		throw new Error('같은 기기의 허브에 설정된 127.0.0.1 HTTP 주소로 실행하세요.');
	}
	const here = await commandCheckout(cwd, env).catch(() => null);
	if (!here || here.root !== cwd) throw new Error('hub try로 받은 작업 사본의 뿌리에서 실행하세요.');
	const result = await experiment(server, { action: 'status', branch: here.branch, checkout: here.checkout });
	if (result.state !== 'ready' || result.owner !== 'files' || result.active || result.root !== here.root ||
		result.branch !== here.branch || result.commit !== here.checkout.commit) {
		throw new Error('충돌이 없는 파일 편집용 작업 사본에서 실행하세요.');
	}
	const site = await bindCheckout(here);
	if ((await readHead(site)).text !== result.commit) throw new Error('작업 사본 커밋이 달라졌습니다.');
	return () => checkAnchor(site);
}

async function experiment(server: URL, command: ExperimentCommandJson, stale?: Error) {
	await checkVersion(server);
	const uncertain = '실험의 상태를 확인하지 못했습니다. hub status로 확인하세요.';
	const deadline = commandDeadline();
	const response = await post(server, HUB_EXPERIMENT_PATH, command, { signal: deadline }).catch(() => null);
	const result = response && readExperimentCommandResponse(await response.json().catch(() => null));
	if (deadline.aborted) {
		throw new Error(`응답을 ${COMMAND_WAIT_MINUTES}분 동안 기다렸습니다. 서버가 아직 처리 중일 수 있습니다. hub status로 작업 사본을 확인한 뒤 같은 명령을 다시 실행하세요.`);
	}
	if (!response) throw new Error(uncertain);
	if (result && 'message' in result) {
		const detail = [clean(result.message), result.commit].filter(Boolean).join(' ');
		if (result.state === 'rejected' && response.status >= 400 && response.status < 500) {
			if (stale && result.code === 'conflict') throw stale;
			throw new Error(`실험 요청이 거절됐습니다 (${response.status}). ${detail}`);
		}
		throw new Error(`${detail} ${uncertain}`);
	}
	if (response.status !== 200 || !result) throw new Error(`HTTP ${response.status}. ${uncertain}`);
	const expected = {
		try: 'ready', status: 'ready', save: 'updated', catchup: 'updated', abort: 'updated', resolve: 'updated',
		scenes: 'scenes', themes: 'themes', check: 'checked', shot: 'shot'
	}[command.action];
	if (result.state !== expected) throw new Error(uncertain);
	return result;
}

function conflicts(result: Extract<ExperimentCommandResponseJson, { state: 'ready' | 'updated' }>) {
	if ('kept' in result && result.kept) {
		const { ref, commit, paths } = result.kept;
		console.log(`되돌린 파일에 있던 편집 ${paths.length}개를 보관했습니다.`);
		for (const path of paths) console.log('  ' + JSON.stringify(path));
		console.log(`내용 보기 · git show ${commit}:catchup-abort/<경로>\n보관 이름 · ${ref}`);
	}
	if (result.active) {
		console.log(`충돌 푸는 중 · 미해결 ${result.unresolved.length}건`);
		for (const item of result.unresolved) console.log(`[${item.kind}] ${JSON.stringify(item.path)}`);
	}
	if ('edited' in result && result.edited) {
		console.log(`충돌 밖에서 바뀐 파일 ${result.edited.length}개 · 해결을 저장할 때 함께 담깁니다.`);
		for (const path of result.edited) console.log('  ' + JSON.stringify(path));
	}
	if ('blocked' in result && result.blocked) {
		const { message, paths } = result.blocked;
		console.log(`멈춤 · ${clean(message)}`);
		for (const path of paths) if (!message.includes(path)) console.log('  ' + JSON.stringify(path));
		return;
	}
	if (!result.active) return;
	console.log(result.unresolved.length ? 'hub resolve로 항목을 확정하세요.' : 'hub save로 병합을 마치세요.');
}

function report(
	result: Awaited<ReturnType<typeof experiment>>, server: URL, action: ExperimentCommandJson['action'], notice?: string | null
) {
	switch (result.state) {
		case 'ready':
			console.log(`작업 사본 ${clean(result.root)}\n화면 ${new URL('/w/' + result.branch + '/', server).href}`);
			console.log(`${result.dirty ? '저장하지 않은 변경 있음 · ' : notice ? '' : '저장됨 · '}HEAD ${result.commit}`);
			if (notice) console.log(notice);
			if (result.mediaPending) console.log('그 전에는 저장하거나 덱을 만들 수 없습니다.');
			for (const error of result.errors) console.log(`빌드 오류 · ${clean(error)}`);
			for (const reason of result.cleanupHeld) console.log(`자동 정리를 미뤘습니다. ${clean(reason)}`);
			conflicts(result);
			return 0;
		case 'updated':
			console.log(`${action} · HEAD ${result.commit}`);
			conflicts(result);
			return action === 'catchup' && result.active ? 1 : 0;
		case 'checked':
			console.log(`검사 ${result.errors.length ? '실패' : '통과'} · ${result.commit}`);
			for (const error of result.errors) console.error(clean(error));
			return result.errors.length ? 1 : 0;
		case 'shot':
			console.log(`촬영 ${result.commit}\n${clean(result.file)}`);
			return 0;
		case 'scenes':
			console.log(JSON.stringify({
				commit: result.commit,
				// 커밋에 묶은 장면은 그것을 적은 덱만 쓴다. 새로 고를 장면이 아니다
				scenes: result.scenes.filter(({ id }) => !id.includes('@'))
					.map((scene) => ({ ...scene, beatCount: scene.beats?.length ?? null }))
			}));
			return 0;
		case 'themes': {
			const { catalog, themeErrors } = result;
			const statuses = new Map(catalog?.statuses.map(({ id, status }) => [id, status]));
			for (const { file, path, rule } of catalog?.issues ?? []) {
				const theme = /^themes\/([^/]+)\/theme\.json$/.exec(file)?.[1];
				if (theme) themeErrors.push({ theme, rule, message: file + (path ? '#' + path : '') });
			}
			const ids = new Set([...result.themes, ...themeErrors.map((e) => e.theme)]);
			const themes = Array.from(ids, (id) => {
				const errors = result.themeErrors.filter((e) => e.theme === id);
				return { id, status: errors.length ? 'error' : 'ready', themeStatus: statuses.get(id), errors };
			});
			console.log(JSON.stringify({ commit: result.commit, themes, issues: catalog?.issues }));
			return 0;
		}
	}
}

/** 누락 확인값을 다른 쓰기 명령으로 넘기지 않는다. */
function parse(args: string[]) {
	const { positionals, values, tokens } = parseArgs({
		args, allowPositionals: true, tokens: true,
		options: {
			server: { type: 'string' }, help: { type: 'boolean', short: 'h' },
			revision: { type: 'string' }, replace: { type: 'boolean' },
			library: { type: 'boolean' }, status: { type: 'string' }, reply: { type: 'string' }, stdin: { type: 'boolean' },
			preview: { type: 'boolean' }, 'confirm-missing': { type: 'string' }, confirm: { type: 'string' }, 'delete-remote': { type: 'string' },
			abort: { type: 'boolean' }, ours: { type: 'boolean' }, theirs: { type: 'boolean' }, force: { type: 'boolean' }
		}
	});
	const [action, first, second, ...extra] = positionals;
	const options = tokens.filter((token) => token.kind === 'option');
	if (options.length !== Object.keys(values).length || (extra.length && action !== 'media' && action !== 'request') ||
		(action !== 'request' && (values.library || values.status !== undefined || values.reply !== undefined || values.stdin || values.revision !== undefined || values.replace)) ||
		(values['confirm-missing'] !== undefined && (action !== 'land' || !/^[a-f0-9]{64}$/.test(values['confirm-missing']))) ||
		(action !== 'drop' && (values.preview || values.confirm !== undefined || values['delete-remote'] !== undefined)) ||
		(values.preview && values.confirm !== undefined) || (values['delete-remote'] !== undefined && values.confirm === undefined) ||
		(values.abort && action !== 'catchup') || (values.ours && values.theirs) ||
		((values.ours || values.theirs || values.force) && action !== 'resolve')) throw new Error(USAGE);
	return { action, first, second, values, files: positionals.slice(2) };
}

/** 서버 없이 도는 명령에 지금 작업 사본을 넘긴다. */
async function withContent(args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<string[]> {
	if (args.some((arg) => arg === '--content' || arg.startsWith('--content='))) return args;
	const local = await commandCheckout(cwd, env).catch(() => null);
	// 허브 자체가 연결 워크트리여도 예제 내용 기본값은 유지한다.
	return local && local.root !== hubRootFrom(fileURLToPath(import.meta.url)) ? [...args, '--content', local.root] : args;
}

/** 요청의 상태와 답을 저장하는 길이다. */
const replyClient = (server: URL) => ({
	checkVersion: () => checkVersion(server),
	send: (command: ReplyCommandJson, ifMatch?: string) => post(server, HUB_REQUEST_PATH, command, { ifMatch })
});

/** 제 인자를 스스로 읽고 틀리면 2로 끝나는 명령이다. 앞에 적은 서버 주소는 그 명령의 인자로 넘긴다. 이 명령들이 아니면 null이다. */
async function ownCommand(args: string[], env: NodeJS.ProcessEnv, cwd: string, ports: HubPorts): Promise<number | null> {
	const lead = args[0] === '--server' ? 2 : args[0]?.startsWith('--server=') ? 1 : 0;
	const [group, name, ...rest] = args.slice(lead);
	const own = [...args.slice(0, lead), ...rest];
	const local = (raw?: string) => {
		const server = serverOrigin(raw ?? env.HUB_SERVER ?? DEFAULT_SERVER);
		if (server.protocol !== 'http:' || server.hostname !== '127.0.0.1') {
			throw new Error('같은 기기의 허브에 설정된 127.0.0.1 HTTP 주소로 실행하세요.');
		}
		return server;
	};
	const connect: ConnectHub = (raw) => {
		const server = local(raw);
		return { ask: (command) => experiment(server, command, staleError()), hub: hubCommand(server, env) };
	};
	if (group === 'request' && name && own.includes('--notes')) {
		return noteCommand(name, own, cwd, env, async (raw) => {
			const server = local(raw);
			await checkVersion(server);
			return { hub: hubCommand(server, env), send: (command) => post(server, NOTE_REQUEST_PATH, command) };
		});
	}
	switch (group + ' ' + name) {
		case 'deck segment': return deckSegment(own, cwd, env, connect, ports.segments);
		case 'deck take': return deckTake(own, cwd, env, connect, ports.takes);
		case 'scenes copy': return scenesCopy(own, cwd, env, connect, ports.copyScene);
		case 'deck history': return deckHistory(own, cwd, env, ports.decks);
		case 'deck restore': return deckRestore(own, cwd, env, connect, ports.decks);
		case 'request list': return requestList(own, cwd, env, ports.readRequests);
		case 'request show': return requestShow(own, cwd, env, ports.readRequests, ports.requests.requestPath);
		case 'request wait': return requestWait(own, cwd, env, ports.readRequests, async (deck, id, raw) =>
			takeRequest(cwd, env, deck, id, ports.requests, replyClient(local(raw))));
	}
	return null;
}

export async function hubMain(args: string[], env: NodeJS.ProcessEnv, cwd: string, ports?: HubPorts): Promise<number> {
	try {
		if (ports && args[0] === 'pdf') return await ports.pdf(await withContent(args.slice(1), cwd, env));
		if (ports && args[0] === 'deck' && args[1] === 'check') return await ports.deckCheck(await withContent(args.slice(2), cwd, env));
		const own = ports ? await ownCommand(args, env, cwd, ports) : null;
		if (own !== null) return own;
		const { action, first, second, values, files } = parse(args);
		if (values.help) {
			console.log(USAGE);
			return 0;
		}
		if (!action) throw new Error(USAGE);
		const server = serverOrigin(values.server ?? env.HUB_SERVER ?? DEFAULT_SERVER);
		if (action === 'land' && second === undefined) {
			if (first === undefined && !isLoopback(server)) {
				throw new Error('Tailnet 주소를 사용할 때는 hub land <브랜치>로 서버의 실험을 지정하세요.');
			}
			const command = first === undefined
				? await landCommandFromCheckout(cwd, env).catch(() => null)
				: readLandCommand({ branch: first });
			if (command === null) throw new Error(first === undefined
				? '연결된 실험 작업 사본에서 실행하거나 hub land <브랜치>로 실험을 지정하세요.'
				: '유효한 실험 브랜치 이름을 지정하세요.');
			const { branch } = command;
			const confirmMissing = values['confirm-missing'];
			return await land(server, confirmMissing ? { ...command, confirmMissing } : command, async (head, added) => {
				if (added || await behind(branch, head, cwd)) await follow(server, branch, cwd, env);
			});
		}
		if (server.protocol !== 'http:' || server.hostname !== '127.0.0.1') {
			throw new Error('같은 기기의 허브에 설정된 127.0.0.1 HTTP 주소로 실행하세요.');
		}
		if (action === 'request') {
			if (!ports || first !== 'reply' || files.length !== (values.library ? 1 : 2)) throw new Error(USAGE);
			const deck = values.library ? null : files[0];
			return await replyToRequest(cwd, env, deck, files.at(-1) ?? '', values, ports.requests, replyClient(server),
				(request) => takenLines(cwd, env, deck, request, ports.readRequests));
		}
		if (action === 'drop' || action === 'restore') {
			const client = {
				checkVersion: () => checkVersion(server),
				send: (command: DropCommandJson) => post(server, HUB_DROP_PATH, command),
				hub: hubCommand(server, env)
			};
			if (action === 'restore') return await restore(first, second, client);
			if (second !== undefined) throw new Error(USAGE);
			return await drop(first, values, env, cwd, client);
		}
		if (action === 'sync' || action === 'shared' || action === 'share' || action === 'media') {
			if (action === 'media' ? first !== 'add' || !files.length || files.includes('') : first !== undefined) {
				throw new Error(USAGE);
			}
			return await transfer(action, files, env, cwd, ports?.prepareMedia, () => checkVersion(server),
				(command) => post(server, HUB_TRANSFER_PATH, command));
		}
		if (action === 'try' && second === undefined) {
			const command = readExperimentCommand({ action, name: first });
			if (!command) throw new Error(USAGE);
			const result = await experiment(server, command);
			if (result.state !== 'ready' || result.branch !== first || result.owner !== 'files') throw new Error('실험 인수에 실패했습니다.');
			const found = await commandCheckout(result.root, env).catch(() => null);
			if (found?.root !== result.root || found.branch !== first || found.checkout.commit !== result.commit) {
				throw new Error('허브가 내준 작업 사본과 로컬 실험이 다릅니다.');
			}
			return report(result, server, action);
		}
		const here = await commandCheckout(cwd, env).catch(() => null);
		if (!here) throw new Error('hub try로 받은 실험 작업 사본에서 실행하세요.');
		const target = { branch: here.branch, checkout: here.checkout };
		const deck = action === 'deck' && first === 'new' && second !== undefined && validDeckId(second) ? second : null;
		let input: object;
		if (action === 'resolve' && second === undefined) {
			const choice = values.ours ? 'ours' : values.theirs ? 'theirs' : 'current';
			input = { action, path: first, choice, force: !!values.force };
		} else if (action === 'shot' && (second === undefined || /^(0|[1-9][0-9]*)$/.test(second))) {
			input = { action, deck: first, stop: Number(second ?? 0) };
		} else if (deck !== null) {
			input = { action: 'status' };
		} else if (first === undefined && action !== 'abort') {
			input = { action: values.abort ? 'abort' : action };
		} else throw new Error(USAGE);
		const command = readExperimentCommand({ ...target, ...input });
		if (!command) throw new Error(USAGE);
		const create = deck && ports ? await prepareDeck(here, deck, ports.emptyDeck(deck)) : null;
		const result = await experiment(server, command);
		if ((result.state === 'scenes' || result.state === 'themes') && result.commit !== here.checkout.commit) {
			throw new Error('조회한 커밋이 작업 사본과 다릅니다. 다시 조회하세요.');
		}
		if (result.state === 'ready' && (result.root !== here.root || result.branch !== here.branch ||
			result.commit !== here.checkout.commit)) throw new Error('허브가 확인한 작업 사본 또는 커밋이 다릅니다.');
		if (deck) {
			if (result.state === 'ready' && result.mediaPending) throw new Error(unfinished(here));
			if (!create || result.state !== 'ready' || result.owner !== 'files' || result.active) {
				throw new Error('충돌이 없는 파일 편집용 작업 사본에서만 덱을 만들 수 있습니다.');
			}
			console.log(`덱을 만들었습니다. ${clean(await create())}`);
			return 0;
		}
		const pending = result.state === 'ready' && result.mediaPending ? unfinished(here) : null;
		const notice = command.action === 'status' ? await collectionNotice(here, server) ?? pending : null;
		return report(result, server, command.action, notice);
	} catch (cause) {
		console.error(`hub: ${cause instanceof Error ? cause.message : String(cause)}`);
		return 1;
	}
}
