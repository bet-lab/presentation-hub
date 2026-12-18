import { describe, expect, it } from 'vitest';
import { browserWorkspaceList } from './browser-list.wire.ts';
import { Detached, FoundWorktree, GoneWorktree } from './worktree.model.ts';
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

describe('브라우저로 가는 작업 공간 목록', () => {
	it('이름, 브랜치, 열 수 있는지, 열 수 없는 까닭을 싣고 경로는 싣지 않는다', () => {
		const entries = classifyWorktrees([
			listed('draft', '/repos/content/content-draft/draft', 'feature/draft'),
			listed('loose', '/repos/content/loose', null),
			listed('Draft_1', '/repos/content/Draft_1', 'upper'),
			listed('twin', '/repos/content/a/twin', 'first'),
			listed('twin', '/repos/content/b/twin', 'second'),
			listed('gone', '/repos/content/gone', 'gone', true)
		]);
		const list = browserWorkspaceList(entries);
		expect(list).toEqual({
			workspaces: [
				{ name: 'Draft_1', branch: 'upper', openable: false, blocked: '이름은 소문자·숫자·하이픈으로 64자까지 쓸 수 있습니다' },
				{ name: 'draft', branch: 'feature/draft', openable: true, blocked: null },
				{ name: 'gone', branch: 'gone', openable: false, blocked: '폴더가 없습니다' },
				{ name: 'loose', branch: null, openable: true, blocked: null },
				{ name: 'twin', branch: 'first', openable: false, blocked: '같은 이름의 폴더가 둘 있습니다' },
				{ name: 'twin', branch: 'second', openable: false, blocked: '같은 이름의 폴더가 둘 있습니다' }
			]
		});
		expect(JSON.stringify(list)).not.toContain('/repos/content');
		expect(JSON.stringify(list)).not.toContain('"path"');
	});

	it('워크트리가 없으면 빈 목록이다', () => {
		expect(browserWorkspaceList([])).toEqual({ workspaces: [] });
	});
});
