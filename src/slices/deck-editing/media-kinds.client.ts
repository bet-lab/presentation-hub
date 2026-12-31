/** 칸이 받는 매체와 파일의 형식을 가른다. 속성의 매체 칸과 무대가 함께 쓴다. */
import type { MediaFormats } from './ports.ts';

export type MediaKind = 'image' | 'video' | 'either';

const names: Record<string, string> = { jpeg: 'JPG', webp: 'WebP', 'svg+xml': 'SVG', webm: 'WebM', quicktime: 'MOV' };
const nameOf = (type: string) => { const [, name = ''] = type.split('/'); return names[name] ?? name.toUpperCase(); };

/** 그 칸이 받는 형식 */
export const typesFor = (kind: MediaKind, { types }: MediaFormats): string[] => types.filter((type) => kind === 'either' || type.startsWith(kind + '/'));

/** 받지 않는 형식을 알리는 글. 받는 형식을 함께 적는다 */
export function formatRefusal(kind: MediaKind, formats: MediaFormats): string {
	const said = (['image', 'video'] as const).filter((one) => kind === 'either' || kind === one)
		.map((one) => `${one === 'image' ? '그림은' : '영상은'} ${typesFor(one, formats).map(nameOf).join(', ')}`);
	return `넣을 수 없는 파일 형식입니다. ${said.join(', ')} 형식으로 넣으세요.`;
}
