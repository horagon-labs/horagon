// The dial flight by transform alone (M3, app/globals.css; spec §9: only transform and opacity
// animate). The browser's own cross-document view transition moves a paired snapshot by animating
// its group's transform, width, height and backdrop-filter together, and an effect that mixes
// size with transform runs on the main thread while the new page hydrates. This script, inline in
// every document's head (app/layout.tsx), rewrites that one effect once the transition is ready:
// the group keeps its end size, and the start size becomes a scale in the start transform. The
// snapshot inside the group is 100% of its width with an auto height, so a uniform scale by the
// width ratio draws exactly what the size animation drew, frame for frame, on the compositor.
// Timing stays the CSS one (240 ms out-expo), because only the keyframes are replaced.
//
// Step by step, for each running `::view-transition-group(…)` animation:
//   1. read its start keyframe (transform T0 and width W0, both written by the browser in px);
//   2. replace the keyframes with one start keyframe of T0 alone, so the end is the group's own
//      style (its end transform T1, its end size), and read that end width W1;
//   3. replace them again with T0 · scale(W0 / W1) as the start, with transform-origin 0 0
//      (globals.css), so the scaled box starts where and as large as the browser's box did.
// Under reduced motion no group animates (globals.css), so nothing is rewritten. A browser
// without `pagereveal` or with no transition never runs the body. A skipped transition rejects
// `ready`, and that rejection is caught here.

/** The inline script, kept small: it is in the HTML of every page. */
export const DIAL_FLIGHT_SCRIPT =
  'addEventListener("pagereveal",function(e){var t=e.viewTransition;t&&t.ready.then(function(){' +
  'for(var a of document.getAnimations()){var f=a.effect,p=f&&f.pseudoElement;' +
  'if(p&&p.indexOf("::view-transition-group(")==0){var k=f.getKeyframes()[0];' +
  'f.setKeyframes([{offset:0,transform:k.transform}]);' +
  'var s=parseFloat(k.width)/parseFloat(getComputedStyle(document.documentElement,p).width);' +
  'f.setKeyframes([{offset:0,transform:k.transform+" scale("+s+")"}])}}},function(){})})'

/** The request's CSP nonce, read from the policy proxy.ts puts on the request; null if none. */
export function nonceOf(policy: string | null): string | null {
  return policy?.match(/'nonce-([^']+)'/)?.[1] ?? null
}
