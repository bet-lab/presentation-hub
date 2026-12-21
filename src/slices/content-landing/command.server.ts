import { parseArgs } from 'node:util';
import { landCommandFromCheckout } from './command-checkout.server.ts';
import {
	HUB_COMMAND_VERSION,
	HUB_COMMAND_VERSION_HEADER,
	HUB_COMMAND_VERSION_PATH,
	HUB_LAND_PATH,
	readCommandVersion,
	readLandCommand,
	readLandCommandResponse,
	type LandCommandJson
} from './command.wire.ts';

const DEFAULT_SERVER = 'http://127.0.0.1:3000';
const USAGE = '사용법: hub [--server <주소>] land [<브랜치>]';
const LAND_TIMEOUT_MS = 5 * 60_000;
const UNKNOWN = '라이브 HEAD와 허브의 쓰기 복구 상태를 확인하세요. 중단 원인을 없앤 뒤 같은 hub land 명령을 다시 실행하면 복구부터 진행합니다. 시작 복구가 막혔다면 서버를 다시 시작하세요.';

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
		throw new Error(`허브에 연결하지 못했습니다 (${server.origin}). 서버가 켜져 있는지 확인하세요.`);
	}
	const version = response.ok ? readCommandVersion(await response.json().catch(() => null)) : null;
	if (version === null) {
		throw new Error(`서버의 CLI 판을 확인하지 못했습니다 (${server.origin}, HTTP ${response.status}).`);
	}
	if (version !== HUB_COMMAND_VERSION) {
		throw new Error(`CLI와 서버의 판이 다릅니다 (CLI ${HUB_COMMAND_VERSION}, 서버 ${version}).`);
	}
}

async function land(server: URL, command: LandCommandJson): Promise<number> {
	// 버전 확인과 별개다. 클라이언트가 기다리기를 멈춰도 큐에 들어간 서버 작업은 계속될 수 있다.
	const deadline = AbortSignal.timeout(LAND_TIMEOUT_MS);
	try {
		const response = await fetch(new URL(HUB_LAND_PATH, server), {
			method: 'POST',
			signal: deadline,
			redirect: 'error',
			cache: 'no-store',
			headers: {
				'content-type': 'application/json',
				origin: server.origin,
				[HUB_COMMAND_VERSION_HEADER]: HUB_COMMAND_VERSION
			},
			body: JSON.stringify(command)
		});
		const result = readLandCommandResponse(await response.json().catch(() => null));
		deadline.throwIfAborted();
		if (response.status === 200 && result?.state === 'landed') {
			console.log(`라이브에 반영했습니다. HEAD ${result.head}`);
			return 0;
		}
		if (response.status === 200 && result?.state === 'unchanged') {
			console.log(`라이브에 이미 포함되어 있습니다. HEAD ${result.head}`);
			return 0;
		}
		const detail = result !== null && 'message' in result ? result.message.replace(/\p{Cc}/gu, ' ') : null;
		if (response.status >= 400 && response.status < 500 && result?.state === 'rejected') {
			console.error(`hub: 반영 요청이 거절됐습니다 (${response.status}). ${detail}`);
			return 1;
		}
		console.error([`hub: 반영 결과를 확인하지 못했습니다 (HTTP ${response.status}).`, detail, UNKNOWN].filter(Boolean).join(' '));
	} catch {
		const message = deadline.aborted ? '반영 응답을 5분 동안 기다렸습니다. 서버가 아직 처리 중일 수 있습니다.' : '반영 응답을 받지 못했습니다.';
		console.error(`hub: ${message} ${UNKNOWN}`);
	}
	return 1;
}

export async function hubMain(args: string[], env: NodeJS.ProcessEnv, cwd: string): Promise<number> {
	try {
		const { positionals: [subcommand, branch, ...extra], values } = parseArgs({
			args,
			allowPositionals: true,
			options: { server: { type: 'string' }, help: { type: 'boolean', short: 'h' } }
		});
		if (values.help) {
			console.log(USAGE);
			return 0;
		}
		if (subcommand !== 'land' || extra.length > 0) throw new Error(USAGE);
		const server = serverOrigin(values.server ?? env.HUB_SERVER ?? DEFAULT_SERVER);
		if (branch === undefined && !isLoopback(server)) {
			throw new Error('Tailnet 주소를 사용할 때는 hub land <브랜치>로 서버의 실험을 지정하세요.');
		}
		const command = branch === undefined
			? await landCommandFromCheckout(cwd, env).catch(() => null)
			: readLandCommand({ branch });
		if (command === null) {
			throw new Error(branch === undefined
				? '연결된 실험 작업 사본에서 실행하거나 hub land <브랜치>로 실험을 지정하세요.'
				: '유효한 실험 브랜치 이름을 지정하세요.');
		}
		await checkVersion(server);
		return land(server, command);
	} catch (cause) {
		console.error(`hub: ${cause instanceof Error ? cause.message : String(cause)}`);
		return 1;
	}
}
