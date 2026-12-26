// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { HubApp } from './apps/hub-server/compose.ts';
import type { ShellSettingsJson } from './slices/hub-shell/index.ts';

declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			hub: HubApp;
		}
		interface PageData {
			/** 맨 위 레이아웃이 싣는 허브 틀의 설정 */
			settings: ShellSettingsJson;
		}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
