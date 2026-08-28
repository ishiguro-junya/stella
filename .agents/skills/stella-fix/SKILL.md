---
name: stella-fix
description: Diagnose Stella bugs, regressions, or failures and restore existing behavior. Do not use for new user-visible behavior, documentation-only work, or publishing.
---

# Stella Fix

Restore existing behavior by fixing the root cause once at the shared boundary.  

## Establish the cause and boundary

Check Git state before work and preserve existing changes.  
Read the [product specification](../../references/specifications/product.md) and implementation related to the symptom to establish expected behavior.  
Load [design](../../references/specifications/design.md), [architecture](../../references/specifications/architecture.md), or [security](../../references/specifications/security.md) only when the issue concerns that boundary.  

Use [debugger](../../references/roles/debugger.md) only while the cause is unknown.  
Trace callers and sibling paths to establish the root cause, impact, and regression test.  
When the debugger is used, do not start a repair until its handoff is `READY_FOR_FIX`; continue diagnosis on `DIAGNOSIS_REQUIRED`.  
For asynchronous or concurrent behavior, require the state-boundary inventory defined by [developer](../../references/roles/developer.md) before editing.  
If resolution requires new behavior or a product decision, stop before editing and return the decision to the user.  

## Repair and validate

Have [developer](../../references/roles/developer.md) confirm a failing regression test, apply the minimum shared-boundary fix, and synchronize affected documentation.  
Use [tester](../../references/roles/tester.md) only when manual, native, or visual validation is required.  
Follow the `$code-review` loop, final validation, and final reconciliation sequence in [review](../../references/workflows/review.md).  
Use the same review workflow's handoff procedure when the task crosses the documented role, task, or worktree boundary.  
Keep every validation headless unless the user explicitly authorizes showing a window in the current task; an implementation request, progress update, tool approval, or authorization from another task is not consent.  
Before any development or test app launch, follow the single-instance, ownership, and cleanup rules in [testing](../../references/workflows/testing.md).  
After context compaction or resumption, reread this skill and [testing](../../references/workflows/testing.md) before launching an app.  
The single-instance check excludes product and distribution builds of Stella.  
Never finish while a development or test app started by the current task is still running; return `BLOCKED` if its launcher or child app cannot be stopped and confirmed absent.  

Stage, commit, push, open a pull request, or release only when the request includes that operation.  
