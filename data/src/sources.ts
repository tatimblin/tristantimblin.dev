// Every data source, once. Adding one: a folder under src/, a migration, a
// line here, and its cron in wrangler.jsonc.

import { github } from "./github";
import { music } from "./music";
import { pageviews } from "./pageviews";
import type { Source } from "./source";

export const SOURCES: Source[] = [music, github, pageviews];
