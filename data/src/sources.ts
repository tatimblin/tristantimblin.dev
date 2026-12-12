// Every data source, once. Adding one: a folder under src/, a migration, a
// line here, and its cron in wrangler.jsonc.

import { hevy } from "./hevy";
import { music } from "./music";
import type { Source } from "./source";

export const SOURCES: Source[] = [music, hevy];
