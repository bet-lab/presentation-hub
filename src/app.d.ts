// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { HubApp } from './apps/hub-server/compose.ts';

declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			hub: HubApp;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
