/** 같은 기기의 허브에 발표자 노트 요청을 묻고 제안만 남긴다. 공동 요청 파일과 덱을 읽거나 쓰지 않는다. */
import { setTimeout as sleep } from 'node:timers/promises';
import * as v from 'valibot';
import { requestCheckout } from './command-checkout.server.ts';
import { validDeckId } from './command-experiment.wire.ts';
import { cell, line, readOptions, usage } from './command-line.server.ts';
import {
	NOTE_COMMAND_BYTES, NOTE_RESPONSE_BYTES, NoteIdSchema, NoteProposalSchema, readNoteResponse,
	parseNoteRequestCommand, type NoteRequest, type NoteRequestCommand
} from './command-note.wire.ts';
import { stdinReply } from './command-reply.server.ts';
import { readCommandBody } from './command-response.server.ts';
import { fieldCount } from './write-request.wire.ts';

export const NOTE_USAGE = [
	'  hub request wait --notes --deck <덱> [--id <요청 id>] [--take] [--timeout <분>] [--json]',
	'  hub request show <요청 id> --notes --deck <덱> [--json]',
	'  hub request reply <덱> <요청 id> --notes --revision <받은 요청 판> --stdin'
].join('\n');
const HELP = [
	NOTE_USAGE,
	'  --take로 대기 중인 요청 하나를 받습니다. 시간은 1~60분, 기본 9분입니다.',
	'  답은 JSON으로 고친 이유(reason)와 교체할 글(note) 또는 바꿀 화면 칸(props)을 보냅니다. 덱은 발표자가 확인 후 저장합니다.',
	'  변경 없이 답하거나 질문할 때는 reason과 outcome(unchanged 또는 question)을 보냅니다.',
	'  앞뒤 슬라이드와 연결되는 부분은 context.before, context.after에 적을 수 있습니다.'
].join('\n');

/** 각 동작에 허용한 옵션만 받는다. 요청 글과 답은 명령줄 인자가 될 수 없다. */
export function noteOptions(name: string, args: string[]) {
	const common = { notes: { type: 'boolean' } } as const;
	const readOnly = { ...common, deck: { type: 'string' }, json: { type: 'boolean' } } as const;
	if (name === 'reply') {
		const read = readOptions(args, { ...common, revision: { type: 'string' }, stdin: { type: 'boolean' } });
		if (!read?.values.notes || read.positionals.length !== 2) return null;
		const [deck, id] = read.positionals;
		const { revision, server, stdin } = read.values;
		if (!validDeckId(deck) || !v.is(NoteIdSchema, id) || !stdin || !revision ||
			!(/^[1-9]\d*$/.test(revision) && Number.isSafeInteger(Number(revision)))) return null;
		return { deck, server, json: false, minutes: 0, action: 'reply' as const, id, revision: Number(revision) };
	}
	if (name === 'show') {
		const read = readOptions(args, readOnly);
		const [id] = read?.positionals ?? [];
		const { notes, deck, json, server } = read?.values ?? {};
		if (!notes || !deck || !validDeckId(deck) || read?.positionals.length !== 1 || !v.is(NoteIdSchema, id)) return null;
		return { deck, server, json, minutes: 0, action: 'show' as const, id };
	}
	if (name !== 'wait') return null;
	const read = readOptions(args, { ...readOnly, take: { type: 'boolean' }, timeout: { type: 'string' }, id: { type: 'string' } });
	const { notes, deck, json, server, take, timeout = '9', id } = read?.values ?? {};
	const minutes = /^\d{1,2}$/.test(timeout) ? Number(timeout) : 0;
	if (!notes || !deck || !validDeckId(deck) || read?.positionals.length || minutes < 1 || minutes > 60 ||
		(id !== undefined && !v.is(NoteIdSchema, id))) return null;
	return { deck, server, json, minutes, action: take ? 'take' as const : 'peek' as const, id };
}

/** 표준 입력의 형식 오류·중복 키는 답 원문을 노출하지 않고 거절한다. */
export function noteProposal(text: string) {
	try {
		const raw: unknown = JSON.parse(text);
		const proposal = v.safeParse(NoteProposalSchema, raw);
		return proposal.success && fieldCount(text) === fieldCount(JSON.stringify(raw)) ? proposal.output : null;
	} catch {
		return null;
	}
}

/** 명령 판과 루프백 주소를 확인한 뒤 하나의 요청 경로에만 보낸다. */
type Send = (command: NoteRequestCommand) => Promise<Response>;

/** 응답을 잃었거나 엉뚱한 요청·상태를 받았으면 같은 명령을 다시 보내지 않는다. */
async function exchange(send: Send, command: NoteRequestCommand) {
	const response = await send(command).catch(() => null);
	const result = response && await readCommandBody(response, NOTE_RESPONSE_BYTES, readNoteResponse).catch(() => null);
	if (response && response.status >= 400 && response.status < 500 && result && 'message' in result) {
		throw new Error(`노트 요청이 거절됐습니다 (${response.status}). ${cell(result.message)}`);
	}
	if (response?.status === 200 && result && 'item' in result) {
		const { item } = result;
		if (!item && !command.id && (command.action === 'peek' || command.action === 'take')) return null;
		if (item && (!command.id || command.id === item.id) &&
			(command.action === 'show' || (command.action === 'peek' && item.state === 'pending') ||
				(command.action === 'take' && item.state === 'doing' && !item.stale) ||
				(command.action === 'reply' && item.state === 'reply' && item.proposal))) return item;
	}
	throw new Error('노트 요청의 결과를 확인하지 못했습니다. 다시 보내기 전에 발표자 보기에서 상태를 확인하세요.');
}

