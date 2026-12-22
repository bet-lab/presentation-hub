import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { commandCheckout } from './command-checkout.server.ts';
import {
	DROP_RESPONSE_BYTES, dropRef, readDropCommand, readDropCommandResponse,
	type DropCommandJson, type DropCommandResponseJson
} from './command-drop.wire.ts';
import { readCommandBody } from './command-response.server.ts';

type Send = (command: DropCommandJson) => Promise<Response>;
type Client = { checkVersion: () => Promise<void>; send: Send; hub: string };
type Preview = Extract<DropCommandResponseJson, { state: 'preview' }>;
type Archive = Extract<DropCommandResponseJson, { state: 'dropped' }>['archive'];
type Options = { preview?: boolean; confirm?: string; 'delete-remote'?: string };

const uncertain = '실행 결과를 확인하지 못했습니다. 다른 폴더에서 hub restore로 보관 목록을 확인하세요.';
const changed = '확인한 실험 상태가 다릅니다. hub drop --preview로 다시 확인하세요.';

async function request(send: Send, command: DropCommandJson) {
	const response = await send(command).catch(() => null);
	const result = response && await readCommandBody(response, DROP_RESPONSE_BYTES, readDropCommandResponse).catch(() => null);
	if (!response || !result) throw new Error(uncertain);
	if ('message' in result) {
		const message = result.message.replace(/[\p{Cc}\p{Cf}]/gu, ' ');
		if (response.status >= 400 && response.status < 500 && result.state === 'rejected') {
			throw new Error(`요청이 거절됐습니다. ${message}`);
		}
		throw new Error(`${message} ${uncertain}`);
	}
	if (response.status !== 200) throw new Error(uncertain);
	return result;
}

function printArchive(archive: Archive, hub: string) {
	console.log(`${archive.name} · ${new Date(archive.archivedAt).toISOString()} · 보관 커밋 ${archive.commit}`);
	console.log(`${hub} restore ${archive.ref} ${archive.commit}`);
}

export async function restore(
	ref: string | undefined, commit: string | undefined, { checkVersion, send, hub }: Client
) {
	const command = readDropCommand(ref === undefined ? { action: 'archives' } : { action: 'restore', ref, commit });
	if (!command) throw new Error('hub restore로 보관 목록을 읽고 보관 ref와 전체 커밋 ID를 함께 지정하세요.');
	await checkVersion();
	const result = await request(send, command);
	if (command.action === 'archives' && result.state === 'archives') {
		if (!result.archives.length) console.log('보관한 실험이 없습니다.');
		for (const item of result.archives) printArchive(item, hub);
		return 0;
	}
	if (command.action !== 'restore' || result.state !== 'restored' || result.name !== dropRef(command.ref)?.name ||
		result.commit !== command.commit) throw new Error(uncertain);
	console.log(`실험 복원 완료 · ${result.name} ${result.commit}`);
	console.log(`파일로 편집하려면 ${hub} try ${result.name} 명령으로 작업 사본을 받으세요.`);
	console.log('의존성 설치나 빌드 오류는 받은 작업 사본에서 hub status로 확인하세요.');
	return 0;
}

function show({ preview, remote }: Preview, hub: string, confirmed: boolean) {
	const { name, owner, commit, live, dirty, changes, unlanded, token } = preview;
	console.log(`실험 ${name} · 쓰는 주체 ${owner === 'files' ? '파일 편집자' : '허브'}`);
	console.log(`실험 커밋 ${commit} · 라이브 ${live}`);
	console.log(`미반영 커밋 ${unlanded}개 · 미저장 변경 ${dirty ? changes.length + '개' : '없음'}`);
	for (const path of changes) console.log('  ' + JSON.stringify(path).replace(/\p{Cf}/gu, '�'));
	console.log('쓰기를 모두 마쳤는지 확인하세요. 이미 열려 있는 파일에 쓰면 마지막 수정이 사라질 수 있습니다.');
	console.log('Git이 무시하는 파일을 제외한 변경을 보관하고 로컬 작업 사본과 브랜치를 지웁니다.');
	console.log('보관 기한 안에 hub restore로 보관 목록과 복원 명령을 볼 수 있습니다.');
	if (confirmed) return;
	console.log(`로컬만 버리기 · ${hub} drop ${name} --confirm ${token}`);
	if (remote) console.log(`공유 브랜치도 삭제 · ${hub} drop ${name} --confirm ${token} --delete-remote ${remote}`);
	else console.log('추적 중인 공유 브랜치가 없습니다.');
}

