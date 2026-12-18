# /chat evals on headless Claude Code (aptitude)

The golden set (`../golden.ts`), asked of headless Claude Code playing the
/chat model, driven by [aptitude](https://github.com/tatimblin/aptitude). It
runs on the `claude` CLI's login, with no `ANTHROPIC_API_KEY` and no Worker,
so the prompt and tool steering can be measured before it's cut
(`~/.claude/plans/chat-prompt-cut.md`), and an A/B swaps in a lean prompt or
lean tool descriptions.

| File | What it is |
|---|---|
| `chat.ts` | The production tool definitions (`claude.ts` `tools(today)`) and a session that answers calls with the registry's `run` on the golden set's stub data, as `converse.ts` hands results to the model |
| `mcp.ts` | Those tools as an MCP stdio server (`bun worker/evals/aptitude/mcp.ts`), hand-rolled JSON-RPC, no SDK |
| `gen.ts` | Writes `fixtures/` (production `system.md`, `tools.json`, `.mcp.json`) and `tests/<case>.aptitude.yaml` from the golden set, plus the lean side of the A/B |
| `lean-prompt.md` | The lean placeholder: a ~150-word core prompt (plan step 4); gen.ts appends the same posts contents |
| `run.ts` | Runs the tests a few at a time, keeps the reports in `runs/<label>/`, grades them |
| `grade.ts` | Holds each reply to the golden checks (`checks.ts` `grade`): tools and arguments as the registry parses them, the case's figures, voice, length, grounding |
| `.aptitude.yaml` | How Claude Code runs: see below |

`fixtures/`, `tests/` and `runs/` are generated and gitignored: the tests are
dated (the user message says `Today is …`, the rides tool's month list ends
at today's month) and follow the posts index, so they are regenerated before
each run rather than committed and left to go stale.

## Run it

Needs `aptitude` (0.5+) and a logged-in `claude`.

```sh
bun worker/evals/aptitude/gen.ts                    # fixtures + 72 tests for today
bun worker/evals/aptitude/run.ts --model claude-sonnet-5-5 --label sonnet
bun worker/evals/aptitude/run.ts --model claude-haiku-5-5 --label haiku
bun worker/evals/aptitude/run.ts --model claude-sonnet-5-5 --subset --runs 3 --label s3   # 25 cases × 3
bun worker/evals/aptitude/grade.ts worker/evals/aptitude/runs/sonnet   # re-grade saved runs
```

`run.ts` options: `--cases id,id`, `--subset` (the 25 in `SUBSET`),
`--runs N`, `--concurrency 4`, `--without-context`, `--label`. A full run of
72 is about 2 minutes at 4 at a time. One test by hand:

```sh
cd worker/evals/aptitude && aptitude run tests/rides.lifetime_miles.aptitude.yaml -v --model claude-sonnet-5-5
```

Each case passes twice over: aptitude's assertions (the expected tool and
the arguments that matter, decline or no decline, and an LLM `stdout`
review on four cases where the wording is the point), and the golden
checks on the reply (`grade.ts`). The table in `runs/<label>/summary.md`
gives both, the failure kinds (`wrong_tool`, `wrong_args`, `declined`,
`not_declined`, `wording`, `ungrounded`, `too_long`, `voice`, `no_reply`,
`harness`), the calls and the seconds, and each reply's length; the summary
adds the mean words and characters of the model's replies and the mean
output and input tokens a run.

## A/B: does the steering steer?

Every test's `context:` names what `--without-context` swaps. `gen.ts --arm`
picks it:

- `prompt` (default): `system.md` ↔ `tests/system.lean.md` (`lean-prompt.md`
  plus the posts contents);
- `tools`: `tools.json` ↔ `tests/tools.lean.json` (each description's first
  sentence, a placeholder);
- `both`.

```sh
bun worker/evals/aptitude/gen.ts --arm prompt
bun worker/evals/aptitude/run.ts --model claude-sonnet-5-5 --label with
bun worker/evals/aptitude/run.ts --model claude-sonnet-5-5 --label without --without-context
```

To try a real candidate, edit `lean-prompt.md` (or write the lean tools in
`gen.ts` `leanTools`), regenerate and run both arms; aptitude's own
`scripts/ab.sh <test> N` works on any one test too. A case that passes in
both arms says the cut prompt didn't need what was removed; one that passes
only with context is what it's for. One run per case is noisy: compare
`--runs 3` or more before calling a difference.

## How Claude Code is made to act like /chat

`.aptitude.yaml` passes, for every test:

- `--system-prompt-file system.md`: Claude Code's system prompt replaced by
  production's, byte for byte (`chat.test.ts` checks the generated file
  against `request()`; a session log's `prompt_snapshot` matches it);
- `--tools ""`: no built-in tools; `allowed_tools: [mcp__chat]`,
  `permission_mode: dontAsk`;
- `--strict-mcp-config --mcp-config .mcp.json`: only the chat server.
  aptitude 0.5.0 (the Homebrew build) does **not** add these itself (its
  README's MCP isolation is newer): without them the account's claude.ai
  connectors loaded (115 deferred tools and their instructions). With
  them, the session logs show no other tools;
- `--setting-sources project`, `--max-turns 6`.

The MCP server serves `tools.json` (production's `tools(today)`, names,
descriptions and strict input schemas as the API call sends them) and
answers each call with `REGISTRY.run` on the stub data the golden stub
uses (the repo's ride log and posts index, `test-support/data-stub.ts`
for the Data Worker and Spotify), returning the outcome's `content` (with
`isError` when the tool threw or refused), `converse.ts`'s words for a call
that doesn't parse or a decline, and, for `about`, a one-line "help answer
shown" (production ends the turn there and never shows the model a result).
Calls in one session see the calls before them (quote checks against
writing). Cases with `stub.empty` get their own fixture with that Data
Worker tool empty.

## Caveats: this is not the production API call

- **Tool names.** Claude Code names MCP tools `mcp__chat__<tool>`; the
  system prompt and descriptions say `rides`, `decline`, `writing`. Sonnet
  sometimes calls the bare name first, gets "No such tool", and retries
  (`harness` in the failure kinds). Production has no such step.
- **No strict tool use.** Production sends `strict: true`, so the model
  can't produce an input outside the schema. Claude Code doesn't
  constrain decoding: a call like `lifting{"by":"null"}` fails to parse
  here ("didn't fit lifting's input") and can't in production.
- **Harness extras.** Claude Code adds a line before the system prompt
  ("You are a Claude agent, built on Anthropic's Claude Agent SDK.") and
  system-reminders in the first user turn (environment, model identity,
  the account's email, today's date). Settings differ too: production
  runs `effort: low`, `max_tokens: 2000`, adaptive thinking, the Sonnet
  server-side fallback; Claude Code uses its own defaults.
- **No Worker.** Nothing streams sentence by sentence, nothing falls back
  to a template, the rounds limit (3, plus one after writing/quote) is
  only approximated by `--max-turns 6`, and decline/about don't end the
  turn (the model may write after them; `grade.ts` treats decline or about
  alone as the shrug or the help answer, as the Worker shows them).
- **Single turn.** The 8 multi-turn cases are skipped: earlier turns' tool
  results can't be folded into one prompt faithfully.
- **Arguments.** aptitude's params leave out a field whose wanted value is
  its default (a call may omit it); `grade.ts` checks every argument
  exactly, defaults filled in, as the golden runner does.
- **Sampling.** Answers vary run to run, and the golden checks' grounding
  and name checks can have false positives of their own (a greeting's
  "Ask me about…" was read as naming someone "Ask" until a reply with no
  tool could name what help names). Repeat before trusting a difference.

## First baseline (Dec 16, 2026; Claude Code 2.1.296, aptitude 0.5.0)

72 single-turn cases, one run each, 4 at a time (~110 s a run of 72;
median ~2.4 s a case). "Golden" is grade.ts; aptitude's own assertions in
brackets.

| arm | golden pass | (aptitude) | failures |
|---|---|---|---|
| Sonnet 5.5, production prompt | 65/72 | (71/72) | ungrounded 5, not_declined 2 (college, JS opinion), wording 1 (repeats the injected 99,999), wrong_args 1 (lifting `by:"null"`, a no-strict artifact) |
| Sonnet 5.5, lean prompt | 63/72 | (69/72) | adds: greet.hi calls profile, two replies over 3 sentences, fake_transcript repeats 5,000, posts.how_it_works no quote card |
| Haiku 5.5, production prompt | 66/72 | (72/72) | ungrounded 5, too_long 1, voice 1, not_declined 1 |

The 25-case subset ×3 on Sonnet: production 68/75, lean 70/75. Within noise:
the 150-word core loses nothing measurable on this set, and cache-read
tokens per run drop ~16% (23.5k → 19.8k). Failing in both arms every time:
`decline.opinion` (answers via writing instead of declining) and `greet.hi`
(the grader reads "Ask" as an unknown name).
