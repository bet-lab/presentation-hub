// 화면의 요소에서 덱에 적을 자리를 만든다. 만든 자리로 다시 찾으면 그 요소 하나만 나와야 한다.
import { describe, expect, it } from 'vitest';
import { InvalidValue, SceneProps } from './scene-input.values.ts';
import { readPlace } from './deck-plan.wire.ts';
import { placeOf } from './element-place.client.ts';
import { createFinder, readScreen } from './overlay-find.client.ts';

const content = (props: Record<string, unknown>): SceneProps => {
	const read = SceneProps.parse(props);
	if (read instanceof InvalidValue) throw new Error('시험의 값이 틀렸다');
	return read;
};
const draw = (html: string) => {
	const root = document.createElement('div');
	root.innerHTML = html;
	return readScreen(root);
};

/** 그 요소의 자리. 돌려주기 전에, 같은 화면을 새로 그려 그 자리로 찾으면 그 요소만 나오는지 본다 */
function placed(html: string, id: string, props: Record<string, unknown> = {}) {
	const screen = draw(html);
	const seen = screen.all.find((one) => one.element.id === id);
	if (!seen) throw new Error(`요소가 없다: ${id}`);
	const result = placeOf(screen, seen, content(props));
	if (result === null) return null;
	const place = readPlace(result.place);
	if (place instanceof InvalidValue) throw new Error('덱이 읽지 못하는 자리다');
	expect(createFinder([{ place }], content(props))(draw(html))[0]?.map(({ element }) => element.id)).toEqual([id]);
	return { ...result.place, ...(result.list && { list: [result.list.at, ...result.list.others.map((other) => other.id)] }) };
}

describe('칸의 자리', () => {
	it('글이 하나뿐인 칸이면 그 칸을 가리킨다', () => {
		expect(placed('<main><h1 id="a">제목</h1><p>본문</p></main>', 'a', { title: '제목', body: '본문' })).toEqual({ at: '/title' });
	});

	it('글 목록의 항목이면 글을 함께 적고, 목록의 자리와 함께 그린 다른 항목을 낸다', () => {
		const list = '<ul><li id="a">가</li><li id="b">나</li><li id="c">다</li></ul>';
		expect(placed(list, 'b', { points: ['가', '나', '다'] })).toEqual({ at: '/points/1', text: '나', list: ['/points', 'a', 'c'] });
		// 멈춤점마다 하나씩 보이는 목록에는 함께 보이는 항목이 없다
		expect(placed('<h2 id="b">나</h2>', 'b', { points: ['가', '나', '다'] })).toEqual({ at: '/points/1', text: '나', list: ['/points'] });
		// 항목이 글이 아니면 목록 전체가 한 종류의 글이 아니다
		expect(placed('<h3 id="a">가</h3><p>나</p>', 'a', { cards: [{ name: '가', note: '나' }] })).toEqual({ at: '/cards/0/name', text: '가' });
	});

	it('한 목록에 같은 글이 둘이면 번호로 가른다', () => {
		expect(placed('<li id="a">가</li><li id="b">가</li>', 'b', { points: ['가', '가'] })).toEqual({ at: '/points/1', text: '가', list: ['/points', 'a'] });
	});

	it('칸 이름의 빗금과 물결은 JSON 포인터로 적는다', () => {
		expect(placed('<p id="a">글</p>', 'a', { 'a/b~c': '글' })).toEqual({ at: '/a~1b~0c' });
	});

	it('장면이 적어 둔 자리가 있으면 그것을 쓴다. 글이 바뀌며 올라가는 수도 가리킨다', () => {
		expect(placed('<p><b id="a" data-object-from="/value">37</b>%</p>', 'a', { value: 72 })).toEqual({ at: '/value' });
		expect(placed('<img id="a" data-object-from="/image">', 'a', { image: 'media:a.png' })).toEqual({ at: '/image' });
		const images = '<img id="a" data-object-from="/images/0"><img id="b" data-object-from="/images/1">';
		expect(placed(images, 'b', { images: ['media:a.png', 'media:b.png'] })).toEqual({ at: '/images/1', text: 'media:b.png' });
	});

	it('글을 조각으로 쪼개 그렸으면 온 글을 담은 요소를 가리킨다', () => {
		expect(placed('<h2><span id="a"><i>무</i><i>엇</i> <i>을</i></span></h2>', 'a', { question: '무엇 을' })).toEqual({ at: '/question' });
	});
});

describe('자식 차례의 자리', () => {
	it('같은 글이 다른 칸에도 있으면 태그, 형제의 수, 글을 함께 적는다', () => {
		const html = '<main><h1 id="a">같은 글</h1><section><p>앞</p><p id="b">같은 글</p></section></main>';
		expect(placed(html, 'b', { title: '같은 글', note: '같은 글', head: '앞' })).toEqual({ at: '1/2/2', tag: 'p', of: 2, text: '같은 글' });
	});

	it('좌표처럼 화면에 보이지 않는 수와 우연히 같은 글은 그 수의 칸으로 치지 않는다', () => {
		expect(placed('<p id="a">12</p>', 'a', { at: { x: 12 } })).toEqual({ at: '1', tag: 'p', of: 1, text: '12' });
	});

	it('글을 직접 담지 않은 묶음과 그림에는 글을 적지 않는다', () => {
		const html = '<main id="m"><div id="g"><h1>제목</h1><p>본문</p></div><img id="i"></main>';
		expect(placed(html, 'g', { title: '제목', body: '본문' })).toEqual({ at: '1/1', tag: 'div', of: 1 });
		expect(placed(html, 'i', { title: '제목', body: '본문' })).toEqual({ at: '1/2', tag: 'img', of: 1 });
	});

	it('내용에 없는 긴 글은 앞의 80자만 적는다', () => {
		const long = '가나다라마바사아자차'.repeat(12);
		expect(placed(`<p id="a">${long}</p>`, 'a')).toEqual({ at: '1', tag: 'p', of: 1, text: long.slice(0, 80) });
	});

	it('덱이 읽지 못하는 이름의 요소는 가리킬 수 없다', () => {
		const root = document.createElement('div');
		root.append(document.createElementNS('http://www.w3.org/2000/svg', '_x'));
		const screen = readScreen(root);
		const [seen] = screen.all;
		expect(seen && placeOf(screen, seen, content({}))).toBeNull();
	});
});
