import { createContext, type Component } from 'svelte';

/**
 * 지금 모습을 최종본으로 보관하는 단추. 편집 화면과 버전 고르기 화면은 무엇을 보관할지만 건네고, 창과 요청은 주입한 부품이 맡는다.
 * 최종본은 라이브에만 있어 작업 공간의 화면은 주입하지 않는다.
 */
type Keeper = Component<{
	deck: { id: string; title: string };
	/** 미룬 저장을 마친 판의 태그. 저장하지 못했으면 null 이다 */
	tag(signal: AbortSignal): Promise<string | null>;
	disabled?: boolean;
	icon?: boolean;
	variant?: 'ghost' | 'outline';
	class?: string;
}>;

const [read, provide, provided] = createContext<Keeper>();
export const provideEditorFinals = provide;
export const editorFinals = (): Keeper | null => provided() ? read() : null;
