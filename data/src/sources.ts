// Every data source, once. Adding one: a folder under src/, a migration, a
// line here, and its cron in wrangler.jsonc (none for a source collected
// elsewhere, like amc).

import { amc } from "./amc";
import { bike } from "./bike";
import { github } from "./github";
import { hevy } from "./hevy";
import { music } from "./music";
import { pageviews } from "./pageviews";
import type { Source } from "./source";
import { volo } from "./volo";

export const SOURCES: Source[] = [music, github, hevy, pageviews, bike, amc, volo];
