import type { Locator } from "@playwright/test";

/**
 * A design token as the browser resolves it, in the same serialisation as a
 * computed style: `var(<name>)` set as `prop` on a probe inside `scope` (so a
 * token re-declared on a [data-palette] wrapper or a widget resolves as it does
 * there), read back, and the probe removed. Compare a rendered value with
 * this rather than with a copy of the token's value.
 */
export const token = (scope: Locator, name: string, prop = "color") =>
	scope.evaluate(
		(el, [name, prop]) => {
			const probe = document.createElement("span");
			probe.style.setProperty(prop!, `var(${name})`);
			el.append(probe);
			const value = getComputedStyle(probe).getPropertyValue(prop!);
			probe.remove();
			return value;
		},
		[name, prop],
	);
