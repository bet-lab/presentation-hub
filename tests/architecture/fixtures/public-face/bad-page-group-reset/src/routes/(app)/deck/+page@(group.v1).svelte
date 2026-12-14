<script lang="ts">
	import { scan } from '../../../slices/a/index.server.ts';

	const scenes = scan();
</script>

<p>{scenes}</p>
