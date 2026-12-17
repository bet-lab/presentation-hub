import { describe, expect, it } from 'vitest';
import { FolderName, InvalidValue, OpenTurn, WatchLimit, WorkspaceName } from './workspace-name.values.ts';

describe('작업 공간 이름', () => {
	it('소문자·숫자 덩어리를 하이픈 하나로 이은 이름을 받는다', () => {
		for (const raw of ['a', 'draft', 'draft-2', 'x1-y2-z3', '0', 'a'.repeat(64)]) {
			const name = WorkspaceName.parse(raw);
			expect(name instanceof WorkspaceName ? name.text : null, raw).toBe(raw);
		}
	});

	it('경로 조각, % 로 감싼 글자, 대문자, 밑줄, 빈 글, 64자를 넘는 이름은 받지 않는다', () => {
		const rejected = [
			'',
			'.',
			'..',
			'%2E%2E',
			'%2e%2e',
			'a%2Fb',
			'a%2fb',
			'a/b',
			'a\\b',
			'../x',
			'Draft',
			'draft_1',
			'-draft',
			'draft-',
			'draft--x',
			'draft x',
			' draft',
			'draft\n',
			'초안',
			'a'.repeat(65)
		];
		for (const raw of rejected) expect(WorkspaceName.parse(raw), JSON.stringify(raw)).toBeInstanceOf(InvalidValue);
		for (const raw of [null, undefined, 1, {}, ['draft']]) expect(WorkspaceName.parse(raw)).toBeInstanceOf(InvalidValue);
	});

	it('같은 글의 이름은 같다', () => {
		const a = WorkspaceName.parse('draft');
		const b = WorkspaceName.parse('draft');
		const c = WorkspaceName.parse('other');
		if (!(a instanceof WorkspaceName && b instanceof WorkspaceName && c instanceof WorkspaceName)) throw new Error('이름을 읽지 못했다');
		expect(a.equals(b)).toBe(true);
		expect(a.equals(c)).toBe(false);
	});

	it('폴더 이름은 꼴을 보지 않고, 작업 공간 이름이 될 수 있을 때만 그 이름을 준다', () => {
		const good = FolderName.parse('feature-x');
		const bad = FolderName.parse('Feature_X');
		if (!(good instanceof FolderName && bad instanceof FolderName)) throw new Error('폴더 이름을 읽지 못했다');
		expect(good.workspaceName()).toBeInstanceOf(WorkspaceName);
		expect(bad.workspaceName()).toBeInstanceOf(InvalidValue);
		expect(FolderName.parse('')).toBeInstanceOf(InvalidValue);
	});
});

describe('여는 차례와 감시 한도', () => {
	it('여는 차례는 하나씩 오르고 앞선 차례를 가린다', () => {
		const first = OpenTurn.NONE.next();
		const second = first.next();
		expect(first.isBefore(second)).toBe(true);
		expect(second.isBefore(first)).toBe(false);
		expect(first.isBefore(first)).toBe(false);
	});

	it('감시 한도는 1 이상의 정수이고, 연 수가 한도에 닿으면 찼다', () => {
		for (const raw of [0, -1, 1.5, Number.NaN, '4', null]) expect(WatchLimit.parse(raw), String(raw)).toBeInstanceOf(InvalidValue);
		const limit = WatchLimit.parse(4);
		if (!(limit instanceof WatchLimit)) throw new Error('한도를 읽지 못했다');
		expect(limit.isFullAt(3)).toBe(false);
		expect(limit.isFullAt(4)).toBe(true);
		expect(limit.isFullAt(5)).toBe(true);
	});
});
