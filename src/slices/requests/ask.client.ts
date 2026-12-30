/** 요청은 허브가 에이전트에게 보내지 않는다. 사람이 대화에 붙여 넣을 말을 만든다. 읽는 명령은 skills/replying-to-requests 와 같다. */
import { groupName, placeName } from './place.client.ts';
import type { RequestRow } from './request.client.ts';
import { latestAsk } from './request.wire.ts';
import { eventsUrl, requestsUrl } from './response.client.ts';

const MOST = 10;
const LONGEST = 80;

/** 이 작업 공간에서 아직 시작하지 않은 요청이다. 읽을 수 없는 파일은 무엇을 부탁했는지 알 수 없어 뺀다. */
export const openRequests = (rows: readonly RequestRow[], workspace: string | null) =>
	rows.filter((row) => row.workspace === workspace && row.id !== null && row.request?.status === 'open');

/** hub request list 와 같이, 다시 연 요청은 더 필요한 점의 첫 줄이다. */
function firstLine(text: string) {
	const line = (latestAsk(text) ?? text).split(/\r?\n/).map((part) => part.trim()).find(Boolean) ?? '';
	const letters = Array.from(line);
	return letters.length > LONGEST ? letters.slice(0, LONGEST).join('') + '…' : line;
}

/** 먼저 남긴 요청부터 적는다. 같은 id가 다른 덱에도 있을 수 있어 덱을 함께 준다. */
export function askText(workspace: string | null, open: readonly RequestRow[]) {
	const rows = [...open].sort((a, b) => Date.parse(a.request?.at ?? '') - Date.parse(b.request?.at ?? ''));
	const rest = rows.length - MOST;
	return [
		`${workspace === null ? '라이브' : '실험 ' + workspace}의 열린 요청 ${rows.length}개를 처리하고, 요청마다 hub request reply 명령으로 답을 남겨 주세요.`,
		...rows.slice(0, MOST).flatMap((row, index) => [
			`${index + 1}. ${groupName(row)} · ${placeName(row)}: ${firstLine(row.request?.text ?? '')}`,
			`   hub request show ${row.id}${row.deck === null ? '' : ' --deck ' + row.deck}`
		]),
		...(rest > 0 ? [`나머지 ${rest}개는 hub request list 명령으로 봅니다.`] : []),
		`요청은 ${workspace === null ? '내용 저장소의 라이브 폴더에서' : `hub try ${workspace} 명령으로 받은 폴더에서`} 읽고 답합니다. 고친 뒤에는 라이브에 합치기 전에 확인할 화면 주소를 알려 주세요.`
	].join('\n');
}

/** 이 덱의 요청을 기다렸다가 받는 대로 고칠 에이전트에게 처음 한 번 줄 말이다. */
function waitText(deck: string, workspace: string | null) {
	return [
		'발표 화면에서 남기는 수정 요청을 이어서 처리해 주세요. 제가 그만하라고 할 때까지 되풀이합니다.',
		`1. hub request wait --deck ${deck} --take 명령으로 다음 요청을 기다립니다. 요청이 오면 내용을 보이고 끝납니다. 요청 없이 9분이 지나면 다시 실행합니다. 조회와 저장에 여유를 둘 수 없으면 --timeout을 실행 제한보다 충분히 짧게 정합니다. 받다가 끊기면 ‘받기 전’에 나온 hub request show 명령으로 상태부터 확인합니다. 열림이면 hub request reply ${deck} <요청 id> --status doing 명령으로 그 요청을 받습니다. 진행 중이면 자신이 받았는지 확인하고, 불확실하면 고치지 말고 알려 주세요.`,
		'2. 요청대로 고치고 화면에서 확인합니다.',
		`3. hub request reply ${deck} <요청 id> --revision <받은 요청 판> --reply '바꾼 것' 명령으로 답하고, 다시 1번부터 합니다.`,
		workspace === null
			? [
				'명령은 내용 저장소의 라이브 폴더에서 실행합니다. 라이브 덱은 실험에서 고치고, 첫 답에 그 실험의 발표 화면 주소를 적습니다. 그다음부터는 그 실험의 폴더에서 기다립니다.',
				// 화면을 옮기는 때는 사람이 정한다. 옮기기 전까지 라이브에 남긴 요청이 받는 사람 없이 남지 않게 한다
				`제가 그 주소로 옮겨 실험에 첫 요청을 남길 때까지는 1번에 --timeout 2를 붙입니다. 기다리기 전마다 라이브 폴더에서 hub request list --deck ${deck} 명령을 실행하고, 열린 요청이 있으면 라이브 폴더에서 받아 답합니다. 실험에서 첫 요청을 받으면 라이브를 한 번 더 확인하고, 그다음부터는 실험에서만 기다립니다.`,
				'라이브에는 제가 말하면 합칩니다.'
			].join('\n')
			: `명령은 hub try ${workspace} 명령으로 받은 폴더에서 실행합니다.`
	].join('\n');
}

/** 발표 화면이 요청을 남기는 곳. 보낼 경로, 요청에 적을 덱 id, 바뀐 것을 듣는 경로, 에이전트에게 줄 말이다. 라이브에는 workspace가 없다 */
export function slideRequests(deck: string, workspace: string | null = null) {
	return { url: requestsUrl('', workspace), deck, events: eventsUrl('', workspace), ask: waitText(deck, workspace) };
}
