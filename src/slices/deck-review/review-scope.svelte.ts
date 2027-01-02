import { createContext, type Component } from 'svelte';
import type { ChangesJson } from './changes.wire.ts';

/** 관리 창과 같은 요약을 보여 주고, 그 창에서 돌아오면 보던 덱과 장면을 계속 쓴다. */
export type ScopeParts = {
	Scope: Component<{ changes: ChangesJson; display?: 'bar' | 'summary' | 'confirm' | 'settings' }>;
	manager: {
		attach(review: {
			name: string;
			scope(): ChangesJson | null;
			canApprove(tag: string): boolean;
			approve(): void;
			back(tag: string): void;
			recheck(): void;
		}): () => void;
		open(trigger: HTMLElement): void;
	};
};
export const [reviewScope, provideScope] = createContext<ScopeParts>();
