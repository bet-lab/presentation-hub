import { describe, expect, it } from 'vitest';
import { bakedMediaJson, phDataJson } from './html.wire.ts';
import { htmlDocument, jsonForScript } from './inline-code.server.ts';
import { rewriteBakedData } from './rewrite-data.server.ts';

const media = bakedMediaJson([]);
const pageOf = (data: unknown, script = 'run()', style = 'p { color: red }') => Buffer.from(htmlDocument({
	style, phData: jsonForScript(phDataJson(data, media)), script, theme: { tokens: { '--color-ink': '#000' }, fontNotices: ['고지'] }
}));

describe('구운 파일의 데이터 바꾸기', () => {
	it('데이터만 바꾸고 나머지는 처음부터 그 데이터로 구운 파일과 바이트까지 같다', () => {
		// 괄호와 따옴표, 역슬래시, 닫는 태그, 줄 나눔 문자가 글에 있어도 데이터의 끝을 바로 찾는다
		const text = '{ "a": 1 } \\ \\" }} </script><script>\u2028 가나다 😀';
		const before = { deck: { title: text, list: [{ x: text }, {}] }, notes: text };
		const script = 'const own = "ph-data"; run({"data":{"notes":1}});';
		const seen: unknown[] = [];
		const after = rewriteBakedData(pageOf(before, script), (data) => {
			seen.push(data);
			return { deck: before.deck };
		});
		expect(seen).toEqual([before]);
		expect(after?.equals(pageOf({ deck: before.deck }, script))).toBe(true);
	});

	it('구운 파일의 꼴이 아니거나 데이터를 바꾸지 못하면 파일을 주지 않는다', () => {
		const good = pageOf({ deck: 1 });
		const same = (data: unknown) => Object(data);
		expect(rewriteBakedData(good, same)?.equals(good)).toBe(true);
		expect(rewriteBakedData(good, () => null)).toBeNull();
		expect(rewriteBakedData(good, () => { throw new Error('모르는 꼴'); })).toBeNull();
		// 데이터의 자리가 둘로 보이면 어느 쪽인지 정하지 않는다. 다른 쪽에 노트가 남는다.
		const twice = 'p { content: \'<script type="application/json" id="ph-data">{"data":{},"media":{}}\' }';
		expect(rewriteBakedData(pageOf({ deck: 1 }, 'run()', twice), same)).toBeNull();
		const html = good.toString('utf8');
		for (const bad of [
			'', '<!doctype html><title>다른 파일</title>', html.replace('id="ph-data"', 'id="data"'), html.replace('{"data":{"deck":1}', '{"data":[1]'),
			html.replace(',"media":', ',"other":'), html.slice(0, html.indexOf('"deck":1') + 8), html.replace('"deck":1', '"deck":')
		]) expect(rewriteBakedData(Buffer.from(bad), same), bad.slice(0, 40)).toBeNull();
	});
});
