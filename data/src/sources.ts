// Every data source, once. Adding one: a folder under src/, a migration, a
// line here, and its cron in wrangler.jsonc.

import { music } from "./music";
import { pageviews } from "./pageviews";
import type { Source } from "./source";

export const SOURCES: Source[] = [music, pageviews];
