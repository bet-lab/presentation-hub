/** 발표자용 노트 요청의 두 입구. 편집권과 덱 판은 공동 요청과 같은 허브 쓰기 큐에서 확인한다. */
import * as v from 'valibot';
import { editorAccount, type EditorAccount } from '../../platform/editor-account.server.ts';
import { forwarded } from '../../platform/editor.server.ts';
import { commandRepositoryId } from './command-checkout.server.ts';
import { NOTE_COMMAND_BYTES, parseNoteRequestCommand, type NoteRequestCommand } from './command-note.wire.ts';
import { localCommand } from './experiment-request.server.ts';
import { validWorkspace } from './library.wire.ts';
import { agentNote, NoteInput, presenterNotes, type NoteAction } from './note-request-action.server.ts';
import { openNotes, type NoteQueue } from './note-request-store.server.ts';
import { screenAt, visible, type NoteDeck } from './note-request-target.server.ts';
import type { DeckSavePorts, ReviewPorts } from './ports.ts';
import { readOnly, type ResourceAccess } from './resource-access.server.ts';
import type { WriteTransaction } from './transaction.server.ts';
import { checkOrigin, decode, fileTag, invalid, jsonHeaders, limitedBody, refused } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

/** 데이터 경로는 서버 시작 때만 설정한다. now는 삭제 취소 기한을 잰다. */
export type NoteSettings = { dataDir: string; now?: () => number };
/** 허브의 편집권 검사를 마친 뒤 받은 한 작업 공간의 읽기 권한이다. */
type Site = { writer: WriterCheckout; head: string; tx: Pick<WriteTransaction, 'read'> };
/** 주소를 해석한 덱과 작업 공간이다. */
type Target = { id: string; name?: string };
/** 파일 읽기와 승인 모두 저장 때 쓰는 공개 판독기를 통한다. */
type Ports = {
	idIssue?: DeckSavePorts['idIssue']; deck?: ReviewPorts['presentation']; scenes?: DeckSavePorts['noteScenes'];
	settings?: NoteSettings; separate(): boolean;
};

/** 프록시가 주소나 일부 헤더만 넘긴 경우 같은 기기의 직접 접속으로 보지 않는다. */
function viaProxy(headers: Headers) {
	return forwarded(headers) || headers.has('x-real-ip') || headers.has('via') ||
		Array.from(headers.keys()).some((header) => header.startsWith('x-forwarded-') || header.startsWith('tailscale-'));
}

/** ADR-0037의 루프백 수신과 Serve를 전제로 한다. 전달 헤더가 부분적으로만 오면 로컬로 간주하지 않는다. */
function viewer(request: Request, localOrigin: string | undefined, writer: WriterCheckout): EditorAccount | null {
	const { headers } = request;
	const url = new URL(request.url);
	if (!localOrigin || (headers.has('host') && headers.get('host') !== url.host) ||
		(headers.has('sec-fetch-site') && headers.get('sec-fetch-site') !== 'same-origin') ||
		(headers.has('sec-fetch-dest') && headers.get('sec-fetch-dest') !== 'empty') ||
		(headers.has('origin') && checkOrigin(request, localOrigin))) return null;
	if (!viaProxy(headers)) return url.host === new URL(localOrigin).host ? { id: 'local', name: '로컬 작성' } : null;
	if (url.protocol !== 'https:' || !url.hostname.endsWith('.ts.net') || headers.has('forwarded') ||
		(headers.has('x-forwarded-proto') && headers.get('x-forwarded-proto') !== 'https') ||
		(headers.has('x-forwarded-host') && headers.get('x-forwarded-host') !== url.host)) return null;
	return editorAccount(headers, writer.commonDir);
}

/** 허브가 확인한 체크아웃과 일치하는 명령 또는 확인한 계정의 동작 하나만 실행할 수 있다. */
function authorize(
	request: Request, localOrigin: string | undefined, writer: WriterCheckout, input: NoteAction | NoteRequestCommand | null
): ((queue: NoteQueue, current: NoteDeck, now: number) => Response) | null {
	if (input && 'repository' in input) {
		if (viaProxy(request.headers) || input.root !== writer.root || input.branch !== writer.branch ||
			input.repository !== commandRepositoryId(writer.commonDir)) return null;
		return (queue, current) => agentNote(queue, current, input);
	}
	const owner = viewer(request, localOrigin, writer);
	return owner && ((queue, current, now) => presenterNotes(queue, current, owner, input, now));
}

