/** CLI가 서버에 명령을 보낸다. fetch는 응답 머리말을 5분까지만 기다리고 그 시한을 바꿀 수 없어 Node의 http로 보낸다. */
import * as http from 'node:http';
import * as https from 'node:https';
import type { CollectCommand } from './collect.wire.ts';
import type { DropCommandJson } from './command-drop.wire.ts';
import { THEME_CATALOG_HEADER, type ExperimentCommandJson } from './command-experiment.wire.ts';
import type { NoteRequestCommand } from './command-note.wire.ts';
import type { ReplyCommandJson } from './command-reply.wire.ts';
import type { TransferCommandJson } from './command-transfer.wire.ts';
import { HUB_COMMAND_VERSION, HUB_COMMAND_VERSION_HEADER, type LandCommandJson } from './command.wire.ts';

type Command = LandCommandJson | ExperimentCommandJson | TransferCommandJson | DropCommandJson | CollectCommand | ReplyCommandJson | NoteRequestCommand;

// 앞선 저장과 검사가 끝나기를 기다린 뒤 제 검사도 마쳐야 답이 온다. 장면이 많은 내용을 처음 검사하면 몇 분이 걸린다.
export const COMMAND_WAIT_MINUTES = 30;
export const commandDeadline = () => AbortSignal.timeout(COMMAND_WAIT_MINUTES * 60_000);

const REDIRECTS = [301, 302, 303, 307, 308];
const WITHOUT_BODY = [204, 205, 304];

function bodyOf(response: http.IncomingMessage): ReadableStream<Uint8Array> {
	const chunks: AsyncIterator<Buffer> = response[Symbol.asyncIterator]();
	return new ReadableStream({
		async pull(controller) {
			const { done, value } = await chunks.next();
			if (done) controller.close();
			else controller.enqueue(new Uint8Array(value));
		},
		cancel() { response.destroy(); }
	});
}

/** 명령은 한 번만 보낸다. 리디렉션을 따라가지 않고 실패한다. 답을 받기 전에 끊기거나 시한이 지나면 던진다. */
export function post(
	server: URL, path: string, command: Command,
	{ signal = commandDeadline(), ifMatch }: { signal?: AbortSignal; ifMatch?: string } = {}
): Promise<Response> {
	const url = new URL(path, server);
	const body = Buffer.from(JSON.stringify(command));
	return new Promise((resolve, reject) => {
		const request = (url.protocol === 'https:' ? https : http).request(url, {
			method: 'POST',
			signal,
			agent: false,
			headers: {
				'content-type': 'application/json',
				'content-length': body.length,
				'cache-control': 'no-store',
				origin: server.origin,
				[HUB_COMMAND_VERSION_HEADER]: HUB_COMMAND_VERSION,
				...(ifMatch && { 'if-match': ifMatch }),
				...('action' in command && command.action === 'themes' && { [THEME_CATALOG_HEADER]: '1' })
			}
		}, (response) => {
			const status = response.statusCode ?? 0;
			if (REDIRECTS.includes(status)) {
				response.destroy();
				reject(new Error('서버가 명령을 다른 주소로 돌려보냈습니다.'));
				return;
			}
			try {
				const headers = new Headers();
				for (const [name, values] of Object.entries(response.headersDistinct)) {
					for (const value of values ?? []) headers.append(name, value);
				}
				const empty = WITHOUT_BODY.includes(status);
				if (empty) response.resume();
				resolve(new Response(empty ? null : bodyOf(response), { status, headers }));
			} catch (error) {
				response.destroy();
				reject(error);
			}
		});
		request.on('error', reject);
		request.end(body);
	});
}
