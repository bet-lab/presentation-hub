import type { DeckIssue } from './boot.model.ts';

// 오류 화면. 발표·캡처 문서가 덱을 그리지 못할 때 빈 화면 대신 그린다: 서버가 덱을 열지 못했거나(부트 값의 오류 꼴), 덱을 펴지
// 못했거나(구간이 없는 덱, 허브보다 새 판), 재생과 어긋나 덱을 내렸다. 문제마다 말과, 있으면 규칙 이름과 덱 파일 안의 자리를 적는다.
// 무대(.ph-stage) 밖에 그리고 그 위를 덮는다. 모양은 플레이어 문서(src/apps/player/player.html)의 스타일이 허브 토큰으로 정한다.

/** 오류 화면에 적는 문제 하나. 어디서 찾았는지(규칙 이름, 덱 파일 안의 자리)는 서버가 연 덱에서 온 문제만 가진다 */
export type Problem = { readonly message: string; readonly where: { readonly rule: string; readonly path: string } | null };

export const problemsOf = (issues: readonly DeckIssue[]): readonly Problem[] =>
	issues.map((issue) => ({ message: issue.message.text, where: { rule: issue.rule.text, path: issue.path.text } }));

/** 문제들을 한 줄의 글로 잇는다(캡처 창구의 거절 까닭) */
export const problemsText = (problems: readonly Problem[]): string =>
	problems.map((p) => (p.where === null ? p.message : `[${p.where.rule}] ${p.where.path} ${p.message}`)).join('; ');

/** 오류 화면을 뿌리에 그린다. 앞에 그린 오류 화면은 갈아 끼운다 */
export function showErrorScreen(root: HTMLElement, problems: readonly Problem[]): void {
	const doc = root.ownerDocument;
	const screen = doc.createElement('main');
	screen.className = 'ph-error';
	screen.setAttribute('role', 'alert');
	const title = doc.createElement('h1');
	title.textContent = '덱을 열지 못했습니다';
	const lead = doc.createElement('p');
	lead.className = 'ph-error-lead';
	lead.textContent = '덱 파일을 고친 뒤 이 화면을 다시 불러오세요.';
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
			// 자리가 빈 글이면 덱 파일 전체를 가리킨다
			path.textContent = problem.where.path === '' ? '파일 전체' : problem.where.path;
			where.append(rule, ' ', path);
			item.append(where);
		}
		list.append(item);
	}
	screen.append(title, lead, list);
	for (const old of root.querySelectorAll(':scope > .ph-error')) old.remove();
	root.append(screen);
}
