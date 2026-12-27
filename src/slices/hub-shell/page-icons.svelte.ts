// 페이지마다 그리는 아이콘. 사이드바와 명령 팔레트가 같은 아이콘을 쓴다.
// 값 파일(pages.values.ts)은 꾸러미를 들일 수 없어, 아이콘은 화면 쪽의 이 파일이 페이지 id 로 맞춘다
import ClapperboardIcon from '@lucide/svelte/icons/clapperboard';
import GalleryVerticalEndIcon from '@lucide/svelte/icons/gallery-vertical-end';
import PaletteIcon from '@lucide/svelte/icons/palette';
import ImagesIcon from '@lucide/svelte/icons/images';
import LayoutGridIcon from '@lucide/svelte/icons/layout-grid';
import LibraryIcon from '@lucide/svelte/icons/library';
import MessageSquareTextIcon from '@lucide/svelte/icons/message-square-text';
import type { Component } from 'svelte';
import type { PageId } from './pages.values.ts';

export const PAGE_ICONS: Record<PageId['name'], Component<{ class?: string }>> = {
	decks: GalleryVerticalEndIcon,
	slides: LayoutGridIcon,
	scenes: ClapperboardIcon,
	library: LibraryIcon,
	assets: ImagesIcon,
	themes: PaletteIcon,
	requests: MessageSquareTextIcon
};
