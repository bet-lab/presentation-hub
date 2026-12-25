// 덱과 라이브러리에서 묶은 장면의 이름을 읽는 것과, 장면이 닿을 수 있는 폴더를 넉넉히 잡는 것을 본다.
import { describe, expect, it } from 'vitest';
import { pinOf, sourceSceneOf, withoutPins } from './pinned-scene.values.ts';
import { deckPins, libraryPins, pinsOf } from './pinned-scene.wire.ts';
import { coversPins, lackingPins, mayUse, outsideRefs, pinFile, pinKeys } from './pinned-scenes.server.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

describe('묶은 장면의 이름', () => {
	it('장면 이름과 커밋 40자만 받는다', () => {
		expect(pinOf(`heat-loop@${A}`)).toEqual({ scene: 'heat-loop', commit: A });
		expect(pinOf(`heat-loop--blue@${A}`)).toEqual({ scene: 'heat-loop--blue', commit: A });
		for (const name of ['heat-loop', `heat-loop@${A.slice(1)}`, `heat-loop@${A.toUpperCase()}`, `../x@${A}`, `@${A}`, `x@${A}@${A}`]) {
			expect(pinOf(name), name).toBeNull();
		}
		expect(sourceSceneOf(`heat-loop@${A}`)).toBe('heat-loop');
		expect(sourceSceneOf('heat-loop')).toBe('heat-loop');
		expect(withoutPins({ 'heat-loop': 1, [`heat-loop@${A}`]: 2 })).toEqual({ 'heat-loop': 1 });
	});
});

describe('덱과 라이브러리가 적은 묶은 장면', () => {
	const deck = {
		segments: [
			{ scene: `loop@${A}`, props: { scene: `card@${A}` } },
			{ scene: 'loop', at: 'x', takes: [
				{ scene: 'loop', at: B }, { scene: 'loop' }, { scene: `card@${B}`, at: A }, { id: 'now', use: true }, null, 3
			] },
			{ scene: 7 }, 'x', { scene: 'card', takes: { scene: `card@${A}` } }
		]
	};

	it('구간과 버전만 읽고, 자리를 함께 적고, 모르는 꼴은 건너뛴다', () => {
		expect(deckPins(deck)).toEqual([
			{ name: `loop@${A}`, written: true, path: '/segments/0/scene' },
			{ name: `loop@${B}`, written: false, path: '/segments/1/takes/0/at' },
			{ name: `card@${B}`, written: true, path: '/segments/1/takes/2/scene' }
		]);
		for (const odd of [null, [], 'x', {}, { segments: {} }]) expect(deckPins(odd)).toEqual([]);
	});

	it('라이브러리는 어느 깊이든 본다', () => {
		expect(libraryPins({ detail: { 'a/b': [{ scene: `loop@${A}` }] } })).toEqual([
			{ name: `loop@${A}`, written: true, path: '/detail/a~1b/0/scene' }
		]);
	});

	it('덱과 라이브러리의 파일만 읽는다', () => {
		const text = JSON.stringify(deck);
		expect(pinFile('decks/talk/deck.json', text)?.uses).toHaveLength(3);
		expect(pinFile('library/items/x.json', '{')?.uses).toEqual([]);
		for (const file of ['decks/talk/notes.json', 'scenes/a/deck.json', 'decks/deck.json', 'library/x.js']) expect(pinFile(file, text)).toBeNull();
	});

	it('한 곳이라도 이름으로 적었으면 늘 짓는 쪽이다', () => {
		const uses = [
			{ name: `loop@${B}`, written: false, path: '' }, { name: `loop@${A}`, written: false, path: '' },
			{ name: `loop@${A}`, written: true, path: '' }, { name: `loop@${B}`, written: false, path: '' }
		];
		expect(pinsOf('/repo', uses)).toEqual({ repository: '/repo', written: [`loop@${A}`], kept: [`loop@${B}`] });
	});
});

describe('장면이 닿을 수 있는 자리', () => {
	it.each([
		["import a from '../_shared/a.ts';", ['_shared/']],
		["import a from '../_shared';", ['_shared']],
		["@import '../_shared/x.css'; .a { background: url(../_art/a.svg) }", ['_shared/', '_art/']],
		["import a from './a.ts'; const b = [...list]; const c = 1..toFixed();", []],
		['// 앞 장면은 ../other 와 같다', ['other']],
		["import.meta.glob('../*/parts.ts')", ['']],
		['import(`../${name}/a.ts`)', ['']],
		["const up = '..';", ['']],
		["import a from '../../secret/a.ts';", ['']],
		["import a from '\\x2e./other/a.ts';", ['']],
		['.a { background: url(\\2e\\2e/other/a.svg) }', ['']],
		["import a from '..\\/other/a.ts';", ['']],
		["import a from '.\\./_shared/a.ts';", ['']],
		["import a from '\\../_shared/a.ts';", ['_shared/']],
		["import a from '\\.\\./_shared/a.ts';", ['']],
		["import a from '.\\\n./_shared/a.ts';", ['']],
		['.a { background: url(.\\./_art/a.svg) }', ['']],
		['const ext = /\\.(?:png|svg)$/; const num = /^\\d+\\.\\d*$/; const end = /[^.]\\.$/;', []],
		["const parts = name.split(/\\./); const rest = [...parts];", []]
	])('%s', (text, refs) => {
		expect(outsideRefs('card/scene.ts', text)).toEqual(refs);
	});

	it('장면 폴더 안의 하위 폴더에서는 그만큼 올라가도 안이다', () => {
		expect(outsideRefs('card/parts/a.ts', "import a from '../b.ts'; import c from '../../_shared/c.ts';")).toEqual(['_shared/']);
		expect(outsideRefs('card/parts/a.ts', "import a from './x/../../b.ts';")).toEqual(['b.ts']);
	});

	it.each([
		['card/scene.ts', '.././_shared/a.ts', ['_shared/']],
		['card/parts/a.ts', '.././../_shared/a.ts', ['_shared/']],
		['card/parts/a.ts', '..//../_shared/a.ts', ['_shared/']],
		['card/parts/a.ts', './.././/./.././_shared/a.ts', ['_shared/']],
		['card/parts/a.ts', '../.././../a.ts', ['']],
		// 올라갔다가 내려간 뒤 또 올라가면 어디인지 따지지 않는다
		['card/parts/a.ts', '../../x/../_shared/a.ts', ['']],
		['card/parts/a.ts', '../../한 글 (1)/../_shared/a.ts', ['']],
		['card/parts/a.ts', '../x/../y.ts', ['']],
		['card/parts/a.ts', '../x/y.ts', []]
	])('%s 의 %s 를 정리한 자리로 본다', (path, ref, refs) => {
		expect(outsideRefs(path, `import a from '${ref}';`)).toEqual(refs);
	});
});

