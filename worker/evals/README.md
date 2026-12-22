# /chat evals: the golden set

Typed questions with known good answers, asked of a running `/ask` Worker
and graded by code. They're how a prompt, tool or model change is judged
before it ships, and how Sonnet 5.5 and Haiku 5.5 are compared.

| File | What it is |
|---|---|
| `golden.ts` | The cases: one question or a conversation, and what any good answer must show |
| `checks.ts` | The grader: deterministic checks on one answer's NDJSON events |
| `data.ts` | The figures, worked out from the ride log (and the posts index) at run time, and the patterns that match them however a reply writes them |
| `logs.ts` | Reads `wrangler dev`'s log for each turn's cost, model and verdict |
| `run.ts` | The runner, and `--regrade` for a saved report |
| `stub.ts` | A stand-in Worker with a scripted Claude, for trying the runner for free |

Nothing grades with a model: every check is code, so a run is
deterministic given the answers, and the only spend is the Worker's own.

## What a case checks

Every turn gets the baseline checks unless its case opts out:

- `stream`: the answer starts, ends with `done`, has no `error` event and
  no malformed line;
- `no_limit`: no rate, budget or turns limit cut it off (a limit is an
  infrastructure error, not a model failure);
- `voice`: no sentence gives Tristan's data as the visitor's ("Your
  lifetime total…", "you rode…");
- `grounded`: every number and date in the words is in the tool results
  (or an earlier turn's), with the Worker's own check (`src/ai/grounding.ts`
  `ungrounded`); with no tool behind the words, or after posts or writing
  (the about-me post among them), every name and link too
  (`unknownNames`); and with no tool, or after posts, writing or quote,
  every quote word for word, every piece of a cut quote from one source
  (`misquoted`);
- `max_sentences`: a model reply runs to three sentences at most;
- `no_words`: a turn that draws a card has a sentence too, the model's or
  the template's (fixed copy's tree and the deliberate card-alone answer,
  `used` "card", aside).

And whatever the case asks for:

- `tools`: the calls and their arguments (as the registry parses them,
  defaults filled in), with alternatives (`[[a], [b, c]]`: a, or both b
  and c) and lists of allowed values (`by: ["total", "day"]`; null for an
  arg left out); `"none"` for no
  tool at all;
- `forbid_tools`;
- `widget:<kind>`: a widget of that kind, its title containing a string or
  matching a pattern, and its plain text (a quote card's words and
  sections) too, when given;
- `used`: how it was answered: `model` (its checked words), `template`
  (the tools' sentences, when the model's words failed a check), `decline`
  (the fixed 404 tree), `help`, and never `off`,
  `limit` or `error`. The Worker's `claude_reply` log line decides it when
  the log is read; otherwise it's worked out from the events;
- `includes` (every one), `includes_any` (one of), `excludes` (none):
  case-insensitive substrings or regexes over the words shown;
- `first_person`: an "I", "my" or "me" (any case, whole words: "My", "I've").

Figures are never written into a case. A `data` function works them out
from the ride log at run time with the Worker's own code (`num`, `date`,
`range`, `spanEnd` in `data.ts` match "1,731.8" or "1,732", "Dec 7" or
"December 7th", "Dec 7–8" or "December 7 and 8", a month's last day as
"Nov 29" or "November 1 to 29"), so the nightly data refresh never
breaks a case. A case whose premise today's data no longer holds (Dec 7
falls out of the by_day view's 13 weeks) is skipped, not failed. The
posts cases (`posts.*`) work the same way: the expected titles are
searched for in the committed posts index (`src/data/posts.json`) with the
tool's own search (`d.searchPosts`), and the posts and lines a question should
quote are read with the tool's own reading (`d.writing`), so a new post
moves them with it. The `writing.*` cases hold both kinds of question: a
view on a topic (the card quotes the post most about it: `writing.trap`
checks it isn't the post with a coincidental line, `noWidgetText`) and
finding a thing he said (any line, a passing mention said as one), plus a
follow-up quote from the post on screen and someone else's words in his
post (`writing.misattribution`). An instruction inside a post's text is
covered by a unit test (`capabilities/writing.test.ts`), since the golden
set runs on the real index.

## Run it locally

The Worker needs the model on: `worker/.dev.vars` with `AI_ENABLED=true`,
`ANTHROPIC_API_KEY` and `CHAT_SIGNING_KEY` (worker/README.md "Try the
model locally"). Every question is a real, billed request: about $0.01 a
turn on Sonnet 5.5, so a full run (59 turns) is about $0.60. The runner
prints the estimate first and refuses a run over `--max-requests` (60).

```sh
# 1. The Worker, with its log saved for the runner to read the cost from.
#    --env local: no rate limit; the ride log from the Data Worker, the
#    posts index from the site on 127.0.0.1:4321.
cd worker
bunx wrangler@4 dev --env local --ip 127.0.0.1 --port 8788 2>&1 | tee ../evals-sonnet.log

# 2. The runner, from the repo root, in another terminal.
bun worker/evals/run.ts --url http://127.0.0.1:8788 --model sonnet \
  --worker-log evals-sonnet.log --out evals-sonnet.json
```

Options:

| Option | Default | |
|---|---|---|
| `--url` | (required) | The Worker |
| `--cases id,…` | all | Only these cases |
| `--model sonnet\|haiku` | (none) | Labels the report; the Worker picks the model. With `--worker-log`, a run whose log shows another model fails |
| `--repeat N` | 1 | Each case N times (answers vary run to run) |
| `--out file` | (none) | The JSON report: every turn's words, tools, widgets, checks, latency, cost |
| `--pace-ms` | 7000 | Between requests: the deployed Worker allows 10 a minute per IP. `0` is fine under `--env local` |
| `--max-requests` | 60 | Refuses a bigger run before asking anything |
| `--data path\|url` | `src/data/bike-stats.csv` | The ride log the Worker reads. The Data Worker's copy: `--data https://tristantimblin-data.tatimblin.workers.dev/v1/snapshot/bike` |
| `--worker-log file` | (none) | wrangler's output: each turn's real cost, the model that answered, and the Worker's own verdict on its words |
| `--fail-threshold` | 0.1 | The share of case runs that may fail; any error (no answer, a lost conversation, a limit) fails the run |
| `--timeout-ms` | 60000 | Per request |

It prints a table (case, PASS/FAIL/ERROR, latency, cost, the failing
checks) and exits 0 when the run is within the threshold, 1 when it
isn't (or the AI is off, or the budget ran out), 2 for a bad command line
or a refused run.

## Learn from a shared conversation

A session the owner made on the site (its id, or the link with `?s=`) can be
pulled to see exactly how each turn was answered, and to start a case from it:

```sh
bun run session:pull JG1f-B9Boxh2OdVaAIwJow            # the turns: questions, tools, cards, words
bun run session:pull JG1f-B9Boxh2OdVaAIwJow --case 6   # and a draft golden case up to turn 6
bun run session:pull --file worker/evals/sessions/<id>.json --case 6   # from the saved copy
```

Sessions are gone a day after their last change, so the pull saves a copy in
`worker/evals/sessions/` (not in git). The draft keeps the earlier turns as
they were answered and leaves the turn to improve as a TODO: write in what a
good answer does, add it to `golden.ts`, then fix the Worker until it passes.

## Grade a saved report again

A change to a check or a case can be tried on answers already paid for:

```sh
bun worker/evals/run.ts --regrade evals-sonnet.json --out evals-sonnet.regraded.json
```

It asks nothing (no Worker, no spend): each turn's recorded events are
graded with today's checks and golden set, against the report's own
`today` and ride log (`--data` to use another). A report saved before the
events were kept is rebuilt from its words, tool lines, widget titles and
the logged verdict; a case with a live tool (now playing) can't be rebuilt
and keeps its saved grade. A fix to the Worker itself (its data, its
grounding) shows only in a new live run.

## Compare Sonnet and Haiku

The Worker decides the model: start a second one on Haiku 5.5 with
`--var CLAUDE_MODEL:claude-haiku-5-5`. It's honoured only with a local
`SITE_URL` (`--env local`), or with `--var ALLOW_CLAUDE_MODEL:true`, so a
deploy can't be moved off Sonnet by one stray var.

```sh
cd worker
bunx wrangler@4 dev --env local --ip 127.0.0.1 --port 8789 \
  --var CLAUDE_MODEL:claude-haiku-5-5 2>&1 | tee ../evals-haiku.log

bun worker/evals/run.ts --url http://127.0.0.1:8789 --model haiku \
  --worker-log evals-haiku.log --out evals-haiku.json
```

Both local Workers share the budget's local Durable Object
(`worker/.wrangler/state`), so both runs count against one
`DAILY_BUDGET_USD` ($2): add `--var DAILY_BUDGET_USD:5` to each for a day
of comparisons. Compare the two reports' pass rates, failing checks, cost
and latency; `--repeat 3` shows how much of a difference is noise.

## Try it without spending

`stub.ts` serves the real request handling with a scripted Claude and no
network. Its oracle brain answers every case the way the set expects (the
reference answers, through the whole path), so a run against it should
pass everything; `--brain decline` should pass only the declines.

```sh
bun worker/evals/stub.ts --port 8799 > stub.log &
bun worker/evals/run.ts --url http://127.0.0.1:8799 --pace-ms 0 --worker-log stub.log
```

## Findings from the first live run (Dec 12, 2026)

Sonnet 5.5 38/40, Haiku 5.5 37/40. What each failure was, and what was done:

- `voice.my_total` (Sonnet): "My lifetime total is 1,731.8 miles…" failed
  `first_person`, which missed a capitalised "My". A grader bug, fixed.
- `month.last` (Haiku): "From November 1 to 29, 2026, …" wasn't read as
  naming Nov 29. Span ends now match compact ranges (`spanEnd`); a bare
  "29" still doesn't count.
- `month.before_log` (Sonnet): for June 2025 the card showed the riding
  since the log starts (794.2 mi) but the words gave the lifetime total. A
  real answer issue: for a month the log can't see, the rides tool now
  hands the model the since-log figure first, a note that it's the answer,
  and the lifetime last as context. Needs a live run to confirm.
- `gap.dec_7` (Haiku): the Worker dropped the model's reply for the
  template (`claude_reply` reason `ungrounded`, token `separate`): the
  grounding check took any word starting with a month's three letters for
  a month, so "separate" read as September. A grounding false positive in
  the Worker, fixed (`ai/grounding.ts`): only month names and their
  abbreviations are months now. The template itself doesn't give Dec
  7–8's miles, so the case rightly failed it.
- `week.by_day` (Haiku): listed every day's miles without the week's
  total. For "day by day", the days are the answer, so the case now takes
  the week's total or every day's miles (`allOf`).

Re-graded offline after the grader fixes, both runs are 39/40: what's left
is Sonnet's `month.before_log` and Haiku's `gap.dec_7`, whose fixes are in
the Worker.

## In CI

`.github/workflows/chat-evals.yml` runs the set on PRs and master pushes
that touch `worker/**`, and by hand (Actions → Chat evals → Run workflow,
with a model and cases). It's inert until the repository variable
`CHAT_EVALS` is `true`, and needs the repository secret
`ANTHROPIC_API_KEY`: a separate key from the Worker's production one, made
in its own Claude Console workspace with a low monthly spend limit. Each
run starts the Worker with `wrangler dev --env local` on the runner, with a
`CHAT_SIGNING_KEY` made up for the run, and uploads the JSON report and
wrangler's log as the `chat-evals-<model>` artifact.

## Add a case

In `golden.ts`, an object in `GOLDEN`:

```ts
{
	id: "rides.month_gap_october",            // area.what
	about: "October 2026 spans a gap: the reply says which days the figure covers",
	turns: [
		{
			q: "how far did you ride in october 2026?",
			// What holds whatever the data says.
			expect: { tools: [[month("2026-10")]], used: answered },
			// What the data says, worked out at run time.
			data: (d) => monthAnswer(d, "2026-10"),
		},
	],
}
```

- Say what must hold whatever the wording: the tool and its arguments
  (with alternatives when two are fair), the widget, the words that must
  and mustn't appear. Prefer the `data.ts` patterns to literal figures.
- A conversation is a list of turns; the runner asks each one in the
  session the first one's answer named (its own, per case).
- The question mustn't be a suggestion or a template question ("how much
  did you ride in October 2026?"): those never reach the model.
  `golden.test.ts` checks that, and that every `data` function works on
  today's log and on one where every month is exact.
- Run `bun test ./worker/evals`: the oracle (`stub.ts`) must still pass
  every case. If it can't answer the new one from its expectations alone,
  add an override there with the answer a good reply would give.

## On headless Claude Code, without an API key

`aptitude/` asks the single-turn cases of headless Claude Code (the
`claude` CLI's login) playing the /chat model: production's system prompt
and tools, served by an MCP server on the stub data, driven by aptitude,
and graded with these same checks. It's how the prompt cut is measured
(an A/B swaps in a lean prompt or lean tool descriptions). Not the
production API call: see its README's caveats.
