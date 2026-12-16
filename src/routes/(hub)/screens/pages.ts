// 허브의 페이지 목록. 사이드바와 명령 팔레트가 이 한 파일을 읽는다(설계 14절).
// href 가 null 인 페이지는 아직 이 틀 안에 화면이 없어, 눌러도 이동하지 않는다.
import ClapperboardIcon from '@lucide/svelte/icons/clapperboard';
import GalleryVerticalEndIcon from '@lucide/svelte/icons/gallery-vertical-end';
import ImagesIcon from '@lucide/svelte/icons/images';
import InboxIcon from '@lucide/svelte/icons/inbox';
import LibraryIcon from '@lucide/svelte/icons/library';
import PaletteIcon from '@lucide/svelte/icons/palette';
import type { Component } from 'svelte';

export type HubPage = {
	id: string;
	label: string;
	/** 이 페이지의 라우트. 주소가 이 라우트의 경로로 시작하면 지금 페이지다 */
	href: '/(hub)/decks' | null;
	icon: Component<{ class?: string }>;
};

export const PAGES: readonly HubPage[] = [
	{ id: 'decks', label: '덱', href: '/(hub)/decks', icon: GalleryVerticalEndIcon },
	{ id: 'scenes', label: '장면', href: null, icon: ClapperboardIcon },
	{ id: 'library', label: '참고', href: null, icon: LibraryIcon },
	{ id: 'themes', label: '테마', href: null, icon: PaletteIcon },
	{ id: 'assets', label: '애셋', href: null, icon: ImagesIcon },
	{ id: 'requests', label: '요청', href: null, icon: InboxIcon }
];

/** 주소의 경로가 그 페이지 안인지. 끝 슬래시가 있든 없든 같게 본다 */
export const isCurrentPage = (page: HubPage, pathname: string): boolean => {
	if (page.href === null) return false;
	// 라우트 이름에서 묶음 폴더((hub))를 뺀 것이 주소의 경로다
	const root = page.href.replace(/\/\([^)]*\)/g, '');
	return pathname === root || pathname.startsWith(`${root}/`);
};