describe('짓기 전에 보는, 지금 장면이 부를 수 있는 파일', () => {
	const uses = (text: string, file = 'card/scene.ts') => mayUse([[file, Buffer.from(text)]]);

	it('이름이 적히지 않은 파일은 부르지 않는다', () => {
		const used = uses("import { a } from './parts/a.ts'; const n = import_meta;");
		expect(['card/Scene.svelte~', 'card/notes.log', 'card/parts/b.local.ts'].map(used)).toEqual([false, false, false]);
		expect(['card/parts/a.ts', 'card/parts/a.js', 'card/parts/A.json', 'card/parts/index.js'].map(used)).toEqual([true, true, true, true]);
	});

	it.each([
		"import.meta.glob('./*.ts')", 'import(`./${name}.ts`)', 'import /* 까닭 */ (`./${name}.ts`)', "import a from './\\x62.local.ts'",
		'.a { background: url(b%2elocal.svg) }'
	])('이름을 글로 알 수 없으면 모두 부를 수 있다고 본다: %s', (text) => {
		expect(uses(text)('card/b.local.ts')).toBe(true);
	});

	it('코드가 아닌 파일의 글은 보지 않는다', () => {
		expect(uses('b.local.ts', 'card/notes.md')('card/b.local.ts')).toBe(false);
	});
});

describe('이미 가진 세대', () => {
	const files = { js: '', css: [], preview: null, meta: {} };
	const manifest = {
		scenes: { [`loop@${A}`]: files }, failedPins: [{ name: `gone@${A}`, message: '' }], samePins: [`card@${A}`]
	};
	const pin = (name: string, written: boolean) => ({ name, written, problem: null });

	it('지은 것, 짓지 못한 것, 같다고 가린 것을 가진 것으로 센다', () => {
		expect(coversPins(manifest, [pin(`loop@${A}`, true), pin(`loop@${A}`, false), pin(`gone@${A}`, true), pin(`card@${A}`, false)])).toBe(true);
		// 이름으로 적은 장면은 그 이름으로 찾으므로, 코드가 같다고 가린 것만으로는 그릴 수 없다
		expect(coversPins(manifest, [pin(`card@${A}`, true)])).toBe(false);
		expect(coversPins(manifest, [pin(`loop@${B}`, false)])).toBe(false);
		expect(coversPins({ scenes: {} }, [])).toBe(true);
	});

	it('그때 찾지 못한 커밋이 지금은 있으면 가진 것으로 세지 않는다', () => {
		const lost = { ...manifest, pins: [`gone@${A}:missing`] };
		expect(coversPins(lost, [{ name: `gone@${A}`, written: true, problem: '없다' }])).toBe(true);
		expect(coversPins(lost, [{ name: `gone@${A}`, written: true, problem: null }])).toBe(false);
	});

	it('다른 묶은 장면과 겹쳐 빠졌던 것은 그 장면이 쓰이지 않게 된 뒤 다시 짓는다', () => {
		const [first, second] = [`first@${A}`, `second@${B}`];
		const { scenes } = manifest;
		const clash = { scenes: { ...scenes, [first]: scenes[`loop@${A}`] }, failedPins: [{ name: second, message: '.css', against: first }] };
		expect(lackingPins(clash, [pin(first, true), pin(second, true)])).toEqual([]);
		expect(lackingPins(clash, [pin(`loop@${A}`, true), pin(second, true)])).toEqual([second]);
		// 지금 장면과 겹쳐 뺀 것은 다시 지어도 같다
		expect(lackingPins({ ...clash, failedPins: [{ name: second, message: '.css' }] }, [pin(second, true)])).toEqual([]);
	});

	it('같은 이름이라도 적은 방식과 찾은 결과가 다르면 열쇠가 다르다', () => {
		const name = `loop@${A}`;
		const keys = [true, false].flatMap((written) => [null, '없다'].map((problem) => pinKeys([{ name, written, problem }])[0]));
		expect(new Set(keys).size).toBe(4);
	});
});