/** 같은 출처의 제한된 JSON을 큐 밖에서 읽는다. */
async function change(request: Request, localOrigin?: string): Promise<NoteAction | Response> {
	const problem = jsonHeaders(request, localOrigin);
	if (problem) return problem;
	const body = await limitedBody(request, NOTE_COMMAND_BYTES);
	if (body instanceof Response) return body;
	const text = decode(body);
	if (text && uniqueLibraryFields(text)) {
		const parsed = v.safeParse(NoteInput, JSON.parse(text));
		if (parsed.success) return parsed.output;
	}
	return refused(400, '노트 요청의 형식과 칸을 확인해 주세요.');
}

/** GET도 쓰기 가능한 커밋을 다시 확인한다. 권한이 없거나 파일 편집자에게 넘긴 곳에서는 목록도 주지 않는다. */
export function createNoteRequests(access: ResourceAccess, ports: Ports) {
	/** 이 차례의 덱 판, 브라우저 작성자 또는 로컬 명령을 확인한 뒤에만 비공개 자료를 연다. */
	async function run(request: Request, { id, name }: Target, input: NoteAction | NoteRequestCommand | null) {
		const { idIssue, deck, settings } = ports;
		if (!settings || !idIssue || !deck) return readOnly();
		if (!validWorkspace(name) || idIssue(id)) return refused(404, '덱을 찾지 못했습니다.');
		const path = 'decks/' + id + '/deck.json';
		/** tx의 읽기만 사용한다. 에이전트는 이 경로에서 덱을 고치거나 커밋할 수 없다. */
		const process = async (site: Site) => {
			const permitted = authorize(request, access.localOrigin, site.writer, input);
			if (!permitted || !ports.separate()) return readOnly();
			const { bytes } = await site.tx.read(path, site.head);
			if (!bytes) return refused(404, '덱을 찾지 못했습니다.');
			if (bytes.length > 512 * 1024) return refused(413, '덱 크기가 저장 한도를 넘었습니다.');
			const text = decode(bytes);
			const params = new URL(request.url).searchParams;
			const value = text && uniqueLibraryFields(text) && deck(text, id, params.get('run') ?? undefined, params.get('order') ?? undefined);
			if (!value) return invalid();
			const scenes = ports.scenes ? await (name ? ports.scenes.workspace(name) : ports.scenes.live()) : undefined;
			const current = { deck: value, tag: fileTag(bytes), screens: value.segments.map((row) => screenAt(row, scenes)) };
			const now = settings.now?.() ?? Date.now();
			const queue = openNotes(settings.dataDir, site.writer, id, current.tag, now, (row) => visible(row, current).stale);
			return permitted(queue, current, now);
		};
		// resource를 생략해 쓰기와 나란히 읽는 빠른 경로를 타지 않는다.
		if (!input || input.action === 'show' || input.action === 'peek') return access.read(request, name, {
			kind: 'note-requests', readOnly: async () => readOnly(),
			committed: async (site, state) => state.writable ? process(site) : readOnly()
		});
		return access.write(name, ['note-requests'], process);
	}
	/** 요청자는 서버가 정하며, 화면에서 받은 태그로 최초 판을 고정한다. */
	async function noteRequests(request: Request, target: Target) {
		if (request.method === 'GET' || request.method === 'HEAD') return run(request, target, null);
		if (request.method !== 'POST') return refused(405, '허용하지 않는 요청입니다.');
		const input = await change(request, access.localOrigin);
		return input instanceof Response ? input : run(request, target, input);
	}
	/** 명령 판과 로컬 출처를 확인한 뒤에만 관리 실험 또는 라이브 한 곳을 고른다. */
	async function noteCommand(request: Request) {
		const command = await localCommand(request, access.localOrigin, parseNoteRequestCommand, NOTE_COMMAND_BYTES);
		if (command instanceof Response) return command;
		return run(request, { id: command.deck, name: command.branch === 'main' ? undefined : command.branch }, command);
	}
	return { noteRequests, noteCommand };
}
