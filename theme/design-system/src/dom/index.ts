// RUNTIME TWINS of the Astro components, for UI made in the browser from
// data (the /chat transcript draws its widgets from a stream of events).
// Each is a function from the component's props to an element with the
// component's exact markup and classes; the package's CSS is global, so the
// classes style it. A twin covers the props the runtime uses: see each file.
//
// They can't drift from the components: the /design-system catalogue renders
// each chat widget at build time from the components and beside it at
// runtime from these, and tests/ds-dom.spec.ts asserts the two trees match.
// Change a component's markup and that test fails until its twin follows.
//
// Text goes in as text nodes (./h.ts), never as HTML.
export { h, type Attrs, type Child } from "./h";
export { anchor } from "./anchor";
export { blockquote } from "./blockquote";
export { body } from "./body";
export { card, cardBody, cardHeader } from "./card";
export { chip } from "./chip";
export { figure } from "./figure";
export { mono } from "./mono";
export { readout, type ReadoutItem } from "./readout";
export { stat, stats } from "./stat";
export { newTabCue, visuallyHidden } from "./visually-hidden";
