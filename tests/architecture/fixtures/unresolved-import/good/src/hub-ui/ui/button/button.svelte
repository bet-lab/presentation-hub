<script lang="ts">
	// CLI 가 만든 부품의 import 꼴: .js 로 적은 .ts, 확장자 없는 이름, 상대 경로의 .js
	import { cn } from '$hub-ui/cn.js';
	import { cn as join } from '$hub-ui/cn';
	import { isMobile } from '$hub-ui/hooks/is-mobile.svelte.js';
	import { cn as near } from '../../cn.js';
</script>

<button class={cn(join('a'), near('b'))} data-mobile={isMobile()}>ok</button>
