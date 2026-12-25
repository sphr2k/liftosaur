// Upstream's animation library schedules a frame while it loads, and workerd allows no timer then.
globalThis.requestAnimationFrame = () => 0;
