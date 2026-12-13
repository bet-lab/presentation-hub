import { DEFAULT_INLINE_VIDEO } from '../../src/slices/bake/index.server.ts';
import type { ProbeOptions } from './bake-probe.ts';

// 오프라인 발표 시험이 따로 굽고 따로 도는 꼴 셋과, 그 가운데 관찰만 하는 꼴을 가르는 규칙.
// 실제 Safari 시험과 손 점검의 굽기가 함께 쓴다.

/** 굽는 꼴 하나. name 은 시험 이름이다(손 점검의 폴더 이름은 + 를 - 로 바꾼다) */
export type ProbeForm = { name: string; options: Pick<ProbeOptions, 'mode' | 'inlineVideo'> };

export const PROBE_FORMS: readonly ProbeForm[] = [
	{ name: 'inline+blob', options: { mode: 'inline', inlineVideo: 'blob' } },
	{ name: 'inline+data', options: { mode: 'inline', inlineVideo: 'data' } },
	// folder 는 영상을 옆 파일로 두므로 inlineVideo 를 쓰지 않는다
	{ name: 'folder', options: { mode: 'folder', inlineVideo: 'blob' } }
];

/**
 * 관찰만 하는 꼴인가. inline 의 두 영상 꼴 가운데 굽기의 기본값(DEFAULT_INLINE_VIDEO)이 아닌 쪽이다.
 * 그 꼴의 시험은 Playwright 의 `@observe`, Vitest 의 `observe` 꼬리표를 달고 관문에서 빠진다.
 */
export const isObserved = (form: ProbeForm): boolean =>
	form.options.mode === 'inline' && form.options.inlineVideo !== DEFAULT_INLINE_VIDEO;
