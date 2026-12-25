// 발표자가 이 창에서 정한 것을 이 브라우저에 기억한다. 저장소를 막은 브라우저에서는 기억하지 못할 뿐 창은 그대로 쓴다.

/** 이름으로 글을 꺼내고 적는다. null 을 적으면 지운다 */
export type Memory = { get(name: string): string | null; set(name: string, value: string | null): void };

/** 실제 Storage 에서 쓰는 면 */
export type MemoryStorage = {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
};

/** 기억하지 않는 쪽. 저장소를 넘기지 않은 배선과 시험이 쓴다 */
export const FORGETFUL: Memory = { get: () => null, set: () => undefined };

export function browserMemory(win: { readonly localStorage?: MemoryStorage }): Memory {
	const key = (name: string): string => `ph-presenter:${name}`;
	return {
		get: (name) => {
			try {
				return win.localStorage?.getItem(key(name)) ?? null;
			} catch {
				// 저장소를 막은 브라우저는 창의 칸을 읽는 것부터 던진다
				return null;
			}
		},
		set: (name, value) => {
			try {
				if (value === null) win.localStorage?.removeItem(key(name));
				else win.localStorage?.setItem(key(name), value);
			} catch {
				// 적지 못해도 이 창에서는 정한 대로 쓴다
			}
		}
	};
}
