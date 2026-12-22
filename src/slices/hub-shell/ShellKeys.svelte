<!--
	틀의 단축키를 듣는다(허브 화면 계획 6.4절). 사이드바 부품의 맥락을 읽어야 하므로 사이드바 공급자 안에 그린다. 그리는 것은 없다.
	⌘B·Ctrl+B 는 부품도 듣는다. 부품은 key 가 b 인 누름만, 틀은 같은 물리 키의 나머지만 들어 한 누름에 한 번만 바뀐다(shortcuts.values.ts).
-->
<script lang="ts">
	import * as SidebarPart from '$hub-ui/ui/sidebar/index.ts';
	import { keyEventOf } from './key-press.client.ts';
	import { readKeyPress } from './key-press.wire.ts';
	import type { HubPage } from './pages.values.ts';
	import { shortcutFor } from './shortcut.decide.ts';
	import { FIND_REFERENCE, FIND_REQUEST, OPEN_PALETTE, OPEN_SHORTCUT_TABLE, TOGGLE_SIDEBAR, shortcutsOf } from './shortcuts.values.ts';

	let {
		current,
		paletteOpen = $bindable(false),
		tableOpen = $bindable(false)
	}: {
		/** 지금 페이지. 목록에 없는 주소면 null 이다 */
		current: HubPage | null;
		paletteOpen?: boolean;
		tableOpen?: boolean;
	} = $props();

	const sidebar = SidebarPart.useSidebar();

	const onkeydown = (event: KeyboardEvent): void => {
		// 틀이 연 층과 시트는 모두 대화창이다. 열린 동안 한 글자 단축키는 듣지 않는다
		const layerOpen = paletteOpen || tableOpen || document.querySelector('[role="dialog"]:not([data-state="closed"])') !== null;
		const hit = shortcutFor(readKeyPress(keyEventOf(event, layerOpen)), shortcutsOf(current));
		if (hit === OPEN_PALETTE) {
			event.preventDefault();
			tableOpen = false;
			paletteOpen = !paletteOpen;
		} else if (hit === OPEN_SHORTCUT_TABLE) {
			event.preventDefault();
			tableOpen = true;
		} else if (hit === FIND_REFERENCE || hit === FIND_REQUEST) {
			event.preventDefault();
			document.getElementById(hit === FIND_REQUEST ? 'request-search' : 'library-search')?.focus();
		} else if (hit === TOGGLE_SIDEBAR) {
			event.preventDefault();
			sidebar.toggle();
		}
	};
</script>

<svelte:window {onkeydown} />
