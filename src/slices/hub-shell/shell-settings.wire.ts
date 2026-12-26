// 경계. 허브 틀의 레이아웃이 요청의 쿠키 글을 받아 틀의 설정으로 읽는다. 서버가 이 값으로 첫 그림을 그린다.
import { SidebarWidth } from './sidebar-width.values.ts';

/** 틀의 설정. open 은 사이드바의 펼침, editOpen 은 덱 편집 화면에서의 펼침, width 는 사이드바의 너비(px)다 */
export type ShellSettingsJson = { open: boolean; editOpen: boolean; width: number };

const WHOLE_NUMBER = /^[0-9]{1,6}$/;

/**
 * 쿠키 글(없으면 undefined)에서 틀의 설정을 읽는다. 펼침은 사이드바 부품이 적은 값이 'false' 일 때만 접힘이고, 덱 편집 화면에서는 거기서
 * 펼친 적이 있을 때('true')만 펼침이다.
 * 너비는 0 이상의 정수 글만 읽고 범위 밖이면 가까운 끝으로 맞춘다. 없거나 정수 글이 아니면 처음 너비다
 */
export function readShellSettings(open: string | undefined, width: string | undefined, editOpen?: string): ShellSettingsJson {
	const stored = width !== undefined && WHOLE_NUMBER.test(width) ? SidebarWidth.clamped(Number(width)) : SidebarWidth.DEFAULT;
	return { open: open !== 'false', editOpen: editOpen === 'true', width: stored.px };
}
