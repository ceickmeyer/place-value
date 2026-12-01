<script lang="ts">
	import { onMount } from 'svelte';
	import type { LayoutProps } from './$types';
	let { children }: LayoutProps = $props();

	// iPad Safari (and Home Screen web apps) ignore user-scalable=no and will
	// pinch-zoom the whole page, top bar included. Block that: pinching is
	// handled by the board itself, which zooms only the work area.
	onMount(() => {
		const stop = (e: Event) => e.preventDefault();
		const opts = { passive: false };
		for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, stop, opts);
		return () => {
			for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.removeEventListener(t, stop);
		};
	});
</script>

{@render children()}
