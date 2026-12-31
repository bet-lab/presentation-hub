/** 전송 응답과 기기에서 확인한 실패 원인을 명령 출력으로 바꾼다. */
import { resolve } from 'node:path';
import { addExperimentMedia, type MediaClientPorts } from './experiment-media.server.ts';
import { mediaPending, unfinished } from './experiment-media-files.server.ts';
import { fieldCount } from './write-request.wire.ts';
import { commandCheckout, type CommandCheckout } from './command-checkout.server.ts';
import {
	readTransferCommand, readTransferCommandResponse,
	type TransferCommandJson, type TransferReportJson
} from './command-transfer.wire.ts';

type Send = (command: TransferCommandJson) => Promise<Response>;
export type PrepareMedia = MediaClientPorts['prepare'];

const clean = (text: string) => text.replace(/\p{Cc}/gu, ' ');
const retryMedia = '같은 파일로 hub media add를 다시 실행하세요.';
const uncertain = '전송 결과를 확인하지 못했습니다. 상태를 확인한 뒤 다시 실행하세요.';

// JSON.parse가 중복 키를 마지막 값으로 덮어쓴 응답을 성공으로 처리하지 않는다.
async function responseBody(response: Response) {
	if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) return null;
	try {
		const text = await response.text();
		const result = readTransferCommandResponse(JSON.parse(text));
		return result && fieldCount(text) === fieldCount(JSON.stringify(result)) ? result : null;
	} catch {
		return null;
	}
}

/** 같은 요청을 자동으로 반복하지 않는다. 응답을 잃은 push의 확인은 서버가 맡는다. */
async function request(send: Send, raw: TransferCommandJson) {
	const command = readTransferCommand(raw);
	if (!command) throw new Error('실험 정보 또는 매체 목록을 확인하세요.');
	const unknown = command.action.startsWith('media-') ? uncertain + ' ' + retryMedia : uncertain;
	const response = await send(command).catch(() => null);
	if (!response) throw new Error(unknown);
	const result = await responseBody(response);
	if (result && 'message' in result) {
		const message = clean(result.message);
		if (response.status >= 400 && response.status < 500 && result.state === 'rejected') {
			throw new Error(`전송 요청이 거절됐습니다 (${response.status}). ${message}`);
		}
		throw new Error(`${message} ${unknown}`);
	}
	if (response.status !== 200 || !result) throw new Error(`HTTP ${response.status}. ${unknown}`);
	return result;
}

const stages = {
	disabled: '원격 미설정', fetch: '원격 가져오기', download: '매체 받기', land: '라이브 반영',
	conflict: '충돌 실험 준비', upload: '매체 올리기', push: '커밋 올리기', share: '실험 공유',
	open: '실험 열기', delete: '실험 삭제', done: '완료'
};

