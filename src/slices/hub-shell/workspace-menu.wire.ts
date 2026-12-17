// 경계. 머리줄의 작업 공간 메뉴가 받은 작업 공간 목록(/workspaces.json)을 읽는다. 목록의 정본 꼴은 workspaces 의
// BrowserWorkspaceListJson 이다. 이 슬라이스가 쓰는 칸(이름, 브랜치, 열 수 있는지, 열 수 없는 까닭)만 읽고 나머지는 버린다.
import * as v from 'valibot';

/**
 * 메뉴의 작업 공간 한 줄. name 은 폴더 이름이라 하나뿐이지 않다. branch 는 분리된 HEAD 면 null 이다.
 * 열 수 있으면 blocked 가 null 이고, 열 수 없으면 그 까닭을 적은 문장이다
 */
export type MenuWorkspaceJson = { name: string; branch: string | null; openable: boolean; blocked: string | null };

const Workspace = v.union([
	v.object({ name: v.string(), branch: v.nullable(v.string()), openable: v.literal(true), blocked: v.null() }),
	v.object({ name: v.string(), branch: v.nullable(v.string()), openable: v.literal(false), blocked: v.string() })
]);
const WorkspaceList = v.object({ workspaces: v.array(Workspace) });

/** 받은 작업 공간 목록을 읽는다. 꼴이 틀리면 null 이다 */
export function readWorkspaceMenu(raw: unknown): MenuWorkspaceJson[] | null {
	const parsed = v.safeParse(WorkspaceList, raw);
	return parsed.success
		? parsed.output.workspaces.map(({ name, branch, openable, blocked }) => ({ name, branch, openable, blocked }))
		: null;
}