async function confirmLocal(name: string) {
	if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
	const lines = createInterface({ input: process.stdin, output: process.stdout });
	try {
		process.stdout.write(`로컬만 버리려면 실험 이름 ${name}을 입력하세요. 취소하려면 Enter를 누르세요. `);
		for await (const line of lines) return line === name;
		return false;
	} finally {
		lines.close();
	}
}

export async function drop(
	name: string | undefined, options: Options, env: NodeJS.ProcessEnv, cwd: string,
	{ checkVersion, send, hub }: Client
) {
	const here = await commandCheckout(cwd, env).catch(() => null);
	const target = name ?? here?.branch;
	const local = here && here.branch === target ? here : null;
	const preview = readDropCommand({ action: 'preview', name: target, checkout: local?.checkout ?? null });
	if (!preview || preview.action !== 'preview') throw new Error('실험 작업 사본에서 실행하거나 관리 실험 이름을 지정하세요.');
	const remote = options['delete-remote'] ?? null;
	const token = options.confirm;
	if (token !== undefined && !readDropCommand({ ...preview, action: 'drop', token, remote })) {
		throw new Error('확인 토큰과 원격 커밋 ID는 미리보기에 표시된 전체 값을 사용하세요.');
	}
	await checkVersion();
	const result = await request(send, preview);
	if (result.state !== 'preview' || result.preview.name !== preview.name ||
		(local && (result.preview.commit !== local.checkout.commit || result.preview.owner !== 'files'))) throw new Error(changed);
	show(result, hub, token !== undefined);
	if (options.preview) return 0;
	if (token === undefined) {
		if (!await confirmLocal(preview.name)) throw new Error('버리기를 취소했습니다. 비대화식 실행에는 --confirm <토큰>이 필요합니다.');
	} else if (token !== result.preview.token) throw new Error(changed);
	if (remote && remote !== result.remote) throw new Error('공유 브랜치 커밋이 다릅니다. 다시 확인하세요.');
	if (local) {
		const current = await commandCheckout(cwd, env).catch(() => null);
		if (!current || current.root !== local.root || current.gitDir !== local.gitDir || current.branch !== local.branch ||
			current.checkout.repository !== local.checkout.repository || current.checkout.commit !== local.checkout.commit) {
			throw new Error(changed);
		}
		// 이동할 폴더를 CLI가 붙들지 않는다. 호출한 셸의 위치는 바꿀 수 없다.
		process.chdir(dirname(local.root));
		console.log('현재 작업 사본이 이동합니다. 이 명령이 끝나면 셸도 다른 폴더로 옮기세요.');
	}
	const saved = await request(send, { ...preview, action: 'drop', token: result.preview.token, remote });
	if (saved.state !== 'dropped' || saved.archive.name !== preview.name ||
		saved.archive.commit.length !== result.preview.commit.length || (remote === null) !== (saved.remote === 'kept')) throw new Error(uncertain);
	console.log('로컬 실험을 보관했습니다.');
	printArchive(saved.archive, hub);
	if (saved.remote === 'failed') throw new Error('공유 브랜치 삭제를 확인하지 못했습니다. hub sync 후 hub shared로 확인하세요.');
	if (saved.remote === 'deleted') console.log(`공유 브랜치 삭제 완료 · ${preview.name} ${remote}`);
	else console.log('공유 브랜치 삭제를 요청하지 않았습니다.');
	return 0;
}
