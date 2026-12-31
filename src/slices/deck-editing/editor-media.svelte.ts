import { createContext } from 'svelte';
import type { MediaFormats } from './ports.ts';

/** 편집기가 받는 파일의 형식. 배선이 매체를 저장하는 쪽의 목록을 넣는다. */
export const [editorMedia, provideEditorMedia] = createContext<MediaFormats>();
