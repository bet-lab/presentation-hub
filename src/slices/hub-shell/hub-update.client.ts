import { readHubUpdate, type HubUpdateJson } from './hub-update.wire.ts';
import type { HubBuildJson } from './hub-build.wire.ts';

const DAY = 24 * 60 * 60_000;

/** 스스로 업데이트하지 않는 허브의 답은 null 이다. 답을 듣지 못한 undefined 와 가려야 끈 뒤에 앞 결과를 치운다 */
export async function readServerUpdate(url: string, request = fetch): Promise<HubUpdateJson | null | undefined> {
	try {
		const response = await request(url, { cache: 'no-store' });
		return response.ok ? readHubUpdate(await response.json()) : undefined;
	} catch {
		return undefined;
	}
}

type Reason = Extract<HubUpdateJson, { reason: string }>['reason'];
const REASONS: Record<Reason, string> = {
	'in-use': '허브를 쓰는 중이라 미뤘습니다. 쓰지 않을 때 업데이트합니다.',
	'no-answer': '허브를 쓰는 중인지 확인하지 못해 미뤘습니다. 다음 확인 때 다시 시도합니다.',
	editing: '내용을 방금 고쳐서 미뤘습니다. 다음 확인 때 다시 시도합니다.',
	checks: '새 버전의 검사가 끝나기를 기다리고 있습니다.',
	'checks-failed': '새 버전이 검사를 통과하지 못했습니다. 검사를 통과한 버전이 나오면 업데이트합니다.',
	'checks-unread': '새 버전의 검사 결과를 GitHub에서 읽지 못했습니다. 다음 확인 때 다시 시도합니다.',
	offline: 'Git 원격에 연결하지 못했습니다. 다음 확인 때 다시 시도합니다.',
	packages: '새 버전에 필요한 패키지를 내려받지 못했습니다. 다음 확인 때 다시 시도합니다.',
	stopped: '허브 서비스를 꺼 두어 업데이트하지 않았습니다.',
	busy: '다른 설치가 실행 중이라 미뤘습니다. 다음 확인 때 다시 시도합니다.',
	retry: '업데이트를 끝내지 못했습니다. 다음 확인 때 다시 시도합니다.',
	build: '새 버전을 빌드하지 못해 지금 버전으로 계속 실행합니다. 다음 버전이 나오면 다시 시도합니다. 계속 실패하면 허브 관리자에게 알려 주세요.',
	'rolled-back': '새 버전이 제대로 실행되지 않아 이전 버전으로 되돌렸습니다. 다음 버전이 나오면 다시 시도합니다. 계속 실패하면 허브 관리자에게 알려 주세요.',
	node: '새 버전에 필요한 Node.js가 설치되어 있지 않습니다. 설치한 뒤 허브를 다시 설치하세요.',
	checkout: '허브 폴더가 업데이트할 수 있는 상태가 아닙니다. 업데이트 로그에서 까닭을 확인하세요.',
	install: '이 기기의 설치 조건이 맞지 않습니다. 업데이트 로그에서 까닭을 확인하세요.',
	unknown: '업데이트하지 못했습니다. 업데이트 로그에서 까닭을 확인하세요.'
};
const MOVED = '마지막 확인 뒤에 허브의 버전이 바뀌었습니다. 다음 확인 때 최신 버전인지 다시 봅니다.';
const STALE = '업데이트를 확인하는 명령이 하루 넘게 실행되지 않았습니다. 이 기기의 자동 업데이트를 확인하세요.';

/** 머리줄에 띄울 말. problem 은 사람이 손대야 할 수 있는 것이고, news 는 새로고침하거나 기다리면 되는 것이다 */
export type HubNotice = { text: string; tone: 'news' | 'problem' };
const FAILED: HubNotice = { text: '업데이트 실패', tone: 'problem' };
const STOPPED: HubNotice = { text: '업데이트 확인 멈춤', tone: 'problem' };
const LATE: HubNotice = { text: '업데이트 지연', tone: 'news' };

/** label 은 허브 정보에 적을 지금 상태, detail 은 까닭과 할 일이다. 하루를 넘기지 않은 미룸에는 alert 가 없다 */
type UpdateState = { label: string; detail: string | null; alert: HubNotice | null };

/**
 * 사람이 손으로 새 판을 설치했으면 기록보다 도는 판이 맞다. 올렸다는 기록의 커밋이 도는 판과 다르면 최신인지 모르는 것이다.
 * 하루를 넘기지 않은 미룸은 정상이라 머리줄에 알리지 않는다. 아무도 쓰지 않는 밤에 올라가기 때문이다.
 */
export function updateState(update: HubUpdateJson, running: HubBuildJson | null, now: number): UpdateState {
	const stale = now - Date.parse(update.checkedAt) > DAY;
	const same = update.target !== null && update.target === running?.revision;
	if (same || !('reason' in update)) {
		const moved = !same && update.target !== null && !!running?.revision;
		const alert = stale ? STOPPED : null;
		return { label: moved ? '확인하지 못함' : '최신 버전', detail: stale ? STALE : moved ? MOVED : null, alert };
	}
	const label = update.target === null ? '확인하지 못함' : `새 버전 ${update.target.slice(0, 9)}`;
	if (update.result === 'failed') return { label, detail: REASONS[update.reason], alert: FAILED };
	if (stale) return { label, detail: STALE, alert: STOPPED };
	return { label, detail: REASONS[update.reason], alert: now - Date.parse(update.since) > DAY ? LATE : null };
}
