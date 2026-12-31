import type { DeckIssue } from './boot.model.ts';
import { PlayerFault, type DeckFileProblem } from './deck.model.ts';

// 오류 화면. 발표·캡처 문서가 덱을 그리지 못할 때 빈 화면 대신 그린다. 덱 파일의 문제(서버가 덱을 열지 못했다, 펴는 함수가 거절했다,
// 정지 자리가 하나도 없다)면 「덱을 열지 못했습니다」와 덱 파일을 고치라는 안내를, 무대가 덱을 재생하지 못했으면(펴는 쪽이나 재생과
// 어긋났다) 「덱을 재생하지 못했습니다」와 다시 불러오라는 안내를 적는다. 문제마다 말과, 있으면 규칙 이름과 덱 파일 안의 자리를 적는다.
// 무대(.ph-stage) 밖에 그리고 그 위를 덮는다. 화면은 본문(<main>)이고 스스로 굴러가는 상자라, 그린 뒤 초점을 받아 방향키·스페이스·
// PageDown 으로 목록을 굴린다. 곧바로 읽히는 알림은 제목과 안내뿐이다(목록은 초점을 받은 뒤 읽는다).
// 모양은 플레이어 문서(src/apps/player/player.html)의 스타일이 허브 토큰으로 정한다.

/** 오류 화면에 적는 문제 하나. 어디서 찾았는지(규칙 이름, 덱 파일 안의 자리)는 덱 파일에서 찾은 것만 가진다 */
type Problem = { readonly message: string; readonly where: { readonly rule: string; readonly path: string } | null };

/** 덱 파일 안의 자리를 사람이 읽는 글로. 빈 자리는 덱 파일 전체를 가리킨다 */
const placeText = (path: string): string => (path === '' ? '파일 전체' : path);

const problemsOf = (issues: readonly DeckIssue[]): readonly Problem[] =>
	issues.map((issue) => ({ message: issue.message.text, where: { rule: issue.rule.text, path: issue.path.text } }));

/** 덱 파일에서 찾은 것들을 한 줄의 글로 잇는다(캡처 창구의 거절 까닭). 화면처럼 규칙, 자리, 말의 차례다 */
export const issuesText = (issues: readonly DeckIssue[]): string =>
	issues.map((issue) => `[${issue.rule.text}] ${placeText(issue.path.text)} ${issue.message.text}`).join('; ');

/** 덱 파일의 문제일 때 */
const DECK_FILE = { title: '덱을 열지 못했습니다', lead: '덱 파일을 고친 뒤 이 화면을 다시 불러오세요.' };
/** 무대가 덱을 재생하지 못했을 때 */
const PLAYER = { title: '덱을 재생하지 못했습니다', lead: '덱 파일의 문제가 아니라 허브가 이 덱을 재생하지 못했습니다. 이 화면을 다시 불러오세요.' };

/** 오류 화면을 뿌리에 그리고 초점을 준다. 앞에 그린 오류 화면은 갈아 끼운다 */
export function showErrorScreen(root: HTMLElement, cause: DeckFileProblem | PlayerFault): void {
	const notice = cause instanceof PlayerFault ? PLAYER : DECK_FILE;
	// 덱 파일에서 찾은 것이 없으면(정지 자리가 없는 덱, 무대의 문제) 까닭 한 줄이 문제 하나다
	const problems = cause instanceof PlayerFault || cause.issues.length === 0 ? [{ message: cause.detail.text, where: null }] : problemsOf(cause.issues);
	const doc = root.ownerDocument;
	const screen = doc.createElement('main');
	screen.className = 'ph-error';
	screen.lang = 'ko';
	screen.tabIndex = -1;
	const alert = doc.createElement('div');
	alert.setAttribute('role', 'alert');
	const title = doc.createElement('h1');
	title.textContent = notice.title;
	const lead = doc.createElement('p');
	lead.className = 'ph-error-lead';
	lead.textContent = notice.lead;
	alert.append(title, lead);
	const list = doc.createElement('ul');
	for (const problem of problems) {
		const item = doc.createElement('li');
		const message = doc.createElement('p');
		message.className = 'ph-error-message';
		message.textContent = problem.message;
		item.append(message);
		if (problem.where !== null) {
			const where = doc.createElement('p');
			where.className = 'ph-error-where';
			const rule = doc.createElement('code');
			rule.textContent = problem.where.rule;
			const path = doc.createElement('code');
			path.textContent = placeText(problem.where.path);
			where.append(rule, ' ', path);
			item.append(where);
		}
		list.append(item);
	}
	screen.append(alert, list);
	for (const old of root.querySelectorAll(':scope > .ph-error')) old.remove();
	root.append(screen);
	// 발표자 보기의 지금·다음 틀에서 열린 오류 문서는 바깥 창의 조작부에서 초점을 가져오지 않는다.
	if (!doc.defaultView?.frameElement?.hasAttribute('inert')) screen.focus({ preventScroll: true });
}