const scopes = { both: '노트와 필요한 화면 수정', note: '노트만', screen: '노트에 맞춰 화면만' };

/** 사람이 보는 결과에는 선택한 글과 비교할 원문, 다음 동작을 적는다. 제어 문자가 든 원문은 한 줄로 가둔다. */
export function describeNote(item: NoteRequest, deck: string, hub: string, taken: boolean) {
	const { id, revision, state, segment, beat, field, source, start, end, prompt, proposal, parent, stale, scope, props } = item;
	const selection = start === end ? null : source.slice(start, end);
	const lines = [
		line(id, state, `요청 판 ${revision}`, deck, `${segment + 1}번`, item.title, beat ? `멈춤점 ${beat}` : '도착', field),
		line('범위', scopes[scope]), line('요청', prompt),
		line('선택', selection === null ? '없음' : `[${start}, ${end}) ${JSON.stringify(selection)}`),
		line('노트 원문', JSON.stringify(source)), line('화면 칸', JSON.stringify(props))
	];
	if (parent) lines.push(line('이전 요청', `${hub} request show ${parent} --notes --deck ${deck}`));
	if (proposal) lines.push(line('제안', JSON.stringify(proposal)));
	if (item.applied) lines.push(line('반영', item.applied));
	if (stale) lines.push('덱이 바뀌었습니다. 답하지 말고 발표자에게 최신 판에서 다시 요청하도록 알리세요.');
	else if (taken) {
		lines.push(
			`decks/${deck}/deck.json의 앞뒤 슬라이드와 같은 폴더의 record.md가 있으면 읽으세요. 덱은 고치지 마세요.`,
			`JSON으로 고친 이유(reason)와 허용된 변경만 제안하세요. note는 ${selection === null ? '노트 전체' : '선택한 글'}를 교체하고 props는 기존 글자 칸만 바꿉니다.`,
			'앞뒤 장의 맥락은 context.before, context.after에 적을 수 있습니다. 수정이 없으면 reason과 outcome(unchanged 또는 question)을 보내세요.',
			`${hub} request reply ${deck} ${id} --notes --revision ${revision} --stdin`
		);
	} else if (state === 'pending') lines.push(`${hub} request wait --notes --deck ${deck} --take --id ${id}`);
	return { lines, request: { ...item, deck, selection } };
}

/** 공개 요청과 섞이지 않도록 --notes로 구분한 뒤에만 부른다. 기다림은 대기열이 비어 있을 때만 반복한다. */
export async function noteCommand(
	name: string, args: string[], cwd: string, env: NodeJS.ProcessEnv,
	connect: (raw?: string) => Promise<{ hub: string; send: Send }>
) {
	if (args.includes('--help') || args.includes('-h')) return usage(HELP, true);
	const options = noteOptions(name, args);
	if (!options) return usage(HELP);
	const { deck, action, id, json, minutes } = options;
	const here = await requestCheckout(cwd, env).catch(() => null);
	if (!here) throw new Error('발표한 라이브나 허브가 편집하는 실험의 작업 사본에서 실행하세요.');
	const { root, branch, checkout: { repository } } = here;
	const target = { root, branch, repository, deck, action, id };
	const command = parseNoteRequestCommand(action === 'reply'
		? { ...target, revision: options.revision, proposal: noteProposal(await stdinReply()) } : target);
	if (!command) throw new Error('작업 사본과 답 JSON을 확인하세요. reason과 함께 변경(note 또는 props)이나 outcome을 적으세요.');
	if (Buffer.byteLength(JSON.stringify(command)) > NOTE_COMMAND_BYTES) throw new Error('명령 본문은 64 KiB 이하여야 합니다.');
	const { hub, send } = await connect(options.server);
	const until = Date.now() + minutes * 60_000;
	do {
		const item = await exchange(send, command);
		if (item) {
			if (action === 'reply') console.log(line(item.proposal?.outcome ? '답변을 보냈습니다.' :
				'노트 제안을 보냈습니다. 발표자가 확인 후 반영합니다.', deck, item.id));
			else {
				const taken = action === 'take';
				const { lines, request } = describeNote(item, deck, hub, taken);
				if (json) console.log(JSON.stringify(action === 'show' ? request : { request, taken }));
				else for (const text of lines) console.log(text);
			}
			return 0;
		}
		await sleep(1500);
	} while (Date.now() < until);
	console.log(json ? JSON.stringify({ request: null, taken: false }) : `${minutes}분 동안 새 노트 요청이 없었습니다.`);
	return 0;
}
