<script lang="ts">
	import { scan } from './scan.server.ts';

	const scenes = scan();
</script>

<p>{scenes}</p>
