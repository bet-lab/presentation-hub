// 명령 팔레트의 「동작」 묶음. 어디로 가는 줄이 아니라 무엇을 하는 줄이다. 팔레트는 받은 차례대로 그리고, 고르면 닫은 뒤 run 을 부른다.
// 동작을 더하려면 이 목록에 한 줄을 넣거나, 화면이 지은 줄을 틀이 팔레트에 함께 넘긴다.
import ArchiveIcon from '@lucide/svelte/icons/archive';
import GitBranchIcon from '@lucide/svelte/icons/git-branch';
import MoonIcon from '@lucide/svelte/icons/moon';
import PlusIcon from '@lucide/svelte/icons/plus';
import RadioIcon from '@lucide/svelte/icons/radio';
import SunIcon from '@lucide/svelte/icons/sun';
import { mode, toggleMode } from 'mode-watcher';
import type { Component } from 'svelte';
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { counterpart } from './counterpart.svelte.ts';
import { DECKS } from './pages.values.ts';
import type { ShellWorkspaceJson } from './shell-workspace.wire.ts';
import { ViewQuery } from './view-query.values.ts';
import { currentViewSearch } from './view-state.svelte.ts';

export type PaletteAction = {
	/** 묶음 안에서 하나뿐인 이름 */
	name: string;
	/** 화면에 보이는 글 */
	label: string;
	/** 이름에 없어도 찾을 수 있는 말 */
	words: readonly string[];
	Icon: Component<{ class?: string }>;
	/** 내용을 고치는 일이다. 읽기 전용인 것을 알면 흐리게 두고 고르지 못하게 한다 */
	writes: boolean;
	run: () => void;
};

/** 어느 화면에서나 하는 동작. 최종본은 라이브에만 있고, 라이브로 가기는 작업 공간 화면에만 있다 */
export function shellActions(o: {
	workspace: ShellWorkspaceJson | null;
	/** 지금 경로 이름. 맞는 라우트가 없으면 null 이다 */
	routeId: string | null;
	/** 새 실험 창을 연다 */
	newExperiment: () => void;
}): PaletteAction[] {
	const { workspace, routeId } = o;
	const dark = mode.current === 'dark';
	return [
		{ name: 'new-deck', label: '새 덱', words: ['덱 만들기', '추가'], Icon: PlusIcon, writes: true, run: () => newDeck(workspace, DECKS.route.is(routeId)) },
		{ name: 'new-experiment', label: '새 실험', words: ['실험 만들기', '브랜치', '추가'], Icon: GitBranchIcon, writes: false, run: o.newExperiment },
		...(workspace === null ? [{
			name: 'finals', label: '최종본 목록', words: ['보관한 덱', '발표한 모습'], Icon: ArchiveIcon, writes: false,
			run: () => void goto(resolve('/(hub)/(live)/decks/finals'))
		}] : [{
			name: 'live', label: '라이브로 가기', words: ['실험 나가기'], Icon: RadioIcon, writes: false,
			run: () => void goto(resolve(counterpart().live))
		}]),
		{
			name: 'mode', label: dark ? '밝게 보기' : '어둡게 보기', words: ['화면 밝기 바꾸기', '밝은 모드', '어두운 모드', '다크 모드', '라이트 모드'],
			Icon: dark ? SunIcon : MoonIcon, writes: false, run: toggleMode
		}
	];
}

/** 덱 목록 화면이 ?new=1 을 보고 새 덱 창을 연다. 이미 그 화면이면 보던 목록의 꼴과 거르개를 지킨다 */
function newDeck(workspace: ShellWorkspaceJson | null, same: boolean): void {
	const { search } = ViewQuery.of(same ? currentViewSearch() : '').with('new', '1');
	void goto(workspace === null
		? resolve(`/(hub)/(live)/decks${search}`)
		: resolve(`/(hub)/w/[name]/decks${search}`, { name: workspace.name }),
		{ replace: same, shallow: same, reset: !same });
}
