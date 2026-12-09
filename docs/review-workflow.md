# Review workflow for agents

[AGENTS.md](../AGENTS.md) says how to build. This file says how to check what was built.
It is written down from the five review passes this project went through; what each of them
found is in [ai-workflow.en.md](ai-workflow.en.md) ([українською](ai-workflow.uk.md)).
Like `AGENTS.md`, it is addressed to an agent and kept in English.

## Why review in passes

An agent that reports "done" has run the checks it thought of. Green tests show that the code
does what its author expected; they say nothing about what the author did not think of. A
review pass asks one question the builder did not ask. In this project every pass found
something, and all tests were green before each of them.

## Your stance

You are reviewing as someone who did not write this code, even if you did. Assume it is wrong
somewhere and that the tests agree with the mistake. Your job in a pass is to find where, and to
prove it.

A pass is stronger when it is run by a session that has not seen the building: such a session
cannot fill gaps from memory. Here the same agent built and reviewed in one session, which is
why every pass starts from a written question and from the running application, not from what
the agent remembers having done.

## Rules for every pass

1. **One pass, one question.** Finish it before starting another.
2. **Start from the question, not from the code.** Write down what could be wrong first, then
   go and look. Reading code without a question confirms that it does what it does.
3. **Measure instead of reasoning.** Time the request, stop the container, send the broken
   body, count the database reads. Several findings here came from a number, not from an
   argument: ten seconds to stop a container, 160 seconds for one read, 12 seconds for 200 reads.
4. **Prove a finding before reporting it.** A finding is a failing test, a probe with an unsafe
   answer, or a measurement. "This looks fragile" is a question to investigate, not a finding.
5. **A finding ends in three places:** a fix, a test that fails without the fix, and a line in
   the document it belongs to (`docs/security.*.md`, `docs/decisions.*.md`,
   `docs/ai-workflow.*.md`).
6. **A mistake that can happen again becomes a rule** in `AGENTS.md`.
7. **Rebuild before checking in Docker** (`docker compose up --build`). An image built earlier
   passes the checks of earlier code.
8. **A fix that changes what the results endpoint returns is not yours to make alone.**
   Describe the case and the options, and ask.
9. **Report in the fixed shape** below, including what was not verified.
10. **The human chooses the next pass and decides when to stop.**

## The passes

Run them in this order, after the checks in `AGENTS.md` are green.

### 1. Security

**Question:** what works as intended and is still unsafe?

- **Read** every path a request takes, from the socket to the database and back to the screen:
  `src/server/app.ts`, `security.ts`, `validation.ts`, `store.ts`, then what the UI does with
  each value.
- **Ask of every input:** who can send it, how large can it be, what is it compared with, and
  where does it end up (SQL, log, screen)?
- **Ask of every read:** what does it cost, and who may ask for it? Reading needs no rights here.
- **Ask of every protection:** how would you get around it?
- **Run** `node scripts/review/security-probes.mjs`, `npm audit`, and the hostile data shapes in
  `test/domain/hostile-data.test.ts`. Time one read of a large race and writes interleaved with
  reads. Inspect the running container: user, file system, capabilities.
- **Record** in `docs/security.*.md`: the protection, the finding with its severity, or the
  open risk with what it would take to close it.

**Done when** every probe gets the safe answer, each finding has a test, and what stays open is
written down as open.

### 2. A reviewer on a clean machine

**Question:** does the repository keep every promise its README makes?

- Take a clean copy: no `node_modules`, no build output, no images built earlier.
- Follow the README literally: `docker compose up --build`, `./scripts/test.sh`,
  `./scripts/smoke.sh`, the `curl` example.
- Compare each statement in the README with the running application, one by one.
- Look at every page in a real browser at three widths: `python3 scripts/review/ui-check.py`.
- Stop the stack, start it again, and check what is still there.

**Done when** a person with thirty minutes and nothing but Docker can run the application and
its tests from the README alone, and nothing the README says turns out to be untrue.

### 3. Compliance with the task

**Question:** is every sentence of the task somewhere in the code, and does a test hold it there?

- Reread the task sentence by sentence. For each sentence name the file that implements it and
  the test that would fail without it. A sentence with no place is a finding.
- Reread your own code line by line with the task open next to it.
- Test the tests: `node scripts/review/mutants.mjs`. Every deliberate bug must be caught; a bug
  that survives is a rule no test pins.
- Send everything at once: `node scripts/review/load.mjs`.

**Done when** every sentence has a file and a test, and no deliberate bug survives.

### 4. Code review

**Question:** what would a reviewer object to although every test is green?

- Does the mandatory path depend on optional code?
- Do the types allow states that cannot exist?
- Does one module do several jobs?
- Is anything computed per request that could be computed once?
- Is every statement in the documents still true?

**Done when** each objection is either fixed or answered in `docs/decisions.*.md`.

### 5. Security again

The same as pass 1, on the code as it is after passes 2 to 4. A fix can become a weakness: here
the code review made every read of the results cost a recomputation, and this pass found it.

Repeat pass 1 after any pass that changed request handling, caching or structure.

## Report

```text
Pass:          <name>
Question:      <the one question of the pass>
Checked:       <what was read, what was run>
Found:         <for each: severity, what, how it was found, the fix, the test>
Not verified:  <what, and why not>
For the human: <decisions that could reasonably go either way>
```

Severity, as used in `docs/security.*.md`:

| Level | Meaning |
| --- | --- |
| High | results or stored data can be changed, or the application stopped, by someone with no rights |
| Medium | needs rights or effort, or degrades the application without changing results |
| Low | limited effect, or only under unusual conditions |
| Info | no effect today; removed so that it cannot grow into one |

## When to stop

- Every change made after a pass is code no pass has reviewed. Stop when another pass is
  expected to find less than its own changes would put at risk. That is the human's call. Here
  the work stopped after the second security review, which had found one weakness that the
  code review introduced.
- What the protocol or the design cannot fix stays open and is written down as an open risk,
  with what it would take.
- Before handing over, run `./scripts/smoke.sh` once more on a clean copy with freshly built
  images.

## What the passes found here

| Pass | Found | Recorded in |
| --- | --- | --- |
| Security | 10 findings, 2 of them high | `docs/security.*.md`, findings 1–10 |
| A reviewer on a clean machine | a README promise the default run did not keep; a clean-up command that stopped the whole stack | `docs/ai-workflow.*.md`, item 7 |
| Compliance with the task | a rule of the task missing from the code; an impossible date accepted; 3 of 30 deliberate bugs not caught | `docs/decisions.*.md` 2.6; `docs/ai-workflow.*.md`, items 8–10 |
| Code review | the mandatory endpoint depended on optional code; a type that allowed impossible states | `docs/ai-workflow.*.md`, items 11–12 |
| Security again | a way around the cross-site protection (DNS rebinding); reads that cost a recomputation each | `docs/security.*.md`, findings 16–20 |
