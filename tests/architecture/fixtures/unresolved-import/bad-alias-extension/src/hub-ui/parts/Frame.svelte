<script lang="ts">
	import { cn } from '$hub-ui/cn.js';
	import { cn as join } from '$hub-ui/cn';
	import { cn as near } from '../cn.js';
</script>

<div class={cn(join('a'), near('b'))}>frame</div>
