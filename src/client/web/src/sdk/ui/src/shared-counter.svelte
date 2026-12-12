<script lang="ts">
import { sharedCounter } from "@sdk/state";
import Counter from "./counter.svelte";

// The same counter in every app: open two apps in two tabs and change it in either.
</script>

<div class="flex flex-col items-center gap-2">
  <Counter count={sharedCounter.value} onchange={(count) => sharedCounter.set(count)} />
  <span class="text-xs opacity-60">Shared by every app: change it here, watch the other tabs.</span>
</div>
