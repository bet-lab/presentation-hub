/** 사람이 부른 에이전트가 다음 요청을 기다린다. 허브는 에이전트를 부르지 않으므로, 기다리는 쪽이 작업 폴더의 요청 파일을 지켜본다. */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { requestCheckout } from './command-checkout.server.ts';
import { validDeckId } from './command-experiment.wire.ts';
import { readOptions, usage } from './command-line.server.ts';
import type { TakenRequest } from './command-reply.server.ts';
import { describeRequest, readRows, type RequestReadPorts } from './command-requests.server.ts';

/** 요청을 진행 중으로 바꾸고 그 요청을 돌려준다. 그사이 다른 에이전트가 받았거나 요청자가 거두었으면 null이고, 바꾸지 못했으면 까닭을 던진다. */
type TakeRequest = (deck: string | null, id: string, server?: string) => Promise<TakenRequest | null>;

/** 요청 파일을 이만큼마다 살핀다(ms). 파일의 이름과 때만 보므로 덱을 읽지 않는다. */
const GLANCE = 300;
/** 에이전트가 명령 하나를 돌릴 수 있는 시간은 대개 10분까지다. */
const MINUTES = 9;
/** 바꾸었다는 답만 잃었을 수 있다. 그대로 넘기면 두 에이전트가 같은 요청을 고친다. */
const AGAIN = 'hub request list로 상태를 확인하세요. 열려 있으면 이 명령을 다시 실행합니다. 진행 중이고 함께 기다리는 에이전트가 없으면 이 명령이 받은 것이니 이어서 처리합니다.';
const WAIT = [
	'사용법: hub request wait [--deck <덱>] [--take] [--timeout <분>] [--json]',
	'  열린 요청이 올 때까지 기다렸다가, 가장 먼저 남긴 것 하나를 hub request show와 같은 글로 보이고 끝납니다.',
	'  --take는 그 요청을 진행 중으로 바꿉니다. 요청자의 화면에 고치는 중으로 보이고, 다른 에이전트가 함께 받지 않습니다.',
	`  --timeout은 기다릴 시간입니다(기본 ${MINUTES}분, 1~60). 그때까지 요청이 없으면 그렇게 알리고 0으로 끝납니다.`,
	'종료 코드 · 0 요청을 보였거나 시간이 다 됐습니다 · 1 읽지 못했거나, 진행 중으로 바꾸지 못해 넘기지 않았습니다 · 2 쓰는 법이 틀렸습니다'
].join('\n');

/** 요청 파일들의 이름과 고친 때. 하나라도 더하거나 고치거나 지우면 달라진다. */
function glance(root: string, deck: string | undefined): string {
	const names = (folder: string) => existsSync(join(root, folder)) ? readdirSync(join(root, folder)).toSorted() : [];
	const folders = deck === undefined ? [...names('decks').map((id) => `decks/${id}/requests`), 'library/requests'] : [`decks/${deck}/requests`];
	return folders.flatMap((folder) => names(folder).filter((name) => name.endsWith('.json')).map((name) => {
		const file = statSync(join(root, folder, name), { throwIfNoEntry: false });
		return `${folder}/${name} ${file?.mtimeMs} ${file?.size}`;
	})).join('\n');
}

export async function requestWait(
	args: string[], cwd: string, env: NodeJS.ProcessEnv, ports: RequestReadPorts, take: TakeRequest
): Promise<number> {
	const read = readOptions(args, { deck: { type: 'string' }, take: { type: 'boolean' }, timeout: { type: 'string' }, json: { type: 'boolean' } });
	if (read?.values.help) return usage(WAIT, true);
	const { deck, take: taking, timeout = String(MINUTES), json, server } = read?.values ?? {};
	const minutes = /^\d{1,2}$/.test(timeout) ? Number(timeout) : 0;
	if (!read || read.positionals.length || (deck !== undefined && !validDeckId(deck)) || minutes < 1 || minutes > 60) return usage(WAIT);
	const here = await requestCheckout(cwd, env).catch(() => null);
	if (here && deck !== undefined && !existsSync(join(here.root, 'decks', deck, 'deck.json'))) {
		throw new Error(`이 작업 공간에 없는 덱입니다 (${deck}). 폴더와 덱 id를 확인하세요.`);
	}

	const until = Date.now() + minutes * 60_000;
	let seen: string | null = null;
	do {
		const now = here && glance(here.root, deck);
		if (now === null || now !== seen) {
			seen = now;
			const { root, rows } = await readRows(cwd, env, ports);
			const open = rows.filter(({ deck: of, request }) => request?.status === 'open' && (deck === undefined || of === deck))
				.toSorted((a, b) => Date.parse(a.request?.at ?? '') - Date.parse(b.request?.at ?? ''));
			for (const [index, row] of open.entries()) {
				// 읽은 뒤에 답하고 다시 연 요청이면 글이 달라졌다. 받을 때 저장된 글을 보인다
				const request = !taking || row.id === null ? row.request : await take(row.deck, row.id, server).catch((cause: unknown) => {
					throw new Error(`요청을 진행 중으로 바꾸지 못해 넘기지 않습니다 (${row.id}). ${cause instanceof Error ? cause.message : String(cause)} ${AGAIN}`, { cause });
				});
				// 다른 에이전트가 가져갔거나 요청자가 거두었다. 요청 파일이 바뀌면 처음부터 다시 고른다
				if (request === null) continue;
				const { lines, json: found } = await describeRequest({ ...row, request }, root, ports);
				const rest = open.length - index - 1;
				if (json) console.log(JSON.stringify({ request: found, rest, taken: !!taking }));
				else for (const text of [...lines, ...(rest ? [`남은 요청 · ${rest}개`] : [])]) console.log(text);
				return 0;
			}
		}
		await sleep(GLANCE);
	} while (Date.now() < until);
	console.log(json ? JSON.stringify({ request: null, rest: 0, taken: false })
		: `${minutes}분 동안 새 요청이 없었습니다. 이어서 기다리려면 같은 명령을 다시 실행하세요.`);
	return 0;
}
