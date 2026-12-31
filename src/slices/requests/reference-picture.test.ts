/** 공용 장면과 자료에 붙인 표시가 다른 그림에 새거나 잃어버린 번호에 다시 붙지 않아야 한다. */
import { expect, it, onTestFinished } from 'vitest';
import { insertPlace, markSummary, matchingPicture, pointShortcut, reviseText, withRelated, type PictureText } from './reference-request.client.ts';

const picture = { picture: 'scene-1', canvas: { w: 1280, h: 720 }, scene: 'title', progress: 0.5 };
const title = { region: { x: 50, y: 60, w: 100, h: 40 }, object: { name: '제목', from: '/title' } };
const region = { region: { x: 100, y: 80, w: 30, h: 40 } };
const focus = { ...picture, marks: [{ n: 1, ...title }] };

it('접은 채로도 대상 이름과 주요 값이 보이고 긴 자료는 원본을 훼손하지 않고 줄인다', () => {
	const data = { 계열: '한 칸', 범주: '규칙 30', 값: '26.1', 설명: '설명'.repeat(50) };
	expect(markSummary({ n: 1, ...region, object: { name: '막대', id: '1-1', data } })).toBe('① 막대 1-1 · 한 칸 · 규칙 30 · 26.1');
	expect(markSummary({ n: 2, ...region })).toBe('② 영역만 표시');
	const object = { name: '글', data: { text: '점으로 그리는 삼각수' } };
	expect(markSummary({ n: 3, ...region, object })).toBe('③ 글 · 점으로 그리는 삼각수');
	object.data.text = '가'.repeat(500);
	expect(markSummary({ n: 4, ...region, object })).toMatch(/^④ 글 · 가{1,80}…$/);
	expect(object.data.text).toHaveLength(500);
});

it('커서나 선택 글을 번호로 대체하며 손으로 쓴 번호를 피해 남은 대상만 번호 순으로 붙인다', () => {
	const first = insertPlace({ text: '① 앞뒤' }, picture, title, 3, 3);
	expect(first).toEqual({ text: '① 앞②뒤', caret: 4, focus: { ...picture, marks: [{ n: 2, ...title }] } });
	const next = insertPlace({ text: '① 앞②뒤', focus: { ...picture, marks: [{ n: 2, ...title }] } }, picture, region, 0, 1);
	expect(next).toEqual({ text: '③ 앞②뒤', caret: 1, focus: { ...picture, marks: [{ n: 2, ...title }, { n: 3, ...region }] } });
	expect(reviseText(focus, '①남고①')).toEqual({ text: '①남고①', focus });
	expect(reviseText(focus, '그림 전체')).toEqual({ text: '그림 전체' });
});

it('그림 판·진행도·화면비·장면 중 하나라도 다르거나 판을 모르면 표시를 재사용하지 않는다', () => {
	expect(matchingPicture(focus, picture)).toBe(true);
	for (const change of [{ picture: 'other' }, { picture: undefined }, { progress: 0 }, { scene: 'other' }, { canvas: { w: 1280, h: 800 } }]) {
		expect(matchingPicture({ ...focus, ...change }, picture)).toBe(false);
	}
	expect(matchingPicture(focus, undefined)).toBe(false);
	expect(insertPlace({ text: '①', focus }, { ...picture, picture: 'other' }, region, 1, 1)).toBeNull();
});

it('20개를 채우면 중단하고 글에서 아무 번호나 빼도 나머지 대상과 번호는 변하지 않는다', () => {
	let draft: PictureText = { text: '' };
	for (let n = 1; n <= 20; n++) {
		const next = insertPlace(draft, picture, { ...title, object: { name: String(n) } }, draft.text.length, draft.text.length);
		if (!next) throw new Error('빈 번호가 있다');
		draft = next;
	}
	expect(insertPlace(draft, picture, region, 1, 1)).toBeNull();
	for (let i = 0; i < 20; i++) {
		const left = reviseText(draft.focus, draft.text.slice(0, i) + draft.text.slice(i + 1));
		expect(left.focus?.marks).toHaveLength(19);
		expect(left.focus?.marks.every((m) => m.n !== i + 1 && m.object?.name === String(m.n))).toBe(true);
	}
});

it('관련 요청으로 시작하면 글을 보존하고 원본 주소를 끝에 한 번만 연결한다', () => {
	const id = 'ee3c728d-493a-4828-86ae-9865f13a3504';
	const result = '추가 글\n\n[관련 요청] library/requests/' + id + '.json';
	expect(withRelated('추가 글', id)).toBe(result);
	expect(withRelated(result, id)).toBe(result);
	expect(withRelated('본문', id, 'pages')).toBe('본문\n\n[관련 요청] decks/pages/requests/' + id + '.json');
	expect(withRelated('추가 글', '없는 주소')).toBe('추가 글');
});

it('한글 입력 상태에서도 R로 그림을 열고, 입력 중, 조합 중, 반복 키, 보조 키, 메뉴나 대화 상자에서는 열지 않는다', () => {
	const scope = document.createElement('section');
	document.body.append(scope);
	onTestFinished(() => scope.remove());
	/** 창의 실제 키 입력 대상을 지나온 이벤트에서만 판단한다. */
	function press(element: Element, init: KeyboardEventInit = {}) {
		const event = new KeyboardEvent('keydown', { key: 'r', bubbles: true, ...init });
		element.dispatchEvent(event);
		return pointShortcut(event);
	}
	expect(press(scope)).toBe(true);
	// 입력 칸 밖에서는 한글 상태의 자모가 조합 없이 온다.
	expect(press(scope, { key: 'ㄱ', code: 'KeyR' })).toBe(true);
	for (const init of [{ key: 'q' }, { key: 'ㄷ', code: 'KeyE' }, { key: 'ㄱ', code: 'KeyR', isComposing: true }, { isComposing: true }, { repeat: true }, { altKey: true }, { ctrlKey: true }, { shiftKey: true }, { metaKey: true }]) {
		expect(press(scope, init)).toBe(false);
	}
	for (const html of ['<input>', '<textarea></textarea>', '<select></select>', '<p contenteditable><i></i></p>', '<span role="textbox"></span>', '<div role="searchbox"></div>']) {
		scope.innerHTML = html;
		expect(press(scope.querySelector('i') ?? scope.firstElementChild ?? scope), html).toBe(false);
	}
	for (const role of ['dialog', 'alertdialog', 'menu', 'listbox']) {
		scope.innerHTML = '<div role="' + role + '"></div>';
		expect(press(scope), role).toBe(false);
	}
});
