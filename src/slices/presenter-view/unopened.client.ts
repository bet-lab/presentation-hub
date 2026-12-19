import type { PresenterUnopened } from './boot.model.ts';

// 서버가 덱을 열지 못한 발표자 보기 문서의 화면. 발표 화면의 오류 화면과 같은 모양(플레이어 문서의 .ph-error 스타일)이다.
// 덱 파일을 고친 뒤 발표 화면과 이 창을 다시 불러오라고 적고, 찾은 것마다 말과 규칙 이름, 덱 파일 안의 자리를 적는다.

const placeText = (path: string): string => (path === '' ? '파일 전체' : path);

/** 화면을 그리고 초점을 준다(방향키로 목록을 굴린다) */
export function showUnopened(root: HTMLElement, unopened: PresenterUnopened): void {
	const doc = root.ownerDocument;
	doc.title = '발표자 보기 · 덱을 열지 못했습니다';
	const screen = doc.createElement('main');
	screen.className = 'ph-error';
	screen.tabIndex = -1;
	const alert = doc.createElement('div');
	alert.setAttribute('role', 'alert');
	const title = doc.createElement('h1');
	title.textContent = '덱을 열지 못했습니다';
	const lead = doc.createElement('p');
	lead.className = 'ph-error-lead';
	lead.textContent = '덱 파일을 고친 뒤 발표 화면과 이 창을 다시 불러오세요.';
	alert.append(title, lead);
	const list = doc.createElement('ul');
	for (const issue of unopened.issues) {
		const item = doc.createElement('li');
		const message = doc.createElement('p');
		message.className = 'ph-error-message';
		message.textContent = issue.message.text;
		const where = doc.createElement('p');
		where.className = 'ph-error-where';
		const rule = doc.createElement('code');
		rule.textContent = issue.rule.text;
		const path = doc.createElement('code');
		path.textContent = placeText(issue.path.text);
		where.append(rule, ' ', path);
		item.append(message, where);
		list.append(item);
	}
	screen.append(alert, list);
	root.append(screen);
	screen.focus({ preventScroll: true });
}