function report(action: 'sync' | 'share', result: TransferReportJson): number {
	const { state, stage, head, remote, experiment, problem, retry } = result;
	const subject = action === 'sync' ? '라이브 동기화' : '실험 공유';
	if (state === 'disabled') throw new Error('허브에 원격 저장소가 설정되어 있지 않습니다.');
	if (state === 'synced') {
		console.log(`${subject} 완료 · ${experiment ?? 'main'} ${head}`);
		return 0;
	}
	const suffix = state === 'unpublished' ? '올리지 못함' : '멈춤';
	console.error(`${subject} ${suffix} · ${stages[stage]} (${problem})`);
	if (head) console.error(`기기 ${head}`);
	if (remote) console.error(`원격 ${remote}`);
	if (result.finalTheme) console.error('최종본 ' + result.finalTheme.id + '에 쓰인 테마 ' + result.finalTheme.theme + '를 찾을 수 없습니다.');
	if (problem === 'offline') console.error('매체 저장소 연결을 확인하세요.');
	if (problem === 'absent') console.error('원격 변경에 쓰인 매체가 아직 올라오지 않았습니다. 그 매체를 넣은 허브가 동기화하면 받을 수 있습니다.');
	if (problem === 'oversize') console.error('100 MiB를 넘어 GitHub로 보낼 수 없는 매체가 있습니다. 허브 서버 로그에서 어느 매체인지 확인하세요.');
	if (problem === 'requests') console.error('대상을 확인하지 못한 요청이 있습니다. 허브 서버 로그에 남은 요청 파일을 확인하세요.');
	if (problem === 'experiment') console.error('허브 서버 로그에 남은 까닭과 옮길 폴더를 확인하세요.');
	if (retry === 'land') {
		console.error(`충돌 실험을 여세요. hub try ${experiment}`);
		console.error('hub catchup으로 충돌을 푼 뒤 hub land로 반영하세요.');
	} else if (retry === 'recover') console.error('허브에서 중단된 쓰기를 복구한 뒤 동기화하세요.');
	else if (stage === 'land' && problem === 'prepare' && retry === 'next') {
		console.error('허브가 원격 변경 검사를 마치지 못했습니다. 다음 자동 동기화에서 다시 시도합니다.');
	} else if (stage === 'land' && problem === 'validation' && retry === 'manual') {
		console.error('원격 변경이 덱 검사 또는 빌드를 통과하지 못했습니다. 문제를 고친 뒤 hub sync를 다시 실행하세요.');
	} else if (retry === 'next') console.error('다음 동기화 때 다시 시도합니다.');
	else console.error(`원인을 해결한 뒤 hub ${action} 명령을 다시 실행하세요.`);
	return 1;
}

/** 명확한 입력 충돌은 그 원인만 알린다. 응답을 잃었거나 완료하지 않은 기록이 남으면 이어 갈 방법도 알린다. */
async function addMedia(here: CommandCheckout, files: string[], prepare: PrepareMedia, send: Send) {
	try {
		const result = await addExperimentMedia(here, files, {
			prepare,
			report: (line) => console.error(clean(line)),
			request: async (command) => {
				const reply = await request(send, command);
				if (command.action === 'media-finish') {
					if (reply.state === 'media-saved' && reply.commit.length === here.checkout.commit.length) return reply;
				} else if (reply.state === 'media-ready') return reply;
				throw new Error(uncertain);
			}
		});
		for (const item of result.added) console.log(`${item.ref}\t${item.type}\t${item.size}\t${clean(item.name)}`);
		console.log(`매체 저장 완료 · HEAD ${result.commit}`);
		return 0;
	} catch (cause) {
		const detail = cause instanceof Error ? clean(cause.message) : '매체 저장에 실패했습니다.';
		const pending = !detail.includes(retryMedia) && mediaPending(here) ? ' ' + unfinished(here) : '';
		throw new Error(detail + pending, { cause });
	}
}

export async function transfer(
	action: 'sync' | 'shared' | 'share' | 'media', files: string[], env: NodeJS.ProcessEnv, cwd: string,
	prepare: PrepareMedia | undefined, checkVersion: () => Promise<void>, send: Send
): Promise<number> {
	if (action === 'sync' || action === 'shared') {
		await checkVersion();
		const result = await request(send, { action });
		if (action === 'sync' && result.state === 'sync') return report(action, result.report);
		if (action === 'shared' && result.state === 'shared') {
			console.log(JSON.stringify({ experiments: result.experiments }));
			return 0;
		}
		throw new Error(uncertain);
	}
	const here = await commandCheckout(cwd, env).catch(() => null);
	if (!here || !readTransferCommand({ action: 'share', branch: here.branch, checkout: here.checkout })) {
		throw new Error('hub try로 받은 실험 작업 사본에서 실행하세요.');
	}
	await checkVersion();
	if (action === 'media') {
		if (!prepare) throw new Error('매체 추가 기능이 연결되지 않았습니다.');
		return addMedia(here, files.map((file) => resolve(cwd, file)), prepare, send);
	}
	const result = await request(send, { action, branch: here.branch, checkout: here.checkout });
	if (result.state !== 'share' || (result.report.experiment && result.report.experiment !== here.branch) ||
		(result.report.head && result.report.head.length !== here.checkout.commit.length)) throw new Error(uncertain);
	return report(action, result.report);
}
