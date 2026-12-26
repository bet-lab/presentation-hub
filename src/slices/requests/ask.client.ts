/** 요청은 허브가 에이전트에게 보내지 않는다. 사람이 대화에 붙여 넣을 말을 만든다. 읽는 명령은 skills/replying-to-requests 와 같다. */
import { groupName, placeName } from './place.client.ts';
import type { RequestRow } from './request.client.ts';
import { latestAsk } from './request.wire.ts';

const MOST = 10;
const LONGEST = 80;

/** 아직 시작하지 않은 요청이다. 읽을 수 없는 파일은 무엇을 부탁했는지 알 수 없어 뺀다. */
export const openRequests = (rows: readonly RequestRow[]) => rows.filter(({ id, request }) => id !== null && request?.status === 'open');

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
