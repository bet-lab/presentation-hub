// 두 운영체제의 업데이트 명령 전용. 마지막 확인의 결과를 서비스의 데이터 폴더(HUB_DATA_DIR)에 update.json 으로 남긴다. 허브의
// 「허브 정보」가 이 파일을 읽어 새 판이 있는지와 왜 아직 올리지 못했는지를 보인다. 까닭은 아래에 정한 낱말로만 적는다. 기기 경로나 오류
// 원문은 로그에만 남긴다. 읽는 쪽의 꼴은 src/slices/hub-shell/hub-update.wire.ts 다.
//   node update-status.mjs <데이터 폴더> <결과> [까닭] [받을 커밋]
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** current 는 받을 것이 없음, updated 는 이번에 올림, waiting 은 다음 회차에 다시 봄, failed 는 이 커밋으로는 못 올렸거나 사람이 고쳐야 함 */
const REASONS = {
	current: [null],
	updated: [null],
	// 쓰는 중, 쓰는 중인지 알지 못함, 방금 고침, 검사 중, 검사 실패, 검사 결과를 읽지 못함, Git 원격에 닿지 못함, 의존성을 받지 못함,
	// 사람이 내려 둠, 다른 설치가 도는 중, 끝내지 못해 다시 해 봄
	waiting: [
		'in-use', 'no-answer', 'editing', 'checks', 'checks-failed', 'checks-unread', 'offline', 'packages', 'stopped', 'busy', 'retry'
	],
	// 빌드하지 못함, 올렸다가 되돌림, Node 판이 다름, 체크아웃이 올릴 수 있는 상태가 아님, 기기의 설치 조건, 그 밖
	failed: ['build', 'rolled-back', 'node', 'checkout', 'install', 'unknown']
};

const behind = (result) => result === 'waiting' || result === 'failed';

function read(file) {
	try {
		return JSON.parse(readFileSync(file, 'utf8'));
	} catch {
		return null;
	}
}

/** toISOString() 이 내는 그대로의 시각인지. Date.parse 는 뒤에 붙은 괄호 속 글을 눈감아 주므로 그것만으로 가리지 않는다 */
const instant = (at) => typeof at === 'string' && Number.isFinite(Date.parse(at)) && new Date(at).toISOString() === at;

/**
 * target 은 받을 커밋이고, current 와 updated 에서는 올라가 있는 커밋이다. since 는 밀리기 시작한 때다. 받을 커밋이나 까닭이 바뀌어도 올릴
 * 때까지 이어 간다. `again` 은 앞서 올리지 못한 커밋을 다시 시도하지 않을 때 쓴다. 그 커밋이 왜 안 됐는지는 failure 에 적어 두어, 사이에
 * 원격에 닿지 못했거나 받을 커밋을 알기 전에 멈춘 회차가 끼어도 그대로 이어진다. 화면은 failure 를 읽지 않는다.
 */
export function recordUpdate(data, { result, reason = null, target = null }, now = new Date()) {
	const file = join(data, 'update.json');
	const previous = read(file);
	if (result === 'again') {
		const known = previous?.failure?.target === target && REASONS.failed.includes(previous.failure.reason);
		[result, reason] = ['failed', known ? previous.failure.reason : 'unknown'];
	}
	if (!REASONS[result]?.includes(reason)) throw new Error(`모르는 업데이트 결과: ${result} ${reason}`);
	const checkedAt = now.toISOString();
	const since = behind(result) ? (behind(previous?.result) && instant(previous.since) ? previous.since : checkedAt) : null;
	const failure = result === 'failed' && target !== null ? { target, reason } : behind(result) ? previous?.failure : undefined;
	const draft = `${file}.${process.pid}`;
	mkdirSync(data, { recursive: true });
	try {
		writeFileSync(draft, JSON.stringify({ checkedAt, target, result, reason, since, failure }) + '\n');
		renameSync(draft, file);
	} finally {
		rmSync(draft, { force: true });
	}
}

/** 스스로 하는 업데이트를 끄면 앞 결과도 치운다. 남기면 하루 뒤부터 확인이 멈췄다고 보인다 */
export const forgetUpdate = (data) => rmSync(join(data, 'update.json'), { force: true });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const [data, result, reason, target] = process.argv.slice(2);
	try {
		recordUpdate(data, { result, reason: reason || null, target: target || null });
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
