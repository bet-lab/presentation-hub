import { createContext } from 'svelte';

type View = { label: string; href: string; current: boolean };

/** 틀이 주소를 정하고 목록의 도구 줄이 그린다. 주소와 작업 공간은 허브 인스턴스 사이에 공유하지 않는다. */
export const [toolbarViews, provideToolbarViews] = createContext<() => { label: string; links: readonly View[] }>();
