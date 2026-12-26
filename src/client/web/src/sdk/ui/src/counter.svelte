<script lang="ts">
import { m } from "@i18n/messages";
import type { CounterProps as Props } from "./props.ts";

let { initial = 0, count = $bindable(initial), onchange }: Props = $props();

function increment() {
	count += 1;
	onchange?.(count);
}

function reset() {
	count = 0;
	onchange?.(count);
}
</script>

<div class="card bg-base-200 shadow-md p-6 flex flex-col items-center gap-4">
  <span class="text-4xl font-mono font-bold">{count}</span>
  <div class="flex gap-2">
    <button
      type="button"
      class="btn btn-primary btn-sm"
      onclick={increment}
    >
      {m.counter_increment()}
    </button>
    <button
      type="button"
      class="btn btn-ghost btn-sm"
      onclick={reset}
    >
      {m.counter_reset()}
    </button>
  </div>
</div>
