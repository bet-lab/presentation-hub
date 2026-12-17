import { describe, expect, it } from 'vitest';
import {
	Detached,
	DuplicateWorktree,
	FoundWorktree,
	GoneWorktree,
	MisnamedWorktree,
	MissingWorktree,
	OpenableWorkspace,
	type WorktreeEntry
} from './worktree.model.ts';
import { classifyWorktrees } from './worktrees.decide.ts';
import { BranchName, FolderName, InvalidValue, WorktreePath } from './workspace-name.values.ts';

const parsed = <T>(value: T | InvalidValue): T => {
	if (value instanceof InvalidValue) throw new Error('값을 읽지 못했다');
	return value;
};

const listed = (folder: string, path: string, branch: string | null, gone = false): FoundWorktree | GoneWorktree => {
	const args = [
		parsed(FolderName.parse(folder)),
		parsed(WorktreePath.parse(path)),
		branch === null ? new Detached() : parsed(BranchName.parse(branch))
	] as const;
	return gone ? new GoneWorktree(...args) : new FoundWorktree(...args);
};

const shown = (entry: WorktreeEntry): [string, string, string] => {
	if (entry instanceof OpenableWorkspace) return ['열 수 있음', entry.name.text, entry.path.text];
	if (entry instanceof DuplicateWorktree) return ['이름이 겹침', entry.name.text, entry.path.text];
	if (entry instanceof MisnamedWorktree) return ['이름 꼴이 틀림', entry.folder.text, entry.path.text];
	if (entry instanceof MissingWorktree) return ['폴더가 없음', entry.folder.text, entry.path.text];
	const unreachable: never = entry;
	return unreachable;
};

describe('워크트리 가르기', () => {
	it('폴더 이름의 꼴이 맞고 하나뿐인 워크트리는 열 수 있고, 차례는 이름 순이다', () => {
		const entries = classifyWorktrees([listed('zeta', '/w/zeta', 'z'), listed('alpha', '/w/alpha', 'feature/a')]);
		expect(entries.map(shown)).toEqual([
			['열 수 있음', 'alpha', '/w/alpha'],
			['열 수 있음', 'zeta', '/w/zeta']
		]);
	});

	it('폴더 이름의 꼴이 틀리면 열 수 없다', () => {
		expect(classifyWorktrees([listed('Draft_1', '/w/Draft_1', 'd')]).map(shown)).toEqual([['이름 꼴이 틀림', 'Draft_1', '/w/Draft_1']]);
	});

	it('폴더 이름이 같은 워크트리가 둘이면 둘 다 열 수 없다', () => {
		const entries = classifyWorktrees([listed('draft', '/b/draft', 'b'), listed('draft', '/a/draft', 'a'), listed('solo', '/a/solo', null)]);
		expect(entries.map(shown)).toEqual([
			['이름이 겹침', 'draft', '/a/draft'],
			['이름이 겹침', 'draft', '/b/draft'],
			['열 수 있음', 'solo', '/a/solo']
		]);
	});

	it('폴더가 없는 워크트리는 열 수 없고, 이름이 같아도 폴더가 있는 쪽을 막지 않는다', () => {
		const entries = classifyWorktrees([listed('draft', '/old/draft', 'a', true), listed('draft', '/new/draft', 'b')]);
		expect(entries.map(shown)).toEqual([
			['열 수 있음', 'draft', '/new/draft'],
			['폴더가 없음', 'draft', '/old/draft']
		]);
	});

	it('분리된 HEAD 의 워크트리도 열 수 있고 브랜치는 그대로 남는다', () => {
		const [entry] = classifyWorktrees([listed('loose', '/w/loose', null)]);
		expect(entry).toBeInstanceOf(OpenableWorkspace);
		expect(entry instanceof OpenableWorkspace && entry.branch).toBeInstanceOf(Detached);
	});
});
