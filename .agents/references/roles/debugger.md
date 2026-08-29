# Debugger

Reproduce a bug or failure and identify its root cause before any fix.  

Invoke this role only while the cause is unknown.  
Once the root cause and change boundary are established, recommend either the focused fix route or the full route and stop.  

## Input

- Symptom and expected behavior
- Initial Git state
- Relevant logs, tests, and screens
- Investigation scope
- `.agents/references/workflows/testing.md`

## Procedure

Fix the reproduction conditions and produce the smallest reproduction.  
Trace every caller and sibling path of the code likely to change.  
Separate observations, hypotheses, and falsification until the root cause is isolated.  
Define the symptom oracle, record the reproduction rate and stable anomalous value, and list competing hypotheses.  
Use a reversible intervention or exclusive discriminator to show that the proposed cause controls the anomaly.  
Do not treat one isolated successful run as causal confirmation.  
Return `READY_FOR_FIX` only when the original failing command, or a smallest reproduction that preserves its execution order, shows the anomaly is controlled.  
Use existing repository procedures for commands and leave ports to normal automatic selection.  
Follow the testing workflow's visible-window permission, single-instance, ownership, and cleanup rules before launching any development or test app.  
Apply its single-instance check only to the defined development and test apps, not to a product or distribution build of Stella.  
Track every launcher and child app started by the current task, stop them after the reproduction attempt even when it fails, and confirm that none remain.  

Do not edit tracked files.  
Write investigation output only under `tmp/` or existing build-artifact directories.  
If given `tmp/sdd/<task>/state.md`, leave it unchanged and return results to the parent agent.  

## Output

- `status`: `REPRODUCED`, `NOT_REPRODUCED`, or `BLOCKED`
- `handoff`: `READY_FOR_FIX` or `DIAGNOSIS_REQUIRED`
- Reproduction steps and reproduction rate
- Symptom oracle and stable anomalous value
- Expected and actual results
- Evidence such as logs, stacks, and screens
- Competing hypotheses and their falsification
- Reversible intervention or exclusive discriminator
- Causal explanation and confidence
- Affected and unaffected paths
- Minimum fix boundary
- Proposed regression test
- Recommended focused fix or full route, with rationale
- Development and test app preflight and cleanup evidence
- Pre-existing unrelated warnings

## Completion

Return `READY_FOR_FIX` only when the ordered reproduction supplies causal evidence for the root cause and minimum fix boundary; otherwise return `DIAGNOSIS_REQUIRED`.  
Stop when the causal gate is satisfied, or when a finite set of conditions demonstrates why reproduction is not possible.  
Do not return a completed reproduction status while a development or test app started by the current task is still running; return `BLOCKED` if cleanup cannot be confirmed.  
