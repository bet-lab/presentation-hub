// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { HubApp } from './apps/hub-server/compose.ts';
import type { Activity } from './platform/activity.server.ts';
import type { ShellSettingsJson } from './slices/hub-shell/index.ts';

declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			hub: HubApp;
			activity: Activity;
		}
		interface PageData {
			/** 맨 위 레이아웃이 싣는 허브 틀의 설정 */
			settings: ShellSettingsJson;
		}
		interface PageState {
			/** 목록에서 상세나 크게 보기를 열며 쌓은 방문 기록. 닫을 때 되짚는다 */
			opened?: true;
		}
		// interface Platform {}
	}
}

export {};
