import { isDeepStrictEqual } from 'node:util';
import { gitBytes } from '../../platform/git.server.ts';
import { decode, fileTag } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';
import { requestCheckout } from './command-checkout.server.ts';
import { REPLY_BYTES, REPLY_RESPONSE_BYTES, readReplyResponse, type ReplyCommandJson, type ReplyUpdate } from './command-reply.wire.ts';
import { cell } from './command-line.server.ts';
import { readCommandBody } from './command-response.server.ts';
import { validWorkspace } from './library.wire.ts';
import type { JsonValue, ReplyPorts } from './ports.ts';

type Options = { revision?: string; replace?: boolean; status?: string; reply?: string; stdin?: boolean };
type Client = {
	checkVersion(): Promise<void>;
	send(command: ReplyCommandJson, tag?: string): Promise<Response>;
};
const tooLarge = '답과 작업 사본 정보를 합친 명령 본문은 64 KiB 이하여야 합니다.';

/** 공동 요청과 노트 제안에 쓰는 표준 입력은 같은 64 KiB 한도와 UTF-8 검사를 거친다. */
export async function stdinReply() {
	const chunks: Buffer[] = [];
	let bytes = 0;
	for await (const chunk of process.stdin) {
		bytes += chunk.length;
		if (bytes > REPLY_BYTES) throw new Error(tooLarge);
		chunks.push(chunk);
	}
	return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

async function update({ status = 'done', reply, stdin = false }: Options): Promise<ReplyUpdate> {
	if (status === 'doing' || status === 'open') {
		if (stdin || reply !== undefined) throw new Error('doing과 open에는 답을 붙이지 마세요.');
		return { status };
	}
	if (status !== 'done') throw new Error('상태는 doing, done, open 중에서 고르세요.');
	if ((reply !== undefined) === stdin) throw new Error('답은 --reply <답> 또는 --stdin 중 하나로 입력하세요.');
	const text = reply ?? await stdinReply();
	if (!text.trim()) throw new Error('done에는 공백이 아닌 답이 필요합니다.');
	return { status, reply: text };
}

/** describe는 받은 요청을 hub request show와 같은 줄로 적는다. */
export async function replyToRequest(
	cwd: string, env: NodeJS.ProcessEnv, deck: string | null, id: string,
	options: Options, ports: ReplyPorts, client: Client, describe: (request: TakenRequest) => Promise<string[]>
) {
	// 진행 중으로 바꾸는 것은 요청을 받는 일이다. 이미 답한 요청을 받으면 그 답이 사라지고, 남이 받은 요청을 받으면 둘이 함께 고친다
	const taking = options.status === 'doing';
	const { line, request, revision } = await saveReply(cwd, env, deck, id, options, ports, client, taking);
	console.log(line);
	if (!taking) return 0;
	// 앞서 읽은 뒤에 사람이 글을 고쳤을 수 있고, 글에서 번호를 지우면 가리킨 자리도 없어진다. 이후 답을 보낼 때까지 이 판을 쓴다
	const lines = await describe({ request, revision }).catch(() => [
		'--revision ' + revision, ...request.text.split('\n').map(cell), `가리킨 자리를 읽지 못했습니다. 고치기 전에 hub request show ${id} 명령으로 확인하세요.`
	]);
	console.log(['받은 요청:', ...lines].join('\n'));
	return 0;
}

/** 서버가 저장했다고 답한 요청 파일의 내용이다. */
type RequestBody = Extract<ReturnType<ReplyPorts['readRequest']>, { ok: true }>['value'];
export type TakenRequest = { request: RequestBody; revision: string };

/** 서버가 알려 준 커밋과 파일의 태그가 모두 맞을 때만 긴 요청을 쓴다. */
async function fromCommit(root: string, head: string, file: string, etag: string): Promise<JsonValue> {
	const bytes = await gitBytes(root, ['cat-file', 'blob', head + ':' + file]);
	if (fileTag(bytes) !== etag) return null;
	const text = decode(bytes);
	return text && uniqueLibraryFields(text) ? JSON.parse(text) : null;
}

function latest(reason: string, { request, revision }: TakenRequest, show: string) {
	return new Error([
		reason, '저장하지 않았습니다. ' + show + ' 명령으로 다시 읽고 글과 상태를 확인하세요.',
		'현재 상태 · ' + request.status, '요청 판 · --revision ' + revision,
		'글 · ' + cell(request.text), ...(request.reply ? ['답 · ' + cell(request.reply)] : [])
	].join('\n'), { cause: moved });
}

const moved = Symbol('요청을 읽은 뒤에 다른 쪽이 바꾸었거나 거두었습니다.');
const unreadable = Symbol('이 요청의 원문을 확인하지 못했습니다.');
const unsure = Symbol('바꾸라고 보냈지만 저장됐는지 알 수 없습니다.');

/**
 * 아직 열린 요청을 진행 중으로 바꾸고, 그때 저장된 요청을 돌려준다. 다른 에이전트가 먼저 받았거나 요청자가 거두었으면 null이다.
 * 그 밖의 실패는 던진다. 받지 않은 것이 분명한 실패와, 받았는지 알 수 없는 실패는 이어서 할 일이 다르다.
 */
export async function takeRequest(
	cwd: string, env: NodeJS.ProcessEnv, deck: string | null, id: string, ports: ReplyPorts, client: Client
): Promise<TakenRequest | null> {
	try {
		const { request, revision } = await saveReply(cwd, env, deck, id, { status: 'doing' }, ports, client, true);
		return { request, revision };
	} catch (error) {
		const cause = error instanceof Error ? error.cause : undefined;
		if (cause === moved) return null;
		if (cause === unreadable && error instanceof Error) {
			console.error(`요청을 건너뜁니다 (${id}). ${error.message}`);
			return null;
		}
		if (cause === unsure) {
			// 상태에는 누가 받았는지가 없다. 짐작으로 이어서 하면 두 에이전트가 같은 요청을 고친다
			throw new Error([
				`요청을 받았는지 확인하지 못해 넘기지 않습니다. hub request show ${id}${deck === null ? '' : ' --deck ' + deck} 명령으로 상태를 확인하세요.`,
				`열림이면 hub request reply ${deck ?? '--library'} ${id} --status doing 명령으로 그 요청을 받으세요.`,
				'진행 중이고 이 요청을 받던 에이전트가 하나뿐이면 이어서 처리하세요.',
				'다른 에이전트도 받고 있거나 그런지 모르면 고치지 말고 요청자에게 알리세요.'
			].join(' '), { cause: error });
		}
		throw new Error(`요청을 받지 못했습니다 (${id}). 이 명령은 요청을 바꾸지 않았습니다. ${error instanceof Error ? error.message : String(error)} 까닭을 해결한 뒤 이 명령을 다시 실행하세요.`, { cause: error });
	}
}

/**
 * 읽기와 쓰기 사이에 달라진 요청 파일은 갱신하지 않는다. 그 사이 다른 파일이 저장돼 커밋만 달라진 것은 괜찮다.
 * 응답을 잃어도 답을 다시 보내지 않는다. onlyOpen이면 열려 있을 때만 바꾼다. line은 저장한 자리와 커밋을 적은 한 줄이다.
 */
async function saveReply(
	cwd: string, env: NodeJS.ProcessEnv, deck: string | null, id: string,
	options: Options, ports: ReplyPorts, client: Client, onlyOpen = false
) {
	const file = ports.requestPath(deck, id);
	if (!file) throw new Error('덱 id와 요청 id를 확인하세요.');
	if (options.replace && onlyOpen) throw new Error('요청을 받을 때는 --replace를 쓰지 마세요.');
	if (options.revision !== undefined && !/^[a-f0-9]{64}$/.test(options.revision)) throw new Error('--revision에는 요청 판 64자리를 적으세요.');
	const change = await update(options);
	const here = await requestCheckout(cwd, env).catch(() => null);
	if (!here || !validWorkspace(here.branch)) throw new Error('라이브 또는 hub try로 받은 파일 편집용 작업 사본에서 실행하세요.');
	const { root, branch, checkout: { repository } } = here;
	const target = { root, branch, repository, deck, id };
	const command: ReplyCommandJson = { ...target, action: 'reply', ...change, ...(options.replace && { replace: true }) };
	if (Buffer.byteLength(JSON.stringify(command)) > REPLY_BYTES) throw new Error(tooLarge);
	await client.checkVersion();

	const show = 'hub request show ' + id + (deck === null ? '' : ' --deck ' + deck);
	const saveHint = branch === 'main' ? '' : ' 실험의 요청 작업 파일이 커밋과 다르면 변경을 확인하고 hub save로 먼저 저장하세요.';
	const read = { ...target, action: 'read' as const };
	const exchange = async (input: ReplyCommandJson, tag?: string) => {
		const response = await client.send(input, tag).catch(() => null);
		const result = response && await readCommandBody(response, REPLY_RESPONSE_BYTES, readReplyResponse).catch(() => null);
		if (response && response.status >= 400 && response.status < 500 && result?.state === 'rejected') {
			const message = result.message.replace(/[\p{Cc}\p{Cf}]/gu, ' ');
			const hint = response.status === 412 ? saveHint + ' 요청 파일을 다시 읽고 변경을 확인하세요.'
				: response.status === 404 ? ' 요청자가 거두었을 수 있습니다. hub request list --all로 확인하세요.' : '';
			const cause = [404, 412].includes(response.status) ? moved : response.status === 422 ? unreadable : undefined;
			throw new Error(`요청이 거절됐습니다 (${response.status}). ${message}${hint}`, { cause });
		}
		const etag = response?.headers.get('etag');
		if (response?.status !== 200 || !result || !('head' in result) || !etag || !/^"[a-f0-9]{64}"$/.test(etag)) return null;
		const raw = 'request' in result ? result.request : await fromCommit(root, result.head, file, etag).catch(() => null);
		if (!raw && input.action === 'read') {
			throw new Error('커밋에서 긴 요청의 원문을 확인하지 못했습니다. ' + show + ' 명령으로 확인하세요.', { cause: unreadable });
		}
		if (!raw) return null;
		const parsed = ports.readRequest(file, raw);
		if (!parsed.ok) return null;
		return { state: result.state, head: result.head, request: parsed.value, etag, revision: etag.slice(1, -1) };
	};

	const current = await exchange(read);
	if (current?.state !== 'read') {
		throw new Error('요청 파일을 확인하지 못해 상태와 답을 보내지 않았습니다. 허브 서버와 작업 사본을 확인하세요.');
	}
	const { at, text, target: subject } = current.request;
	if (onlyOpen && current.request.status !== 'open') {
		throw new Error(current.request.status === 'done'
			? `이미 답한 요청이라 받지 않았습니다. hub request show ${id} 명령으로 답을 읽으세요.`
			: '이미 진행 중인 요청이라 받지 않았습니다. 이 에이전트가 받은 요청이면 이어서 고치고, 아니면 고치지 말고 요청자에게 알리세요.', { cause: moved });
	}
	if (!onlyOpen && !options.revision) throw latest('답하거나 다시 열려면 읽을 때 받은 요청 판이 필요합니다.', current, show);
	if (options.revision && options.revision !== current.revision) {
		throw latest('읽은 요청 판이 서버에 저장된 판과 다릅니다 (412).' + saveHint, current, show);
	}
	const expected = { id, at, text, target: subject, ...change };
	const unchanged = isDeepStrictEqual(current.request, expected);
	if (current.request.status === 'done' && !unchanged && !options.replace) {
		throw latest('기존 답을 바꾸거나 지우려면 확인한 뒤 --replace를 붙이세요.', current, show);
	}
	// 표준 출력은 JSON 한 건으로 남긴다. 서버에 쓰기를 보내기 전에 복구할 번호부터 내보낸다.
	if (onlyOpen) await new Promise<void>((resolve, reject) => {
		process.stderr.write(`받기 전 · ${show} · 도중에 끊기면 이 명령으로 확인하세요.\n`, (error) => error ? reject(error) : resolve());
	});
	const saved = await exchange(command, current.etag).catch(async (error: unknown) => {
		if (!onlyOpen && error instanceof Error && error.cause === moved) {
			const changed = await exchange(read).catch(() => null);
			if (changed?.state === 'read') throw latest(error.message, changed, show);
		}
		throw error;
	});
	// 답이 달라졌으면 커밋도 달라야 한다. 같은 답이면 새 커밋이 없지만, 그 사이의 다른 저장으로 HEAD는 달라질 수 있다.
	if (saved?.state !== 'saved' || (!unchanged && saved.head === current.head) ||
		(saved.etag === current.etag) !== unchanged || !isDeepStrictEqual(saved.request, expected)) {
		const hint = branch === 'main' ? '' : ' hub status로 실험 상태도 확인하세요.';
		throw new Error(`저장 결과를 확인하지 못했습니다. 재전송하지 말고 ${branch}의 ${file}와 HEAD를 확인하세요.${hint}`, { cause: unsure });
	}
	return { line: `${branch} · ${file} · ${change.status} · HEAD ${saved.head}`, request: saved.request, revision: saved.revision };
}
