import { expect, it } from 'vitest';
import { deckPlace, labelData, paragraph, readText, textPlace } from './object.client.ts';

// 화면에서 물체를 찾는 일은 실제 브라우저의 시험(tests/e2e/request-objects.spec.ts)이 본다.

it('장면이 적은 자리는 덱에 그 값이 있을 때만 돌려준다', () => {
	const props = { title: '', rows: [[1, 2], [3, 0]], 'a/b': { '~': null } };
	for (const from of ['/title', '/rows/1', '/rows/1/1', '/a~1b/~0']) expect(deckPlace(props, from), from).toBe(from);
	for (const from of ['/titel', '/rows/2', '/rows/0/length', '/title/0', '/a/b', '/', '', 'title', null, undefined]) {
		expect(deckPlace(props, from), String(from)).toBeNull();
	}
});

it('화면의 글이 적힌 자리는 덱에 같은 글이 하나일 때만 말한다', () => {
	const props = { title: '두 줄로\n적은 제목', items: [{ name: '막대' }, { name: '점' }], note: '점' };
	expect(['두 줄로 적은 제목', ' 적은  제목 ', '두줄로', '막대'].map((text) => textPlace(props, text))).toEqual(['/title', '/title', '/title', '/items/0/name']);
	expect(['점', '제목', '', ' ', null].map((text) => textPlace(props, text))).toEqual([null, null, null, null, null]);
});

it('덱의 글 하나를 나눠 담았으면 그 글을 모두 담은 가장 안쪽 요소로 고른다', () => {
	const props = { title: '왜 그럴까?', body: '첫 줄은\n길다', items: [{ name: '막대' }], count: '3', label: '그' };
	document.body.innerHTML = `<main>
		<h2 data-code="a"><span id="title" data-code="b"><b data-code="c"><i data-code="d">왜</i> </b><b data-code="c"><i id="letter" data-code="d">그</i><i data-code="d">럴까?</i></b></span></h2>
		<svg><text id="body" data-code="e"><tspan id="row" data-code="f">첫</tspan><tspan data-code="f">줄은</tspan></text></svg>
		<li data-code="g"><span id="name" data-code="h">막대</span></li>
		<p id="made" data-code="i">모두 <strong id="count" data-code="j">3</strong>개 <em id="bold">굵게</em></p>
	</main>`;
	const target = document.querySelector('main');
	const chosen = (id: string) => {
		const element = document.getElementById(id);
		if (!element || !target) throw new Error('시험의 결함: 요소가 없다');
		return paragraph(element, target, props).id;
	};
	expect(['letter', 'row', 'name', 'count', 'bold'].map(chosen)).toEqual(['title', 'body', 'name', 'count', 'made']);
	document.body.replaceChildren();
});

it('글자마다 폭이 없는 문자를 함께 둔 숫자도 덱에 적은 숫자 하나로 고르고, 그 문자는 자료에 싣지 않는다', () => {
	const props = { figure: '20.9', unit: '시간' };
	const cells = ['2', '0', '.', '9'].map((letter) => `<span data-code="c"><i id="at${letter}" data-code="d">${letter}</i><b>\u200b</b></span>`).join('');
	document.body.innerHTML = `<main><p data-code="a"><span id="figure" data-code="b">${cells}</span><span data-code="e">시간</span></p></main>`;
	const [target, letter, figure] = [document.querySelector('main'), document.getElementById('at0'), document.getElementById('figure')];
	if (!target || !letter || !figure) throw new Error('요소가 없다');
	expect(paragraph(letter, target, props).id).toBe('figure');
	expect(textPlace(props, figure.textContent)).toBe('/figure');
	expect(labelData({ text: figure.textContent })).toEqual({ text: '20.9' });
	document.body.replaceChildren();
});

it('나눠 담아 빈칸이 끼거나 빠진 글은 덱에 적힌 대로 읽고, 적은 띄어쓰기가 여럿이면 화면의 글을 그대로 둔다', () => {
	expect(readText({ figure: '20.9' }, ' 2 \n 0\u200b . 9 ')).toBe('20.9');
	expect(readText({ title: '낮에 쓰고\n밤에 돌려준다' }, '낮에쓰고밤에돌려준다')).toBe('낮에 쓰고 밤에 돌려준다');
	expect(readText({ title: '낮에 쓰고\n밤에 돌려준다' }, '밤에돌려준다')).toBe('밤에 돌려준다');
	expect(readText({ a: '한줄', b: '한 줄' }, '한  줄')).toBe('한 줄');
	expect(readText({ a: '한 줄', b: '한 줄' }, '한줄')).toBe('한 줄');
	expect(readText({ a: '다른 글' }, ' 2 0 . 9 ')).toBe('2 0 . 9');
	expect(readText({ a: '' }, null)).toBe('');
});
