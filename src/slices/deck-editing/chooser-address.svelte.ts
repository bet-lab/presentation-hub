import { createContext } from 'svelte';
import type { Address } from './editor-pins.svelte.ts';

/** 고르기 화면이 보는 슬라이드(segment)와 보는 방법(view)을 적는 주소 */
export const [chooserAddress, provideChooserAddress] = createContext<Address>();
