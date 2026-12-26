---
id: feature.core-board-and-mcp.acceptance_criteria
type: acceptance_criteria
feature: core-board-and-mcp
status: in_review # draft | in_review | verified | stale | deprecated
last_updated: 2026-12-26
---

# Board setup, everyday tasks and handoff — Acceptance Criteria

## 1. Scenario Coverage & Traceability Matrix

The active suite covers the approved Board-only scope. Historical IDs are reserved below.

| Scenario ID | Requirement | Summary | Status |
| --- | --- | --- | --- |
| `AC-01` | `FR-01` | List cards normalized into canonical stages and fields | Pending |
| `AC-02` | `FR-01` | Reading a card in an unmapped native column surfaces it transparently without crashing | Pending |
| `AC-03` | `FR-01` | Reject moving a card to an unmapped canonical stage | Pending |
| `AC-04` | `FR-01` | Cancellation leaves work blocked | Pending |
| `AC-05` | `FR-02` | Preserve fallback hints | Pending |
| `AC-06` | `FR-02` | Ignore stage directives in prose | Pending |
| `AC-07` | `FR-02` | Preserve human description text, links, and metadata when updating a card | Pending |
| `AC-08` | `FR-02` | Read malformed metadata | Pending |
| `AC-09` | `FR-02` | Protect damaged metadata | Pending |
| `AC-10` | `FR-02` | Reject a conditional update after a concurrent edit | Pending |
| `AC-11` | `FR-03` | Register only selected clients | Pending |
| `AC-12` | `FR-03` | Preview mode outputs planned setup changes without writing files | Pending |
| `AC-13` | `FR-03` | Doctor validates config, connectivity, stage mappings, permissions, and audit log | Pending |
| `AC-15` | `FR-04` | Keep stdio interoperable | Pending |
| `AC-21` | `FR-04` | No destructive delete tool exists on the MCP server under any access profile | Pending |
| `AC-22` | `FR-05` | Default to read-only | Pending |
| `AC-33` | `FR-06` | Resolve concurrent local starts | Pending |
| `AC-39` | `FR-07` | Record an authorized write | Pending |
| `AC-40` | `FR-07` | Record a failed write | Pending |
| `AC-41` | `FR-07` | Concurrent writes from multiple processes serialize cleanly without interleaved JSON lines | Pending |
| `AC-42` | `FR-07` | Block unaudited writes | Pending |
| `AC-43` | `FR-07` | Warn on an unrecorded outcome | Pending |
| `AC-44` | `FR-08` | Conformance reflects verified capabilities | Pending |
| `AC-45` | `FR-08` | Bound retries on transient reads | Pending |
| `AC-52` | `FR-09` | Capture a standalone task | Pending |
| `AC-53` | `FR-09` | Change effort independently | Pending |
| `AC-54` | `FR-09` | Read the plan from a child | Pending |
| `AC-55` | `FR-09` | Count cancelled tasks separately | Pending |
| `AC-56` | `FR-09` | Reject a parent outside the project | Verified: [test](../../../tests/epics-handoff.test.ts) |
| `AC-58` | `FR-10` | Resume from another client | Pending |
| `AC-59` | `FR-10` | Keep local fixes visible beside a PR | Pending |
| `AC-60` | `FR-10` | Preserve a checkpoint across ordinary comments | Pending |
| `AC-61` | `FR-10` | Reject incomplete handoff | Pending |
| `AC-63` | `FR-10` | Recover from an interruption | Pending |
| `AC-64` | `FR-10` | Keep phase separate from stage | Pending |
| `AC-69` | `FR-06` | Reassignment invalidates a previous owner | Pending |
| `AC-71` | `FR-04` | Prevent dependency cycles | Pending |
| `AC-75` | `FR-08` | Avoid duplicate writes | Pending |
| `AC-79` | `FR-09` | Separate plan and task | Pending |
| `AC-80` | `FR-10` | Reject imitation checkpoints | Pending |
| `AC-82` | `FR-04` | Remove a dependency | Pending |
| `AC-83` | `FR-02` | Distinguish best-effort checks | Pending |
| `AC-89` | `FR-03` | Default to embedded storage | Pending |
| `AC-90` | `FR-03` | Connect without provisioning | Pending |
| `AC-91` | `FR-03` | Filter setup modes | Pending |
| `AC-92` | `FR-03` | Preview service setup | Pending |
| `AC-93` | `FR-12` | Missing container runtime | Pending |
| `AC-94` | `FR-12` | Require a local runtime | Pending |
| `AC-95` | `FR-12` | Protect occupied resources | Pending |
| `AC-96` | `FR-12` | Require confirmation | Pending |
| `AC-97` | `FR-12` | Bootstrap a usable local board | Pending |
| `AC-98` | `FR-12` | Keep service private | Pending |
| `AC-99` | `FR-12` | Keep a working connection on failure | Pending |
| `AC-100` | `FR-12` | Reuse persistent data | Pending |
| `AC-101` | `FR-12` | Resume interrupted setup | Pending |
| `AC-102` | `FR-05` | Protect secrets | Pending |
| `AC-103` | `FR-08` | Reject unsupported operations | Pending |
| `AC-104` | `FR-04` | Finish the daily workflow | Pending |
| `AC-105` | `FR-03` | Avoid accidental migration | Pending |
| `AC-106` | `FR-06` | Report weak assignment guarantees | Pending |
| `AC-107` | `FR-12` | Avoid taking over another service | Pending |
| `AC-108` | `FR-12` | Reject an incomplete first login | Pending |
| `AC-109` | `FR-05` | Respect provider permissions | Pending |
| `AC-110` | `FR-03` | Preserve local work | Pending |
| `AC-111` | `FR-12` | Keep public signup disabled | Pending |
| `AC-112` | `FR-03` | Protect existing connections | Pending |
| `AC-113` | `FR-03` | Initialize from any directory | Pending |
| `AC-114` | `FR-12` | Offer native installation without Docker | Pending |
| `AC-115` | `FR-12` | Reject an unverified native package | Pending |
| `AC-116` | `FR-12` | Keep an unavailable installation intact | Pending |
| `AC-117` | `FR-03` | Find the local data file | Pending |
| `AC-118` | `FR-03` | Show the right backup procedure | Pending |
| `AC-119` | `FR-12` | Verify native startup without elevation | Pending |
| `AC-120` | `FR-06` | Resume under the same identity | Pending |
| `AC-121` | `FR-06` | Disclose shared account ownership | Pending |
| `AC-122` | `FR-06` | Protect a native assignment | Pending |
| `AC-123` | `FR-05` | Require an interactive transfer | Pending |
| `AC-124` | `FR-01` | Respect the selected view | Pending |
| `AC-125` | `FR-01` | Do not trust conflicting completion | Pending |
| `AC-126` | `FR-01` | Keep cancellation separate | Pending |
| `AC-127` | `FR-12` | Refuse ambiguous process reuse | Pending |
| `AC-128` | `FR-12` | Preserve the native service after setup | Pending |
| `AC-129` | `FR-12` | Require private initial access | Pending |
| `AC-130` | `FR-12` | Retrieve initial access privately | Pending |
| `AC-131` | `FR-03` | Identify storage for managed Vikunja | Pending |
| `AC-132` | `FR-08` | Qualify each installation independently | Pending |
| `AC-133` | `FR-07` | Keep user content out of the audit trail | Pending |
| `AC-134` | `FR-05` | Require restart after a profile binding changes | Pending |
| `AC-135` | `FR-03` | Preserve a profile of another setup kind | Pending |
| `AC-136` | `FR-03` | Preserve client configuration on unsafe registration | Pending |
| `AC-137` | `FR-01` | Read beyond the first Vikunja bucket page | Pending |
| `AC-138` | `FR-06` | Create tasks outside active work | Pending |
| `AC-139` | `FR-03` | Select SQLite by default | Pending |
| `AC-140` | `FR-03` | Select an accessible Vikunja project | Pending |
| `AC-141` | `FR-03` | Select a Kanban view | Pending |
| `AC-142` | `FR-03` | Hide the token while typing | Pending |
| `AC-143` | `FR-03` | Review the suggested stage mapping | Pending |
| `AC-144` | `FR-03` | Override a suggested bucket | Pending |
| `AC-145` | `FR-03` | Suggest a project key | Pending |
| `AC-146` | `FR-03` | Default the guided connection to read | Pending |
| `AC-147` | `FR-03` | Preview the selected MCP changes | Pending |
| `AC-148` | `FR-03` | Cancel guided setup before writes | Pending |
| `AC-149` | `FR-03` | Decline the guided setup plan | Pending |
| `AC-150` | `FR-03` | Preserve explicit and noninteractive behavior | Pending |
| `AC-151` | `FR-03` | Identify a profile update before confirmation | Pending |
| `AC-152` | `FR-12` | Show unavailable installation methods in the guide | Pending |
| `AC-153` | `FR-12` | Confirm installation and registration together | Pending |
| `AC-154` | `FR-03` | Show init-specific options | Pending |
| `AC-155` | `FR-03` | Show setup follow-up commands | Pending |
| `AC-156` | `FR-03` | Choose a different project key | Pending |
| `AC-157` | `FR-03` | Opt in to write access | Pending |
| `AC-158` | `FR-03` | Write to a guided SQLite board | Pending |
| `AC-159` | `FR-03` | Suggest a usable SQLite profile | Pending |
| `AC-160` | `FR-03` | Preserve guided reconnect access | Pending |
| `AC-161` | `FR-03` | Cancel at credential EOF | Pending |
| `AC-162` | `FR-12` | Choose another loopback port | Pending |
| `AC-163` | `FR-03` | Refuse a stale connection plan | Pending |
| `AC-164` | `FR-03` | Keep the activated board after registration failure | Pending |
| `AC-165` | `FR-12` | Resume after managed account creation | Pending |
| `AC-263` | `FR-12` | Save the native identity before readiness | Pending |
| `AC-264` | `FR-12` | Resume after a slow first start | Pending |
| `AC-265` | `FR-12` | Refuse a listener that does not match | Pending |
| `AC-166` | `FR-03` | Explain an empty project list | Pending |
| `AC-167` | `FR-03` | Keep an incompatible explicit profile | Pending |
| `AC-168` | `FR-03` | Report a failed registration | Pending |
| `AC-169` | `FR-03` | Report cancellation status before applying | Pending |
| `AC-170` | `FR-03` | Print one cancellation message | Pending |
| `AC-171` | `FR-03` | Preserve the active board on guided verification failure | Pending |
| `AC-172` | `FR-03` | Clean up a newly staged connection token | Pending |
| `AC-173` | `FR-03` | Protect saved credentials on failed connection setup | Pending |
| `AC-174` | `FR-03` | Refuse a stale confirmed Vikunja mapping | Pending |
| `AC-175` | `FR-03` | Skip prompts for explicit common selections | Pending |
| `AC-176` | `FR-03` | Show explicit common selections in the guided plan | Pending |
| `AC-177` | `FR-03` | Ask for a token in the guide when an environment token is set | Pending |
| `AC-178` | `FR-03` | Explain a rejected token | Pending |
| `AC-179` | `FR-03` | Offer another project without a Kanban view | Pending |
| `AC-180` | `FR-03` | Ask again after an invalid project key | Pending |
| `AC-181` | `FR-03` | Offer to leave an empty project selection | Pending |
| `AC-182` | `FR-03` | Explain how to retry a failed MCP registration | Pending |
| `AC-183` | `FR-03` | Keep the saved project key on reconnect | Pending |
| `AC-184` | `FR-03` | Keep the saved stage mapping on reconnect | Pending |
| `AC-185` | `FR-03` | Suggest afresh for a different binding | Pending |
| `AC-186` | `FR-03` | Show a changed project key | Pending |
| `AC-187` | `FR-03` | Show a changed stage bucket | Pending |
| `AC-188` | `FR-03` | Show a removed saved bucket | Pending |
| `AC-189` | `FR-03` | Offer only real Vikunja projects | Pending |
| `AC-190` | `FR-03` | Report unsupported credential storage early | Pending |
| `AC-191` | `FR-03` | Show MCP registration help | Pending |
| `AC-192` | `FR-03` | Choose with the arrow keys | Pending |
| `AC-193` | `FR-03` | Choose several clients with Space | Pending |
| `AC-194` | `FR-03` | Offer three providers first | Pending |
| `AC-195` | `FR-03` | Choose how to use Vikunja | Pending |
| `AC-196` | `FR-03` | Skip an unavailable option | Pending |
| `AC-197` | `FR-03` | Go back to the previous screen | Pending |
| `AC-198` | `FR-03` | Use the guide without color | Pending |
| `AC-199` | `FR-03` | Scroll a long list | Pending |
| `AC-200` | `FR-03` | Change the bucket of a stage | Pending |
| `AC-201` | `FR-03` | Open the next project page | Pending |
| `AC-202` | `FR-03` | Accept a private address over HTTP | Pending |
| `AC-203` | `FR-03` | Ask before remote HTTP | Pending |
| `AC-204` | `FR-03` | Decline remote HTTP | Pending |
| `AC-205` | `FR-03` | Use a consented remote address | Pending |
| `AC-206` | `FR-03` | Limit consent to the exact address | Pending |
| `AC-207` | `FR-03` | Treat lookalike names as remote | Pending |
| `AC-208` | `FR-03` | Script a private HTTP connection | Pending |
| `AC-209` | `FR-03` | Script a remote HTTP connection with consent | Pending |
| `AC-210` | `FR-03` | Complete an address without a scheme | Pending |
| `AC-211` | `FR-03` | Show an unencrypted connection in the plan | Pending |
| `AC-212` | `FR-03` | Show an unencrypted connection in doctor | Pending |
| `AC-213` | `FR-03` | Refuse a redirect | Pending |
| `AC-214` | `FR-03` | Stay readable in a narrow terminal | Pending |
| `AC-215` | `FR-03` | Explain where to create a token | Pending |
| `AC-216` | `FR-04` | Say when a list is cut off | Pending |
| `AC-217` | `FR-04` | Reach the remaining cards | Pending |
| `AC-218` | `FR-04` | Report a complete list | Pending |
| `AC-219` | `FR-04` | Reject an invalid offset | Pending |
| `AC-220` | `FR-01` | List cards in unmapped columns | Pending |
| `AC-221` | `FR-01` | Refuse unmapped as a destination | Pending |
| `AC-222` | `FR-03` | Name unmapped columns in doctor | Pending |
| `AC-223` | `FR-03` | Name unmapped columns in the setup summary | Pending |
| `AC-224` | `FR-03` | Report untested write access | Pending |
| `AC-225` | `FR-01` | Show an unset priority | Pending |
| `AC-226` | `FR-04` | Show help for one command | Pending |
| `AC-227` | `FR-04` | Show list filters in general help | Pending |
| `AC-228` | `FR-03` | Offer saved connections first | Pending |
| `AC-229` | `FR-03` | Set up something else | Pending |
| `AC-230` | `FR-03` | Pick one of several connections | Pending |
| `AC-231` | `FR-03` | Change only the mapping | Pending |
| `AC-232` | `FR-03` | Keep unmapped stages unmapped | Pending |
| `AC-233` | `FR-03` | Ask for a token when the address changes | Pending |
| `AC-234` | `FR-03` | Ask again after a rejected token | Pending |
| `AC-235` | `FR-03` | Replace the token by choice | Pending |
| `AC-236` | `FR-03` | Choose again after a project change | Pending |
| `AC-237` | `FR-03` | Offer another address when the server is unreachable | Pending |
| `AC-238` | `FR-03` | Apply nothing without a change | Pending |
| `AC-239` | `FR-03` | Cancel an update | Pending |
| `AC-240` | `FR-03` | Remove a replaced token | Pending |
| `AC-241` | `FR-03` | Keep a shared token | Pending |
| `AC-242` | `FR-03` | Recheck a saved connection before writing | Pending |
| `AC-259` | `FR-03` | List unapplied changes when leaving with Back | Pending |
| `AC-260` | `FR-03` | Leave at once with Back when nothing changed | Pending |
| `AC-261` | `FR-03` | Highlight Review and apply after a change | Pending |
| `AC-262` | `FR-03` | Say changes were not saved on Ctrl-C | Pending |
| `AC-243` | `FR-02` | Read formatted card text | Pending |
| `AC-244` | `FR-02` | Keep unformatted text as written | Pending |
| `AC-245` | `FR-02` | Show written text the same in Vikunja | Pending |
| `AC-246` | `FR-02` | Never turn text into formatting | Pending |
| `AC-247` | `FR-02` | Leave formatting alone on other edits | Pending |
| `AC-248` | `FR-02` | Warn when formatting is replaced | Pending |
| `AC-249` | `FR-02` | Read the metadata block after a Vikunja edit | Pending |
| `AC-250` | `FR-02` | Read earlier Board text | Pending |
| `AC-251` | `FR-04` | Sign a comment with app and model | Pending |
| `AC-252` | `FR-04` | Tell the same model apart in two apps | Pending |
| `AC-253` | `FR-04` | Refuse an unsigned MCP text | Pending |
| `AC-254` | `FR-04` | Keep the creator on a card | Pending |
| `AC-255` | `FR-04` | Sign CLI text on request | Pending |
| `AC-256` | `FR-04` | Leave a person's text unsigned | Pending |
| `AC-257` | `FR-04` | Give a signature no authority | Pending |
| `AC-258` | `FR-07` | Record the signature in the write history | Pending |
| `AC-266` | `FR-04` | Leave the description out of a list | Pending |
| `AC-267` | `FR-04` | Leave empty fields out of a row | Pending |
| `AC-268` | `FR-04` | Return the same rows from CLI and MCP | Pending |
| `AC-269` | `FR-04` | Keep a row small | Pending |
| `AC-270` | `FR-04` | Write lists without indentation | Pending |
| `AC-271` | `FR-04` | Show the filled fields in a row | Pending |
| `AC-272` | `FR-04` | Point from the list to the full card | Pending |
| `AC-273` | `FR-04` | Keep a provider warning in the list | Pending |
| `AC-274` | `FR-04` | Keep the text list unchanged | Pending |
| `AC-275` | `FR-04` | Write a full card without indentation in MCP | Pending |
| `AC-276` | `FR-09` | Make an ordinary task a parent | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-277` | `FR-09` | Create a card under an ordinary task | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-278` | `FR-09` | Make an ordinary task a parent through MCP | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-279` | `FR-09` | Put a card under a card that has a parent | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-280` | `FR-09` | Put an epic under another card | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-281` | `FR-09` | Reject a card as its own parent | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-282` | `FR-09` | Reject a direct child as the parent | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-283` | `FR-09` | Reject a card further below as the parent | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-284` | `FR-09` | Keep the current parent after a refusal | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-285` | `FR-09` | Refuse a parent when the check reaches its limit | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-286` | `FR-09` | Refuse a parent when a card above it cannot be read | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-287` | `FR-09` | Follow every parent made outside Board | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-288` | `FR-09` | Show progress on an ordinary parent | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-289` | `FR-09` | Count direct children only | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-290` | `FR-09` | Show no progress without children | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-291` | `FR-09` | Show only the direct parent as guidance | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-292` | `FR-09` | Read a cycle made outside Board | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-293` | `FR-09` | Describe a parent as any card in the help | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-294` | `FR-09` | Report a parent change that was saved in part | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-295` | `FR-09` | Report a second parent added at the same moment | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-296` | `FR-09` | Allow only one of two opposite changes | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-297` | `FR-09` | Warn about several parents | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-298` | `FR-09` | Refuse to change several parents | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-299` | `FR-09` | Accept a parent below a foreign cycle | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-300` | `FR-09` | Repair a cycle | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-301` | `FR-09` | Reject a missing parent | Verified: [test](../../../tests/epics-handoff.test.ts) |
| `AC-302` | `FR-09` | Create no dependency by grouping | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-303` | `FR-09` | Keep a parent open | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-304` | `FR-09` | Replace a parent | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-305` | `FR-09` | Remove a parent | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-306` | `FR-09` | Warn about an unreadable parent | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-307` | `FR-09` | Accept a parent at the limit | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-308` | `FR-09` | Keep the empty progress of an epic | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-309` | `FR-09` | Show no ratio for an incomplete list | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-310` | `FR-09` | Keep the JSON fields in the CLI | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-311` | `FR-09` | Keep the JSON fields in MCP | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-312` | `FR-09` | Describe a parent as any card in MCP | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-313` | `FR-09` | Use neutral headings on a card | Verified: [test](../../../tests/shared-card-suite.test.ts) |
| `AC-314` | `FR-09` | Refuse to remove several parents | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-315` | `FR-09` | Edit another field of a card with several parents | Verified: [test](../../../tests/card-parents.test.ts) |
| `AC-316` | `FR-03` | Explain an old Node.js version | Verified: [test](../../../tests/cli.test.ts) |
| `AC-317` | `FR-03` | Report an old Node.js version as JSON | Verified: [test](../../../tests/cli.test.ts) |
| `AC-318` | `FR-05` | Saved read profile caps `--access write` and `FABER_BOARD_ACCESS=write` | Pending |
| `AC-319` | `FR-05` | Saved read profile caps an older registered write MCP entry | Pending |
| `AC-320` | `FR-05` | Narrow a write profile to read-only at startup | Pending |
| `AC-321` | `FR-05` | Refuse registering write access for a read-only profile | Pending |
| `AC-322` | `FR-05` | Reject invalid `FABER_BOARD_ACCESS` on a read-only profile | Pending |
| `AC-323` | `FR-03` | Reject invalid SQLite project keys in setup and preview | Pending |
| `AC-324` | `FR-03` | Keep existing SQLite profiles working when `--project` is omitted | Pending |
| `AC-325` | `FR-01` | Reject card keys with surrounding spaces | Pending |

### Deprecated scenarios

Earlier workflow-specific tests remain in revision history. The following IDs are retired and cannot be reused.

- **Deprecated** · FR-02 · `AC-46`, `AC-49`, `AC-50`, `AC-51`, `AC-86`
- **Deprecated** · FR-03 · `AC-14`
- **Deprecated** · FR-04 · `AC-16`, `AC-17`, `AC-18`, `AC-19`, `AC-20`
- **Deprecated** · FR-05 · `AC-23`, `AC-24`, `AC-25`, `AC-26`, `AC-27`, `AC-28`, `AC-29`, `AC-30`, `AC-31`, `AC-32`, `AC-47`, `AC-68`, `AC-70`, `AC-72`, `AC-81`, `AC-84`, `AC-85`
- **Deprecated** · FR-06 · `AC-34`, `AC-35`, `AC-36`, `AC-37`, `AC-38`, `AC-48`, `AC-76`, `AC-77`, `AC-88`
- **Deprecated** · FR-08 · `AC-73`, `AC-74`
- **Deprecated** · FR-09 · `AC-57`, `AC-87`
- **Deprecated** · FR-10 · `AC-62`, `AC-78`
- **Deprecated** · FR-11 · `AC-65`, `AC-66`, `AC-67`

## 2. BDD Authoring Rules

Each scenario checks one observable result through the public CLI, MCP or setup interface. Run shared card scenarios against both providers. Use isolated disposable instances for provisioning tests. A pending scenario describes intended behavior.

Drive the guided SQLite, existing Vikunja and cancellation paths through a pseudo-terminal. Use disposable Vikunja v2.9.1 for the existing connection. Compare redirected runs against the pre-change CLI and run the full suite at minimum on macOS arm64 with Node.js 24. FR-08 platform qualification also applies.

## 3. Detailed BDD Scenarios

### FR-03 — Selection and connection

#### Scenario AC-11: Register only selected clients
- **GIVEN:** Two supported clients exist
- **WHEN:** The user selects one during setup
- **THEN:** Only that client receives a Board entry

#### Scenario AC-136: Preserve client configuration on unsafe registration
- **GIVEN:** A selected client configuration cannot be updated while preserving its other settings
- **WHEN:** The developer requests client registration
- **THEN:** Board refuses the update and leaves the file unchanged

#### Scenario AC-12: Preview mode outputs planned setup changes without writing files
- **GIVEN:** A clean environment with no existing board configuration
- **WHEN:** The user runs `faber-board init --preview`
- **THEN:** The CLI prints the planned config and client registration changes and exits with status 0 without creating or modifying any files on disk

#### Scenario AC-13: Doctor validates config, connectivity, stage mappings, permissions, and audit log
- **GIVEN:** A configured `@fabersep/board` installation
- **WHEN:** The user runs `faber-board doctor`
- **THEN:** The CLI reports explicit pass/warn/fail checks for config syntax, backend reachability, credential validity, stage mapping completeness, user-only file permissions, and audit log writability

#### Scenario AC-89: Default to embedded storage
- **GIVEN:** No container runtime or external account exists
- **WHEN:** The user accepts the default setup
- **THEN:** A persistent SQLite project is ready for use

#### Scenario AC-90: Connect without provisioning
- **GIVEN:** A developer has access to an existing Vikunja project
- **WHEN:** The developer connects and maps the existing columns
- **THEN:** No server or project resources are created or modified

#### Scenario AC-91: Filter setup modes
- **GIVEN:** A tested provider supports connection only
- **WHEN:** The installer lists its options
- **THEN:** No installation action appears for that provider

#### Scenario AC-92: Preview service setup
- **GIVEN:** A new Vikunja installation is selected in preview mode
- **WHEN:** Board displays the proposed resources
- **THEN:** No installation artifact is downloaded and no service starts

#### Scenario AC-105: Avoid accidental migration
- **GIVEN:** Two connections exist
- **WHEN:** The user switches the active connection
- **THEN:** No card is copied between providers

#### Scenario AC-135: Preserve a profile of another setup kind
- **GIVEN:** A named profile is already configured for a different provider or setup mode
- **WHEN:** The developer tries to initialize the new setup with that name
- **THEN:** The existing profile remains unchanged and setup reports a conflict

#### Scenario AC-110: Preserve local work
- **GIVEN:** The default board contains a task
- **WHEN:** The user repeats local initialization
- **THEN:** The original task is available under the same key

#### Scenario AC-112: Protect existing connections
- **GIVEN:** A remote address uses plain HTTP and the user has not consented to it
- **WHEN:** The user attempts to connect with scripted setup
- **THEN:** Board refuses before sending credentials

#### Scenario AC-113: Initialize from any directory
- **GIVEN:** The CLI was installed with `npm install -g @fabersep/board` and a local task exists
- **WHEN:** The user runs `faber-board init` in another project directory with the same defaults
- **THEN:** The original task remains available under its original key

#### Scenario AC-117: Find the local data file
- **GIVEN:** Local SQLite is active
- **WHEN:** The developer runs `faber-board doctor`
- **THEN:** The report identifies the absolute path of the active database

#### Scenario AC-118: Show the right backup procedure
- **GIVEN:** Vikunja is active and uses SQLite internally
- **WHEN:** Setup finishes
- **THEN:** The backup link points to the Vikunja procedure covering the database and attachments

#### Scenario AC-131: Identify storage for managed Vikunja
- **GIVEN:** A managed Vikunja connection is selected
- **WHEN:** The user runs `faber-board doctor`
- **THEN:** The report identifies the managed database and attachment locations

Automated guided setup checks are in the [terminal setup suite](../../../tests/init-guide.test.ts). The suite covers the SQLite default and next steps (AC-139, AC-155), real Vikunja selection and hidden token input (AC-140, AC-142, AC-146, AC-177), cancellation (AC-148, AC-149, AC-161, AC-169, AC-170), dedicated help (AC-154), and explicit choices and registration failure (AC-164, AC-168, AC-175, AC-176, AC-182). Checks against an in-process stand-in server cover reconnect defaults and shown changes (AC-160, AC-183–AC-188), stale plans and staged-token cleanup (AC-163, AC-172–AC-174), token, project and key problems (AC-166, AC-178–AC-181), filtering of saved filters (AC-189), unsupported credential storage (AC-190) and registration help (AC-191). They also cover key selection, screens and appearance (AC-152, AC-192–AC-201, AC-214) and the address rule with token guidance (AC-112, AC-202–AC-212, AC-215). The [transport suite](../../../tests/vikunja-unit.test.ts) covers address classification and redirects (AC-202, AC-206, AC-207, AC-210, AC-213). POSIX terminal checks require Python 3. The real Vikunja check also requires the pinned v2.9.1 test archive.

#### Scenario AC-139: Select SQLite by default
- **GIVEN:** A clean environment has interactive input and output
- **WHEN:** The user runs bare `faber-board init`, presses Enter at provider selection and confirms setup
- **THEN:** A persistent Local SQLite project is active

#### Scenario AC-140: Select an accessible Vikunja project
- **GIVEN:** An existing Vikunja token can access several projects, including projects with identical titles
- **WHEN:** The user reaches project selection in guided setup
- **THEN:** Each accessible project is a separate entry with its title and ID shown

#### Scenario AC-141: Select a Kanban view
- **GIVEN:** The chosen Vikunja project has multiple Kanban views and a non-Kanban view
- **WHEN:** The user reaches view selection
- **THEN:** Only the project's Kanban views are selectable, with titles and IDs shown

#### Scenario AC-142: Hide the token while typing
- **GIVEN:** Guided setup has accepted a valid Vikunja URL
- **WHEN:** The user types the API token into the credential prompt
- **THEN:** No character of the entered token is echoed to the terminal

#### Scenario AC-143: Review the suggested stage mapping
- **GIVEN:** The selected Kanban view has recognized bucket names and no bucket matching at least one stage
- **WHEN:** The user reaches mapping review in guided setup
- **THEN:** The preview identifies suggested buckets and explicitly labels stages with no match

#### Scenario AC-144: Override a suggested bucket
- **GIVEN:** The guide displays a suggested bucket for a stage and another selectable bucket exists
- **WHEN:** The user replaces the suggestion and confirms setup
- **THEN:** The active connection uses the chosen bucket for that stage

#### Scenario AC-145: Suggest a project key
- **GIVEN:** The selected Vikunja project has an empty identifier and numeric ID 42
- **WHEN:** The user reaches project-key selection
- **THEN:** The guide suggests `VK42`

#### Scenario AC-146: Default the guided connection to read
- **GIVEN:** Guided setup is connecting an existing Vikunja with no access flag
- **WHEN:** The user accepts the access default and confirms
- **THEN:** The active connection has read access

#### Scenario AC-147: Preview the selected MCP changes
- **GIVEN:** The user chooses a subset of Claude Code, Codex and Antigravity in guided setup
- **WHEN:** The user reaches final confirmation
- **THEN:** The preview identifies the affected configuration paths only for the selected clients

#### Scenario AC-148: Cancel guided setup before writes
- **GIVEN:** The guide has collected settings for SQLite, an existing Vikunja connection or a qualified local install
- **WHEN:** The user presses Ctrl-C at a selection, credential or confirmation prompt
- **THEN:** The attempt leaves local files, client settings and provider resources unchanged

#### Scenario AC-149: Decline the guided setup plan
- **GIVEN:** The final setup plan is displayed
- **WHEN:** The user declines or closes the input
- **THEN:** Setup exits without applying the plan

#### Scenario AC-150: Preserve explicit and noninteractive behavior
- **GIVEN:** Matching fixtures are available for pre-change and revised commands
- **WHEN:** The user runs init with redirected input or output, `--json`, a provider-specific flag, `--preview` or `--yes`
- **THEN:** Except for the address rule (AC-112, AC-208–AC-210), for each invocation the revised invocation matches the previous CLI's behavior, standard output, standard error and exit status without entering the guide

#### Scenario AC-151: Identify a profile update before confirmation
- **GIVEN:** The chosen name belongs to an existing Vikunja connection profile and the selected project differs
- **WHEN:** The user reaches final confirmation
- **THEN:** The summary identifies the profile by name and states that its project binding will change

#### Scenario AC-154: Show init-specific options
- **GIVEN:** The CLI is installed
- **WHEN:** The user runs `faber-board init --help`
- **THEN:** Setup help lists every accepted init option, including `--profile`, `--project-key`, `--view` and `--map`

#### Scenario AC-155: Show setup follow-up commands
- **GIVEN:** The user successfully completes guided setup
- **WHEN:** The user reads the completion report
- **THEN:** The report suggests `faber-board doctor`, `faber-board list` and `faber-board mcp register`

#### Scenario AC-156: Choose a different project key
- **GIVEN:** The guide suggests `VK42` for a project with an empty identifier
- **WHEN:** The user enters `WORK` as the project key and confirms
- **THEN:** The active connection uses `WORK` as its project key

#### Scenario AC-157: Opt in to write access
- **GIVEN:** The token supports writes and the guided access prompt defaults to read
- **WHEN:** The user explicitly chooses write and confirms
- **THEN:** The active connection has write access

#### Scenario AC-158: Write to a guided SQLite board
- **GIVEN:** The user selected a new SQLite profile and opted into write access in the guide
- **WHEN:** The user confirms setup and runs `faber-board add` with a valid title
- **THEN:** The task is created in the starter project

#### Scenario AC-159: Suggest a usable SQLite profile
- **GIVEN:** A Vikunja profile is active and the default SQLite profile name is unused
- **WHEN:** The user selects SQLite in guided setup without a profile flag
- **THEN:** The guide suggests `local-sqlite`

#### Scenario AC-160: Preserve guided reconnect access
- **GIVEN:** An existing Vikunja connection profile has write access and no access flag is supplied
- **WHEN:** The user reconnects the same profile through the guide and accepts its access default
- **THEN:** The active profile retains write access

#### Scenario AC-161: Cancel at credential EOF
- **GIVEN:** The guide is waiting for a hidden Vikunja API token
- **WHEN:** The user closes standard input
- **THEN:** The CLI exits with cancellation status 1

#### Scenario AC-163: Refuse a stale connection plan
- **GIVEN:** Another process changes the profile named in a displayed connection summary
- **WHEN:** The user confirms the stale plan
- **THEN:** The guide reports a conflict without activating the stale plan

#### Scenario AC-164: Keep the activated board after registration failure
- **GIVEN:** The board activates and a selected client configuration becomes unwritable during registration
- **WHEN:** Guided setup finishes with a registration failure
- **THEN:** The verified board remains active

#### Scenario AC-166: Explain an empty project list
- **GIVEN:** An accepted token exposes no accessible Vikunja projects
- **WHEN:** Guided discovery lists projects
- **THEN:** The guide explains that project access is needed

#### Scenario AC-167: Keep an incompatible explicit profile
- **GIVEN:** An explicit profile name belongs to a different setup mode
- **WHEN:** The user selects an incompatible provider in the guide
- **THEN:** The guide reports a profile conflict before applying changes

#### Scenario AC-168: Report a failed registration
- **GIVEN:** Guided setup has activated its board but a selected client could not be registered
- **WHEN:** The command exits
- **THEN:** The command returns a nonzero status

#### Scenario AC-169: Report cancellation status before applying
- **GIVEN:** The guide is waiting for provider selection or final confirmation
- **WHEN:** The user presses Ctrl-C or Ctrl-D, closes input, or declines confirmation where applicable
- **THEN:** Each cancellation exits with status 1

#### Scenario AC-170: Print one cancellation message
- **GIVEN:** A guided setup plan is awaiting confirmation
- **WHEN:** The user declines the plan
- **THEN:** The CLI prints exactly one cancellation message

#### Scenario AC-171: Preserve the active board on guided verification failure
- **GIVEN:** Another board is active and a guided existing-Vikunja connection fails verification after confirmation
- **WHEN:** The guided setup exits
- **THEN:** The previous profile is still the active board

#### Scenario AC-172: Clean up a newly staged connection token
- **GIVEN:** A guided existing-Vikunja connection staged a new token and activation fails without any saved profile referencing the token
- **WHEN:** The guided setup exits
- **THEN:** The new token is absent from credential storage

#### Scenario AC-173: Protect saved credentials on failed connection setup
- **GIVEN:** An existing profile has a working token and a separate guided connection with a newly staged token fails to activate
- **WHEN:** The user reads the existing board through its saved profile
- **THEN:** The read succeeds using the saved credentials

#### Scenario AC-174: Refuse a stale confirmed Vikunja mapping
- **GIVEN:** The selected Kanban buckets change the proposed mapping while a guided existing-Vikunja summary is displayed
- **WHEN:** The user confirms that summary
- **THEN:** The connection is rejected as stale before activation

#### Scenario AC-175: Skip prompts for explicit common selections
- **GIVEN:** Both terminal streams are interactive and at least one of `--profile`, `--access` or `--mcp-client` supplies a valid selection with no guide-bypass flag
- **WHEN:** The user runs init and selects a compatible provider in the guide
- **THEN:** The prompt corresponding to each explicitly supplied value is skipped

#### Scenario AC-176: Show explicit common selections in the guided plan
- **GIVEN:** The user starts guided setup with a valid explicit profile, write access and one MCP client
- **WHEN:** The user reaches final confirmation
- **THEN:** The plan displays those explicit selections

#### Scenario AC-177: Ask for a token in the guide when an environment token is set
- **GIVEN:** An environment token is set and the user has entered an allowed address in guided existing-Vikunja setup
- **WHEN:** The guide proceeds to authentication
- **THEN:** The guide opens a hidden API token prompt

#### Scenario AC-178: Explain a rejected token
- **GIVEN:** The guide accepts an allowed Vikunja address but the server rejects the entered token
- **WHEN:** The user reads the failure
- **THEN:** The message explains how to retry with a valid token

#### Scenario AC-179: Offer another project without a Kanban view
- **GIVEN:** The selected project has no Kanban view and another accessible project exists
- **WHEN:** The guide checks views
- **THEN:** The guide offers to select another project

#### Scenario AC-180: Ask again after an invalid project key
- **GIVEN:** The guided project-key prompt is open
- **WHEN:** The user enters a key containing a space
- **THEN:** The guide asks for a valid key again

#### Scenario AC-181: Offer to leave an empty project selection
- **GIVEN:** An accepted token exposes no accessible Vikunja projects
- **WHEN:** Guided discovery lists projects
- **THEN:** The guide offers to return to the Vikunja screen or exit

#### Scenario AC-182: Explain how to retry a failed MCP registration
- **GIVEN:** A verified guided setup activates but registering one selected MCP client fails
- **WHEN:** The user reads the completion report
- **THEN:** The report identifies the failed client and how to retry its registration

#### Scenario AC-183: Keep the saved project key on reconnect
- **GIVEN:** An existing Vikunja connection profile has a project key that differs from the suggestion
- **WHEN:** The user reconnects the same server, project and view through the guide and accepts the key default
- **THEN:** The active profile retains its saved project key

#### Scenario AC-184: Keep the saved stage mapping on reconnect
- **GIVEN:** An existing Vikunja connection profile has bucket choices that differ from the suggestions
- **WHEN:** The user reconnects the same server, project and view through the guide and accepts the mapping
- **THEN:** The active profile retains its saved stage mapping

#### Scenario AC-185: Suggest afresh for a different binding
- **GIVEN:** The chosen Vikunja connection profile points at another server, project or view
- **WHEN:** The user reaches the project-key prompt
- **THEN:** The guide offers the suggestion for the selected project instead of the saved key

#### Scenario AC-186: Show a changed project key
- **GIVEN:** The chosen existing connection profile has a saved project key
- **WHEN:** The user enters a different key and reaches final confirmation
- **THEN:** The summary shows the old and new keys

#### Scenario AC-187: Show a changed stage bucket
- **GIVEN:** The chosen existing connection profile maps a stage to a bucket
- **WHEN:** The user selects a different bucket and reaches final confirmation
- **THEN:** The summary shows the old and new buckets for that stage

#### Scenario AC-188: Show a removed saved bucket
- **GIVEN:** A bucket in the saved stage mapping no longer exists on the saved view
- **WHEN:** The user reconnects that profile and reaches final confirmation
- **THEN:** The summary shows the change for the affected stage

#### Scenario AC-189: Offer only real Vikunja projects
- **GIVEN:** The server lists Favorites or saved filters together with projects
- **WHEN:** Guided discovery lists projects
- **THEN:** Favorites and saved filters are not selectable

#### Scenario AC-190: Report unsupported credential storage early
- **GIVEN:** Private credential storage is unsupported on the platform
- **WHEN:** The user opens the Vikunja screen in the guide
- **THEN:** Connecting an existing server is shown as unavailable with the reason and cannot be selected

#### Scenario AC-191: Show MCP registration help
- **GIVEN:** The CLI is installed
- **WHEN:** The user runs `faber-board mcp register --help` or `faber-board mcp register -h`
- **THEN:** Registration help lists `--client`, `--profile`, `--access`, `--preview` and `--json` and exits successfully without reading or changing configuration

#### Scenario AC-192: Choose with the arrow keys
- **GIVEN:** The guide shows a list with several selectable entries
- **WHEN:** The user presses the down arrow and Enter
- **THEN:** The entry below the initial one is chosen

#### Scenario AC-193: Choose several clients with Space
- **GIVEN:** The guide shows the MCP client list
- **WHEN:** The user presses Space on two clients and then Enter
- **THEN:** The plan includes exactly those two clients

#### Scenario AC-194: Offer three providers first
- **GIVEN:** A terminal is interactive, no provider flag is supplied and no connection is saved
- **WHEN:** The user runs `faber-board init`
- **THEN:** The first screen offers only Local SQLite, Vikunja and GitHub Issues

#### Scenario AC-195: Choose how to use Vikunja
- **GIVEN:** The first guide screen is open
- **WHEN:** The user chooses Vikunja
- **THEN:** A second screen lists an existing server, a local installation and a local installation with Docker

#### Scenario AC-196: Skip an unavailable option
- **GIVEN:** The Vikunja screen shows an unavailable option between two available ones
- **WHEN:** The user moves past it with the arrow keys
- **THEN:** The highlight moves to the next available option

#### Scenario AC-197: Go back to the previous screen
- **GIVEN:** The Vikunja screen is open
- **WHEN:** The user goes back
- **THEN:** The first screen is shown again

#### Scenario AC-198: Use the guide without color
- **GIVEN:** `NO_COLOR` is set
- **WHEN:** The user opens a selection in the guide
- **THEN:** The highlighted entry is identifiable from the text and the output has no color codes

#### Scenario AC-199: Scroll a long list
- **GIVEN:** A project list is longer than the terminal height
- **WHEN:** The user moves to the last entry
- **THEN:** The highlighted entry is visible

#### Scenario AC-200: Change the bucket of a stage
- **GIVEN:** The mapping review is open and another bucket exists
- **WHEN:** The user picks a stage and then another bucket from the lists
- **THEN:** The mapping review shows the new bucket for that stage

#### Scenario AC-201: Open the next project page
- **GIVEN:** The server has more than one page of projects
- **WHEN:** The user chooses the next page in the project list
- **THEN:** The projects of the next page are selectable

#### Scenario AC-202: Accept a private address over HTTP
- **GIVEN:** A Vikunja server is reachable at a private network address over plain HTTP
- **WHEN:** The user enters that address in the guide
- **THEN:** The guide notes that the token travels unencrypted and asks for the token without a further question

#### Scenario AC-203: Ask before remote HTTP
- **GIVEN:** The guide asks for the Vikunja address
- **WHEN:** The user enters a remote plain HTTP address
- **THEN:** The guide warns and asks for consent before the token, with No highlighted

#### Scenario AC-204: Decline remote HTTP
- **GIVEN:** The guide asks for consent to a remote plain HTTP address
- **WHEN:** The user presses Enter on the highlighted No
- **THEN:** The guide asks for an address again

#### Scenario AC-205: Use a consented remote address
- **GIVEN:** The user consented to a remote plain HTTP address and completed setup
- **WHEN:** The user runs `faber-board list` with that profile
- **THEN:** The command contacts the server without asking again

#### Scenario AC-206: Limit consent to the exact address
- **GIVEN:** A saved profile has consent for one remote plain HTTP address and its address was changed to another
- **WHEN:** The user runs a card command with that profile
- **THEN:** Board refuses before sending credentials

#### Scenario AC-207: Treat lookalike names as remote
- **GIVEN:** The guide asks for the Vikunja address
- **WHEN:** The user enters `http://192.168.1.1.example.com`
- **THEN:** The guide asks for consent as for any remote address

#### Scenario AC-208: Script a private HTTP connection
- **GIVEN:** A Vikunja server uses plain HTTP at a private network address
- **WHEN:** The user connects with scripted setup
- **THEN:** The connection succeeds with an unencrypted-connection warning on standard error

#### Scenario AC-209: Script a remote HTTP connection with consent
- **GIVEN:** A Vikunja server uses plain HTTP at a remote address
- **WHEN:** The user connects with scripted setup and `--allow-insecure-http`
- **THEN:** The connection succeeds with an unencrypted-connection warning on standard error

#### Scenario AC-210: Complete an address without a scheme
- **GIVEN:** Setup asks for or receives a Vikunja address
- **WHEN:** The user supplies `192.168.1.20:3456`
- **THEN:** Setup continues with `http://192.168.1.20:3456` and shows it

#### Scenario AC-211: Show an unencrypted connection in the plan
- **GIVEN:** The user entered an accepted private plain HTTP address in the guide
- **WHEN:** The user reaches final confirmation
- **THEN:** The summary states that the connection is unencrypted

#### Scenario AC-212: Show an unencrypted connection in doctor
- **GIVEN:** The active Vikunja profile uses a remote plain HTTP address with saved consent
- **WHEN:** The user runs `faber-board doctor`
- **THEN:** The report warns that the connection is unencrypted

#### Scenario AC-213: Refuse a redirect
- **GIVEN:** A Vikunja server answers with a redirect to another address
- **WHEN:** Board sends a request to it
- **THEN:** The request fails without contacting the other address

#### Scenario AC-214: Stay readable in a narrow terminal
- **GIVEN:** The terminal is 40 columns wide
- **WHEN:** The user moves through a selection in the guide
- **THEN:** Each entry is shown once with its full name readable

#### Scenario AC-215: Explain where to create a token
- **GIVEN:** The guide has accepted a Vikunja address
- **WHEN:** The token prompt opens
- **THEN:** The guide shows the menu path, a link to the token page on that server and the permissions the token needs

#### Scenario AC-222: Name unmapped columns in doctor
- **GIVEN:** One unmapped column holds 7 cards and another is empty
- **WHEN:** The user runs `faber-board doctor`
- **THEN:** A warning names the first column with 7 cards and does not name the empty one

#### Scenario AC-223: Name unmapped columns in the setup summary
- **GIVEN:** A chosen Vikunja view has an unmapped column that holds cards
- **WHEN:** The guide shows its summary
- **THEN:** The summary names that column with its card count

#### Scenario AC-224: Report untested write access
- **GIVEN:** A profile with write access
- **WHEN:** The user runs `faber-board doctor`
- **THEN:** The credential result says the profile access is write and that the provider's write permission was not tested, and no write request is sent

#### Scenario AC-228: Offer saved connections first
- **GIVEN:** One Vikunja connection is saved
- **WHEN:** The user runs `faber-board init` in a terminal
- **THEN:** The first screen lists that connection with its address and project and an entry to set up something else

#### Scenario AC-229: Set up something else
- **GIVEN:** The list of saved connections is shown
- **WHEN:** The user chooses to set up something else
- **THEN:** The two provider choices are offered and the saved connection is unchanged

#### Scenario AC-230: Pick one of several connections
- **GIVEN:** Two Vikunja connections are saved
- **WHEN:** The user picks the one that is not active and applies a mapping change
- **THEN:** Only that profile changes, the review says it becomes active, and it is the active board

#### Scenario AC-231: Change only the mapping
- **GIVEN:** A saved connection with a working token
- **WHEN:** The user changes one stage bucket and applies
- **THEN:** No address or token is asked, the review shows that stage with old and new bucket, and address, project, view, access, key and other stages stay as saved

#### Scenario AC-232: Keep unmapped stages unmapped
- **GIVEN:** A saved mapping leaves out a stage that has a matching bucket name
- **WHEN:** The user changes only the access and applies
- **THEN:** The stage is still unmapped

#### Scenario AC-233: Ask for a token when the address changes
- **GIVEN:** A saved connection
- **WHEN:** The user changes the address
- **THEN:** A hidden token prompt appears and the saved token is not sent to the new address

#### Scenario AC-234: Ask again after a rejected token
- **GIVEN:** The server rejects the saved token
- **WHEN:** The user opens the connection
- **THEN:** The guide says the saved token was rejected, asks for a new one and continues with it

#### Scenario AC-235: Replace the token by choice
- **GIVEN:** A saved connection
- **WHEN:** The user chooses to replace the token, enters one and applies
- **THEN:** The review says the token is replaced without showing either token, and the board is read with the new one

#### Scenario AC-236: Choose again after a project change
- **GIVEN:** A saved connection and a second project with a Kanban view
- **WHEN:** The user changes the project
- **THEN:** The user picks a view and gets a suggested mapping and key to review

#### Scenario AC-237: Offer another address when the server is unreachable
- **GIVEN:** The saved server cannot be reached
- **WHEN:** The user opens the connection
- **THEN:** The guide says so and offers another address or exit, and nothing is written

#### Scenario AC-238: Apply nothing without a change
- **GIVEN:** A saved connection
- **WHEN:** The user reviews without changing anything
- **THEN:** The guide says there is nothing to apply and no file changes

#### Scenario AC-239: Cancel an update
- **GIVEN:** The user changed the mapping of a saved connection
- **WHEN:** The user declines the review or presses Ctrl-C
- **THEN:** Configuration, credentials and client files are unchanged

#### Scenario AC-240: Remove a replaced token
- **GIVEN:** A connection is reconnected and no other profile refers to its old token
- **WHEN:** Activation succeeds
- **THEN:** The old token file is gone and the board is read with the current one

#### Scenario AC-241: Keep a shared token
- **GIVEN:** Two profiles refer to the same token file
- **WHEN:** One of them is reconnected
- **THEN:** The token file remains and the other profile still reads its board

#### Scenario AC-242: Recheck a saved connection before writing
- **GIVEN:** The review of an update is shown
- **WHEN:** The saved profile changes before the user confirms
- **THEN:** Activation stops and the changed profile is not overwritten

#### Scenario AC-259: List unapplied changes when leaving with Back
- **GIVEN:** The user changed the access of a saved connection or selected an MCP client, and has not applied it
- **WHEN:** The user chooses Back
- **THEN:** The changes are listed as in the review and the choices Review and apply (highlighted), Keep editing and Discard changes are offered; Discard changes leaves with nothing written

#### Scenario AC-260: Leave at once with Back when nothing changed
- **GIVEN:** Nothing on the update screen differs from the saved connection and no MCP client is selected
- **WHEN:** The user chooses Back
- **THEN:** The screen is left at once without a question

#### Scenario AC-261: Highlight Review and apply after a change
- **GIVEN:** The user has just changed one item of a saved connection
- **WHEN:** The update screen is shown again
- **THEN:** Review and apply is highlighted, not the item just changed

#### Scenario AC-262: Say changes were not saved on Ctrl-C
- **GIVEN:** The user has unapplied changes on the update screen or on a screen opened from it
- **WHEN:** The user presses Ctrl-C
- **THEN:** Setup stops at once, nothing is written, the message says the changes were not saved, and no token is shown

Automated checks for the list and diagnostics revision are in the [list and diagnostics suite](../../../tests/list-diagnostics.test.ts) (AC-216–AC-222, AC-224–AC-227) and the [terminal setup suite](../../../tests/init-guide.test.ts) (AC-223). The Vikunja checks for AC-222, AC-224 and AC-225 use an in-process stand-in server.

Automated checks for updating a saved connection (AC-228–AC-242, AC-259–AC-262) are in the [terminal setup suite](../../../tests/init-guide.test.ts) and use an in-process stand-in server.

Automated checks for readable card text (AC-243–AC-250) are in the [readable card text suite](../../../tests/vikunja-readable-text.test.ts) and use an in-process stand-in server.

Automated checks for resuming a slow native first start (AC-263–AC-265) are in the [native resume suite](../../../tests/provisioning-native-resume.test.ts). They replace the process probes and launcher. The [native suite](../../../tests/provisioning-native.test.ts) checks AC-264 with the real executable on macOS arm64, and the [provisioning suite](../../../tests/provisioning.test.ts) checks that the identity of AC-263 reaches the disk.

Automated checks for agent signatures (AC-251–AC-258) are in the [agent signature suite](../../../tests/agent-signature.test.ts). They run on SQLite and on an in-process Vikunja stand-in.

Automated checks for short list rows (AC-266–AC-275) are in the [list rows suite](../../../tests/list-rows.test.ts), on SQLite and an in-process Vikunja stand-in, and in the [shared card suite](../../../tests/shared-card-suite.test.ts), on SQLite and a disposable Vikunja.

#### Scenario AC-316: Explain an old Node.js version
- **GIVEN:** Board runs with a Node.js version below the minimum
- **WHEN:** The user runs any command
- **THEN:** The only output is a message with the required version, the running version and how to install a newer one

#### Scenario AC-317: Report an old Node.js version as JSON
- **GIVEN:** Board runs with a Node.js version below the minimum
- **WHEN:** A script runs a command with `--json`
- **THEN:** Standard error holds one JSON error with that message

#### Scenario AC-323: Reject invalid SQLite project keys in setup and preview
- **GIVEN:** Scripted SQLite setup is invoked with `--project` set to `"My App"`, `" DEMO"`, an empty value or a key longer than 64 characters, with or without `--preview`
- **WHEN:** `faber-board init` runs
- **THEN:** Board refuses the key with an example before writing any file, while valid keys such as `my-app`, `app.v2` and `2026` succeed

#### Scenario AC-324: Keep existing SQLite profiles working when `--project` is omitted
- **GIVEN:** A saved SQLite profile already holds a legacy project key
- **WHEN:** The developer runs `faber-board init` for that profile without `--project`
- **THEN:** Board loads and updates the profile without renaming the project

### FR-12 — Managed local installation

#### Scenario AC-152: Show unavailable installation methods in the guide
- **GIVEN:** Installation qualification differs by method on the current platform
- **WHEN:** The developer opens the Vikunja screen of the guide
- **THEN:** Each unavailable method is shown with its reason and cannot be selected

#### Scenario AC-153: Confirm installation and registration together
- **GIVEN:** A qualified local installer and a selected MCP client are included in the final plan
- **WHEN:** The user confirms the plan
- **THEN:** The installation and client registration proceed under a single explicit confirmation

#### Scenario AC-162: Choose another loopback port
- **GIVEN:** A new guided installation's planned loopback port is occupied
- **WHEN:** The user enters a different available port
- **THEN:** The final installation plan shows the explicitly selected port

#### Scenario AC-165: Resume after managed account creation
- **GIVEN:** A guided local install failed after account creation and retains its recorded resources and credentials
- **WHEN:** The user repeats setup for the same managed profile after resolving the failure
- **THEN:** Setup resumes with the original private account

#### Scenario AC-93: Missing container runtime
- **GIVEN:** Docker Compose is unavailable and no qualified native build exists
- **WHEN:** The developer requests local Vikunja
- **THEN:** Board offers SQLite and existing-server connection without changing the selection

#### Scenario AC-94: Require a local runtime
- **GIVEN:** The active Docker context targets another machine
- **WHEN:** The developer requests the Compose method
- **THEN:** Board refuses remote provisioning

#### Scenario AC-95: Protect occupied resources
- **GIVEN:** The selected port is occupied by another service
- **WHEN:** Setup checks the requested port
- **THEN:** The conflict stops provisioning before any changes

#### Scenario AC-96: Require confirmation
- **GIVEN:** The proposed installation is displayed
- **WHEN:** The user declines
- **THEN:** No resources are created

#### Scenario AC-97: Bootstrap a usable local board
- **GIVEN:** A supported clean local runtime is available
- **WHEN:** The developer confirms Vikunja setup
- **THEN:** An authenticated starter project is usable without manual account or token creation

#### Scenario AC-98: Keep service private
- **GIVEN:** A managed installation has started
- **WHEN:** The integration test inspects the service listeners and any published ports
- **THEN:** Only loopback addresses are bound

#### Scenario AC-99: Keep a working connection on failure
- **GIVEN:** A working profile exists and a new service fails its readiness check
- **WHEN:** Setup times out
- **THEN:** The original connection remains active

#### Scenario AC-100: Reuse persistent data
- **GIVEN:** A stopped managed instance contains a saved card
- **WHEN:** The user repeats setup for that instance
- **THEN:** The original card is available under the same key

#### Scenario AC-101: Resume interrupted setup
- **GIVEN:** Setup stopped after creating the first project
- **WHEN:** The user retries the same installation
- **THEN:** Exactly one starter project exists

#### Scenario AC-107: Avoid taking over another service
- **GIVEN:** A matching service name exists without verifiable ownership
- **WHEN:** The developer repeats setup
- **THEN:** The unrelated service is untouched

#### Scenario AC-108: Reject an incomplete first login
- **GIVEN:** A provider version requires manual token creation
- **WHEN:** The installation suite evaluates that version
- **THEN:** The automatic mode is unavailable

#### Scenario AC-111: Keep public signup disabled
- **GIVEN:** A fresh private instance is ready
- **WHEN:** An unauthenticated visitor tries to register
- **THEN:** Registration is unavailable

#### Scenario AC-114: Offer native installation without Docker
- **GIVEN:** A verified native release is qualified for this machine and Docker is absent
- **WHEN:** The developer selects a new Vikunja installation
- **THEN:** Native installation is available without installing Docker

#### Scenario AC-115: Reject an unverified native package
- **GIVEN:** The downloaded archive fails verification
- **WHEN:** The user proceeds with native setup
- **THEN:** The installer refuses to run the executable

#### Scenario AC-116: Keep an unavailable installation intact
- **GIVEN:** A configured native installation cannot restart and Docker is available
- **WHEN:** The user repeats setup for that profile
- **THEN:** No replacement instance is created

#### Scenario AC-119: Verify native startup without elevation
- **GIVEN:** A supported clean user environment has no Docker or administrator privileges
- **WHEN:** The user completes a verified native installation
- **THEN:** The starter project is accessible through the local Vikunja service

#### Scenario AC-127: Refuse ambiguous process reuse
- **GIVEN:** A different process occupies a recorded service address after a crash
- **WHEN:** The user repeats setup
- **THEN:** Board refuses to reuse the process

#### Scenario AC-128: Preserve the native service after setup
- **GIVEN:** A qualified native installation finished
- **WHEN:** The setup process exits
- **THEN:** The managed service remains reachable on loopback

#### Scenario AC-129: Require private initial access
- **GIVEN:** The installer cannot verify user-only credential storage
- **WHEN:** The user confirms provisioning
- **THEN:** No account is created

#### Scenario AC-130: Retrieve initial access privately
- **GIVEN:** A managed installation completes successfully
- **WHEN:** The developer follows the local setup instructions
- **THEN:** Only the current user can read the initial credentials file

#### Scenario AC-263: Save the native identity before readiness
- **GIVEN:** Setup has launched the native service and it has not yet answered
- **WHEN:** The launched process can be read
- **THEN:** Its identity is saved before Board waits for the service to become ready

#### Scenario AC-264: Resume after a slow first start
- **GIVEN:** A first native start was reported as failed, no identity was saved and the service now listens on the profile's loopback port
- **WHEN:** The executable, configuration path, port and Vikunja answer all match this profile's instance and the user repeats setup
- **THEN:** Board saves the identity of that process and continues setup without starting a second service

#### Scenario AC-265: Refuse a listener that does not match
- **GIVEN:** No identity was saved and a process listens on the profile's loopback port
- **WHEN:** Its executable, configuration path or Vikunja answer differs from this profile's instance and the user repeats setup
- **THEN:** Board refuses to reuse it and changes nothing

### FR-01 — Card lifecycle

#### Scenario AC-01: List cards normalized into canonical stages and fields
- **GIVEN:** A configured board backend containing cards across native columns mapped to `ready`, `in_progress`, and `done`
- **WHEN:** A caller invokes `board_list` (via MCP or CLI `--json`)
- **THEN:** The response returns structured rows using canonical stage names, normalized priority (1–5 or unset), labels, dependencies, and scheduling fields regardless of the underlying provider

#### Scenario AC-02: Reading a card in an unmapped native column surfaces it transparently without crashing
- **GIVEN:** A board backend containing a card in a native column that is not listed in the stage mapping config
- **WHEN:** A caller invokes `board_list` or `board_show`
- **THEN:** The read succeeds without error and returns the card's native column with a null stage

#### Scenario AC-03: Reject moving a card to an unmapped canonical stage
- **GIVEN:** A board configuration where `waiting_release` is not mapped to any backend column
- **WHEN:** A writer invokes `board_move` targeting `waiting_release`
- **THEN:** The command fails with a validation error naming `waiting_release` and listing configured stages, and the card's backend state remains unchanged

#### Scenario AC-04: Cancellation leaves work blocked
- **GIVEN:** A task depends on a cancelled task
- **WHEN:** A writer tries to start the dependent task
- **THEN:** Board reports the unresolved dependency

#### Scenario AC-124: Respect the selected view
- **GIVEN:** Two Kanban views have different buckets for the same project
- **WHEN:** A client reads a task
- **THEN:** Board resolves its stage using the configured view

#### Scenario AC-125: Do not trust conflicting completion
- **GIVEN:** A prerequisite is in the done bucket with its native completion flag clear
- **WHEN:** A writer starts a dependent task
- **THEN:** Board reports the unresolved completion conflict

#### Scenario AC-126: Keep cancellation separate
- **GIVEN:** A completed task has a mapped cancelled destination
- **WHEN:** A writer moves it to cancelled successfully
- **THEN:** The native completion flag is clear

#### Scenario AC-137: Read beyond the first Vikunja bucket page
- **GIVEN:** The configured Vikunja view has more tasks than fit in one bucket page
- **WHEN:** A caller requests a list large enough to include all those tasks
- **THEN:** The list includes every matching task once

#### Scenario AC-220: List cards in unmapped columns
- **GIVEN:** Cards in both mapped and unmapped native columns
- **WHEN:** The caller lists with the stage `unmapped` through the CLI or `board_list`
- **THEN:** Only the cards in unmapped columns are returned, each with its native column name

#### Scenario AC-221: Refuse unmapped as a destination
- **GIVEN:** A writer and an existing card
- **WHEN:** The writer creates or moves a card with the stage `unmapped`
- **THEN:** The request fails with a validation error and the board is unchanged

#### Scenario AC-225: Show an unset priority
- **GIVEN:** A Vikunja card without a priority
- **WHEN:** The caller reads it and then filters by priority 3
- **THEN:** The card shows an unset priority and the filtered list does not include it

#### Scenario AC-325: Reject card keys with surrounding spaces
- **GIVEN:** A board holds card `DEMO-1`
- **WHEN:** A caller runs `show` or `edit` through the CLI or MCP with `" DEMO-1"`
- **THEN:** Board rejects the key as invalid and leaves `DEMO-1` unchanged

### FR-02 — Provider behavior

#### Scenario AC-05: Preserve fallback hints
- **GIVEN:** A provider has no native effort field
- **WHEN:** A writer saves an effort hint and reopens the task
- **THEN:** The same value appears on the task

#### Scenario AC-06: Ignore stage directives in prose
- **GIVEN:** An open task description claims it is done
- **WHEN:** A caller reads the card
- **THEN:** The actual provider stage is returned

#### Scenario AC-07: Preserve human description text, links, and metadata when updating a card
- **GIVEN:** An existing card containing human-written prose, attached links, and a valid `faber-board` metadata block
- **WHEN:** A writer edits the card's title or description text via `board_edit`
- **THEN:** Existing links and the `faber-board` metadata block remain intact alongside the updated human text

#### Scenario AC-08: Read malformed metadata
- **GIVEN:** A card has a damaged fallback block
- **WHEN:** A caller opens it
- **THEN:** Board warns that the fallback fields were ignored

#### Scenario AC-09: Protect damaged metadata
- **GIVEN:** A card has a damaged fallback block
- **WHEN:** A writer attempts to update its metadata
- **THEN:** Board refuses to overwrite the block

#### Scenario AC-10: Reject a conditional update after a concurrent edit
- **GIVEN:** A provider supports conditional updates and the task changed after it was read
- **WHEN:** The developer submits the old version with a description update
- **THEN:** Board rejects the update as a conflict

#### Scenario AC-83: Distinguish best-effort checks
- **GIVEN:** Only timestamp prechecks are available
- **WHEN:** A developer edits a description
- **THEN:** The response warns that concurrent changes during the write cannot be ruled out

#### Scenario AC-243: Read formatted card text
- **GIVEN:** A Vikunja card whose description and comment hold paragraphs, a list, a link and escaped characters
- **WHEN:** A caller opens the card with the CLI or MCP
- **THEN:** Both texts appear as plain lines without tags or entities, with list markers and the link address

#### Scenario AC-244: Keep unformatted text as written
- **GIVEN:** A description stored without formatting that mentions `<p>` in a sentence
- **WHEN:** A caller opens the card
- **THEN:** The sentence still contains `<p>`

#### Scenario AC-245: Show written text the same in Vikunja
- **GIVEN:** A writer saves a description and a comment with several lines and the characters `<`, `>` and `&`
- **WHEN:** The card is opened in Vikunja and then read again through Board
- **THEN:** Vikunja shows the same lines and characters, and Board returns the text that was saved

#### Scenario AC-246: Never turn text into formatting
- **GIVEN:** A writer saves text that contains an HTML image or script tag
- **WHEN:** The card is opened in Vikunja
- **THEN:** The tag appears as text and has no effect

#### Scenario AC-247: Leave formatting alone on other edits
- **GIVEN:** A card with formatted text
- **WHEN:** A writer changes only its title or priority, or adds a link
- **THEN:** The stored formatted prose is unchanged

#### Scenario AC-248: Warn when formatting is replaced
- **GIVEN:** A card whose description holds an image
- **WHEN:** A writer replaces the description
- **THEN:** The new text is saved and a warning names the removed image

#### Scenario AC-249: Read the metadata block after a Vikunja edit
- **GIVEN:** A card with a `faber-board` block and an attached link was saved again in Vikunja's own editor
- **WHEN:** A caller opens the card and a writer then changes its effort hint
- **THEN:** The link is still listed, the new hint is saved and no damaged block is reported

#### Scenario AC-250: Read earlier Board text
- **GIVEN:** A card with a description, a `faber-board` block, a comment and a checkpoint stored before this revision
- **WHEN:** A caller opens the card
- **THEN:** All four are read as before and nothing is written to the card

### FR-04 — Public interfaces

#### Scenario AC-15: Keep stdio interoperable
- **GIVEN:** The local server emits diagnostics
- **WHEN:** An MCP client lists tasks
- **THEN:** Standard output contains only JSON-RPC messages

#### Scenario AC-21: No destructive delete tool exists on the MCP server under any access profile
- **GIVEN:** A running `@fabersep/board` MCP server under either read-only or write access
- **WHEN:** An MCP client inspects the advertised tool list
- **THEN:** No tool exists to delete cards, comments, labels, or projects

#### Scenario AC-104: Finish the daily workflow
- **GIVEN:** An assigned writer has resumed a task from a second session and recorded evidence
- **WHEN:** The writer moves the task to done
- **THEN:** A fresh CLI session shows the task as completed

#### Scenario AC-71: Prevent dependency cycles
- **GIVEN:** A task already depends on another
- **WHEN:** The developer uses `board_needs` to add the reverse dependency
- **THEN:** Board rejects the cycle

#### Scenario AC-82: Remove a dependency
- **GIVEN:** Two tasks in the same project are linked as a dependency
- **WHEN:** The developer removes the blocker with `board_needs`
- **THEN:** The blocker no longer appears in the dependent task

#### Scenario AC-216: Say when a list is cut off
- **GIVEN:** 60 cards match a list request
- **WHEN:** The caller lists without a limit
- **THEN:** 50 cards are returned with a total of 60 and the offset 50, and text output says that more cards exist and names `--offset 50`

#### Scenario AC-217: Reach the remaining cards
- **GIVEN:** 60 cards match a list request
- **WHEN:** The caller lists with offset 50
- **THEN:** The other 10 cards are returned and the result says nothing is left

#### Scenario AC-218: Report a complete list
- **GIVEN:** 10 cards match a list request
- **WHEN:** The caller lists them
- **THEN:** The result gives a total of 10, no next offset and no notice about more cards

#### Scenario AC-219: Reject an invalid offset
- **GIVEN:** A configured board
- **WHEN:** The caller lists with a negative or non-integer offset
- **THEN:** The request fails with a validation error

#### Scenario AC-226: Show help for one command
- **GIVEN:** Any configuration state
- **WHEN:** The user runs `faber-board list --help`
- **THEN:** The usage and options of `list` are shown without reading or changing configuration

#### Scenario AC-227: Show list filters in general help
- **GIVEN:** Any configuration state
- **WHEN:** The user runs `faber-board --help`
- **THEN:** The help includes the list filters, `--limit` and `--offset`

#### Scenario AC-251: Sign a comment with app and model
- **GIVEN:** Antigravity is connected over MCP
- **WHEN:** Its agent adds a comment and states the model Opus 5.6
- **THEN:** The comment starts with `Antigravity · Opus 5.6` on the provider's page and reads return the signature apart from the text

#### Scenario AC-252: Tell the same model apart in two apps
- **GIVEN:** Agents in Claude Code and Antigravity use the same model and the same board account
- **WHEN:** Each records a checkpoint on one card
- **THEN:** The card shows a different signature on each checkpoint

#### Scenario AC-253: Refuse an unsigned MCP text
- **GIVEN:** A connected MCP client with write access
- **WHEN:** Its agent adds a comment or a card without stating a model
- **THEN:** Board refuses before writing and the error names the missing value

#### Scenario AC-254: Keep the creator on a card
- **GIVEN:** A card was created by a signed agent
- **WHEN:** Another writer replaces its description
- **THEN:** The card still shows who created it

#### Scenario AC-255: Sign CLI text on request
- **GIVEN:** A script sets a signature through the option or the environment variable
- **WHEN:** It adds a comment
- **THEN:** The comment carries that signature

#### Scenario AC-256: Leave a person's text unsigned
- **GIVEN:** No signature is set in the terminal
- **WHEN:** A person adds a comment with the CLI
- **THEN:** The comment is saved without a signature

#### Scenario AC-257: Give a signature no authority
- **GIVEN:** A task is in progress under another account
- **WHEN:** An agent signs with that account's name and tries to comment
- **THEN:** Board refuses the write as for any other caller

#### Scenario AC-266: Leave the description out of a list
- **GIVEN:** A card has a description
- **WHEN:** An agent lists cards
- **THEN:** The card's row has no description

#### Scenario AC-267: Leave empty fields out of a row
- **GIVEN:** A card in a mapped column has no assignee, labels, parent, dependencies, dates, priority or provider warnings
- **WHEN:** The caller lists it
- **THEN:** The row has only the key, title, type, stage, update time and a null priority

#### Scenario AC-268: Return the same rows from CLI and MCP
- **GIVEN:** A board with cards
- **WHEN:** The same list is requested with `faber-board list --json` and `board_list`
- **THEN:** The CLI output, the MCP text and the MCP structured content hold identical rows

#### Scenario AC-269: Keep a row small
- **GIVEN:** A card in a mapped column without provider warnings has a 5,000-character description, an 80-character title, a 14-character assignee, three 13-character labels, a parent, one dependency and both dates; all texts are letters and digits, and card keys have at most 9 characters
- **WHEN:** The caller lists it as JSON
- **THEN:** Its row alone is at most 450 characters

#### Scenario AC-270: Write lists without indentation
- **GIVEN:** A board with cards
- **WHEN:** A caller requests a list with `board_list` or `faber-board list --json`
- **THEN:** The JSON text of the result is on one line

#### Scenario AC-271: Show the filled fields in a row
- **GIVEN:** A task in a mapped column has an assignee, labels, a parent, a dependency, both dates and a priority
- **WHEN:** The caller lists it
- **THEN:** The row has exactly those fields and the key, title, type, stage and update time, with the same values as `board_show`

#### Scenario AC-272: Point from the list to the full card
- **GIVEN:** A connected MCP client
- **WHEN:** It reads the advertised tools
- **THEN:** The description of `board_list` says that `board_show` returns the full card

#### Scenario AC-273: Keep a provider warning in the list
- **GIVEN:** A Vikunja card whose done flag and column disagree
- **WHEN:** The caller lists it
- **THEN:** Its row carries the completion warning

#### Scenario AC-274: Keep the text list unchanged
- **GIVEN:** One card has an assignee and labels, another has neither, and a third is in an unmapped column
- **WHEN:** The user runs `faber-board list` without `--json`
- **THEN:** Each line shows the same key, stage or unmapped column, priority, title, owner and labels as before this change

#### Scenario AC-275: Write a full card without indentation in MCP
- **GIVEN:** A card with a description of several lines
- **WHEN:** An MCP client calls `board_show`
- **THEN:** The text of the result is one line of JSON that holds the same values as the structured content

### FR-05 — Basic access

#### Scenario AC-22: Default to read-only
- **GIVEN:** No explicit write profile is active
- **WHEN:** A caller tries to add a task
- **THEN:** Board denies the write

#### Scenario AC-134: Require restart after a profile binding changes
- **GIVEN:** A read-only MCP session uses the active Board profile
- **WHEN:** The developer activates a different profile with write access
- **THEN:** The running session rejects a card write and requests a restart

#### Scenario AC-102: Protect secrets
- **GIVEN:** A diagnostic check fails with a credential in use
- **WHEN:** The user inspects diagnostics and audit output
- **THEN:** The credential value is absent

#### Scenario AC-109: Respect provider permissions
- **GIVEN:** A write profile uses a read-only provider credential
- **WHEN:** A client tries to update a card
- **THEN:** Board rejects the change

#### Scenario AC-123: Require an interactive transfer
- **GIVEN:** A write profile owns a task
- **WHEN:** A noninteractive process invokes `faber-board transfer`
- **THEN:** Board refuses the transfer

#### Scenario AC-318: Saved read profile caps `--access write` and `FABER_BOARD_ACCESS=write`
- **GIVEN:** An active profile is saved with read access
- **WHEN:** A caller tries to add a card with `--access write` or `FABER_BOARD_ACCESS=write`
- **THEN:** Board denies the write, creates no card and explains how to change the profile's access with `faber-board init` and restart the client

#### Scenario AC-319: Saved read profile caps an older registered write MCP entry
- **GIVEN:** An MCP client was registered with write access while the profile had write access, and the profile was later changed to read without replacing the client entry
- **WHEN:** A fresh MCP session starts from that client entry and tries to add a card
- **THEN:** Board denies the write, creates no card and explains how to change the profile's access with `faber-board init` and restart the client

#### Scenario AC-320: Narrow a write profile to read-only at startup
- **GIVEN:** An active profile is saved with write access
- **WHEN:** A caller starts a CLI command or MCP session with `--access read` and tries to add a card
- **THEN:** Board denies the write and creates no card, while a session without `--access read` still writes

#### Scenario AC-321: Refuse registering write access for a read-only profile
- **GIVEN:** A profile is saved with read access
- **WHEN:** The developer runs `faber-board mcp register --access write` with or without `--preview`
- **THEN:** Board refuses before writing any client file and explains how to change the profile's access with `faber-board init`

#### Scenario AC-322: Reject invalid `FABER_BOARD_ACCESS` on a read-only profile
- **GIVEN:** An active profile is saved with read access
- **WHEN:** A caller runs a command with an invalid `FABER_BOARD_ACCESS` value
- **THEN:** Board rejects the value with an argument error

### FR-06 — Coordination

#### Scenario AC-33: Resolve concurrent local starts
- **GIVEN:** Two distinct SQLite write profiles in separate processes target one available task
- **WHEN:** They start it simultaneously
- **THEN:** Exactly one profile becomes the owner

#### Scenario AC-69: Reassignment invalidates a previous owner
- **GIVEN:** The developer confirmed a transfer between different ownership identities
- **WHEN:** The former owner submits a checkpoint
- **THEN:** Board refuses the write

#### Scenario AC-106: Report weak assignment guarantees
- **GIVEN:** A provider cannot guarantee exclusive starts
- **WHEN:** An MCP writer starts a task
- **THEN:** The response explicitly reports best-effort assignment without an interactive prompt

#### Scenario AC-120: Resume under the same identity
- **GIVEN:** A profile owns an active task
- **WHEN:** A fresh session under the same identity submits a valid checkpoint
- **THEN:** Board accepts the checkpoint

#### Scenario AC-121: Disclose shared account ownership
- **GIVEN:** Two clients share one Vikunja account
- **WHEN:** Either client reads the active task
- **THEN:** The response explains that the account owns the task without a separate lock per client

#### Scenario AC-138: Create tasks outside active work
- **GIVEN:** A writer can add a task on the selected board
- **WHEN:** The writer tries to create a task directly in progress
- **THEN:** Board refuses the create request

#### Scenario AC-122: Protect a native assignment
- **GIVEN:** A Vikunja task is assigned to a different account
- **WHEN:** A writer attempts to start the task
- **THEN:** The existing assignment remains unchanged

### FR-07 — Audit

#### Scenario AC-39: Record an authorized write
- **GIVEN:** An audit log is available
- **WHEN:** A writer changes a card
- **THEN:** The log contains a linked intent and successful outcome

#### Scenario AC-40: Record a failed write
- **GIVEN:** A provider rejects a write after intent was recorded
- **WHEN:** The operation ends
- **THEN:** The log contains a linked error outcome

#### Scenario AC-41: Concurrent writes from multiple processes serialize cleanly without interleaved JSON lines
- **GIVEN:** Two CLI or MCP processes executing allowed writes against the same audit log concurrently
- **WHEN:** Both writes append their `intent` and `outcome` records
- **THEN:** Every line in the JSONL audit log parses as valid JSON with no interleaved or truncated bytes

#### Scenario AC-42: Block unaudited writes
- **GIVEN:** The audit log is unwritable
- **WHEN:** A writer tries to add a card
- **THEN:** No provider mutation occurs

#### Scenario AC-43: Warn on an unrecorded outcome
- **GIVEN:** The provider accepted a change but outcome logging failed
- **WHEN:** Board returns the result
- **THEN:** The successful result includes an audit warning

#### Scenario AC-133: Keep user content out of the audit trail
- **GIVEN:** A checkpoint contains a private note
- **WHEN:** A writer records the checkpoint
- **THEN:** The private note is absent from the audit log

#### Scenario AC-258: Record the signature in the write history
- **GIVEN:** A signed agent writes to a card
- **WHEN:** The write completes
- **THEN:** Its intent and outcome entries hold the signature and no comment text

### FR-08 — Conformance

#### Scenario AC-44: Conformance reflects verified capabilities
- **GIVEN:** Local SQLite and a remote board with declared capabilities
- **WHEN:** The shared adapter suite runs
- **THEN:** Both pass all common behavior and the applicable capability or safe-refusal checks

#### Scenario AC-45: Bound retries on transient reads
- **GIVEN:** A provider consistently returns a transient error with default retry settings
- **WHEN:** A caller lists tasks
- **THEN:** The request stops after three attempts

#### Scenario AC-75: Avoid duplicate writes
- **GIVEN:** The connection drops after a provider may have accepted a new comment
- **WHEN:** The client reaches the request timeout
- **THEN:** Only one comment submission has been sent

#### Scenario AC-103: Reject unsupported operations
- **GIVEN:** A provider has no safe fallback for a requested field
- **WHEN:** A client attempts to write that field
- **THEN:** Board reports unsupported behavior without mutation

#### Scenario AC-132: Qualify each installation independently
- **GIVEN:** A given platform passed Compose tests but lacks a verified native round trip
- **WHEN:** The installer lists local methods
- **THEN:** Native installation is not offered

### FR-09 — Parents and epic plans

#### Scenario AC-52: Capture a standalone task
- **GIVEN:** A developer selects a project
- **WHEN:** The developer supplies only a title to create a task
- **THEN:** The task appears in that project’s backlog

#### Scenario AC-53: Change effort independently
- **GIVEN:** A task has both a model and an effort hint
- **WHEN:** The developer clears the effort through the CLI
- **THEN:** The model returned by `board_show` is unchanged

#### Scenario AC-54: Read the plan from a child
- **GIVEN:** A task belongs to an epic with an objective, decisions and spec references
- **WHEN:** A new session opens the task by key
- **THEN:** The task includes the current epic plan and references

#### Scenario AC-55: Count cancelled tasks separately
- **GIVEN:** An epic has one completed task, one cancelled task and one open task
- **WHEN:** The developer opens the epic
- **THEN:** The progress reads one of two completed with one cancellation

#### Scenario AC-56: Reject a parent outside the project
- **GIVEN:** Two cards belong to different projects
- **WHEN:** The developer tries to make one the parent of the other
- **THEN:** Board rejects the association

#### Scenario AC-79: Separate plan and task
- **GIVEN:** An epic was updated
- **WHEN:** An agent reads its child
- **THEN:** The revised guidance appears separately from the task instructions

#### Scenario AC-276: Make an ordinary task a parent
- **GIVEN:** Two tasks of one project, neither of them an epic
- **WHEN:** The developer runs `faber-board edit` on one task with `--parent` and the key of the other
- **THEN:** `faber-board show` on the first task names the other as its parent

#### Scenario AC-277: Create a card under an ordinary task
- **GIVEN:** A task that is not an epic
- **WHEN:** The developer adds a card with that task as its parent
- **THEN:** The new card has that task as its parent

#### Scenario AC-278: Make an ordinary task a parent through MCP
- **GIVEN:** Two tasks of one project, neither of them an epic
- **WHEN:** An agent sets one as the parent of the other with `board_edit`
- **THEN:** `board_show` on the child returns the other task as its parent

#### Scenario AC-279: Put a card under a card that has a parent
- **GIVEN:** Card B has parent A, and card C has no parent
- **WHEN:** The developer sets B as the parent of C
- **THEN:** C has B as its parent

#### Scenario AC-280: Put an epic under another card
- **GIVEN:** An epic and a task in one project
- **WHEN:** The developer sets the task as the parent of the epic
- **THEN:** The epic has the task as its parent

#### Scenario AC-281: Reject a card as its own parent
- **GIVEN:** A card without a parent
- **WHEN:** The developer sets the card as its own parent
- **THEN:** Board refuses the change

#### Scenario AC-282: Reject a direct child as the parent
- **GIVEN:** Card B has parent A
- **WHEN:** The developer sets B as the parent of A
- **THEN:** Board refuses the change with a message that names A and B

#### Scenario AC-283: Reject a card further below as the parent
- **GIVEN:** Card B has parent A, and card C has parent B
- **WHEN:** The developer sets C as the parent of A
- **THEN:** Board refuses the change with a message that names A and C

#### Scenario AC-284: Keep the current parent after a refusal
- **GIVEN:** Card A has parent P, and card B has parent A
- **WHEN:** The developer tries to set B as the parent of A and Board refuses
- **THEN:** A still has parent P

#### Scenario AC-285: Refuse a parent when the check reaches its limit
- **GIVEN:** A chosen parent with more than 200 cards above it
- **WHEN:** The developer sets it as the parent of a card
- **THEN:** Board refuses the change and says that it could not rule out a cycle

#### Scenario AC-286: Refuse a parent when a card above it cannot be read
- **GIVEN:** On Vikunja, a card above the chosen parent that the Board account cannot read
- **WHEN:** The developer sets the chosen parent on a card
- **THEN:** Board refuses the change and says that it could not rule out a cycle

#### Scenario AC-287: Follow every parent made outside Board
- **GIVEN:** On Vikunja, card B was given the parents X and A by hand
- **WHEN:** The developer sets B as the parent of A
- **THEN:** Board refuses the change

#### Scenario AC-288: Show progress on an ordinary parent
- **GIVEN:** A task that is not an epic has one completed and one open child
- **WHEN:** The developer opens the task
- **THEN:** The progress reads one of two completed

#### Scenario AC-289: Count direct children only
- **GIVEN:** Card A has one open child B, and B has two completed children
- **WHEN:** The developer opens A
- **THEN:** The progress reads none of one completed

#### Scenario AC-290: Show no progress without children
- **GIVEN:** A task that is not an epic has no children
- **WHEN:** The developer opens the task
- **THEN:** No progress is shown

#### Scenario AC-291: Show only the direct parent as guidance
- **GIVEN:** Card C has parent B, and B has parent A
- **WHEN:** An agent opens C
- **THEN:** The guidance holds the text of B and not the text of A

#### Scenario AC-292: Read a cycle made outside Board
- **GIVEN:** On Vikunja, two cards were made parents of each other by hand
- **WHEN:** The developer opens one of them
- **THEN:** The card is shown with the other as its parent

#### Scenario AC-293: Describe a parent as any card in the help
- **GIVEN:** A Board installation
- **WHEN:** The developer reads the command help
- **THEN:** It does not say that a parent must be an epic

#### Scenario AC-294: Report a parent change that was saved in part
- **GIVEN:** On Vikunja, a card has parent P, and Vikunja fails after P was removed and before Q was added
- **WHEN:** The developer sets Q as the parent
- **THEN:** Board reports an uncertain result, says what is known and asks for a fresh read

#### Scenario AC-295: Report a second parent added at the same moment
- **GIVEN:** On Vikunja, another agent gave the card parent X before Board reads it again, so that this read returns X and Y
- **WHEN:** The developer sets Y as the parent
- **THEN:** Board reports a conflict that names X and Y

#### Scenario AC-296: Allow only one of two opposite changes
- **GIVEN:** On SQLite, cards A and B have no parent
- **WHEN:** Two processes set A as the parent of B and B as the parent of A at the same moment
- **THEN:** Only one of the two changes is saved

#### Scenario AC-297: Warn about several parents
- **GIVEN:** On Vikunja, a card has the parents X and A
- **WHEN:** The developer opens the card
- **THEN:** A warning names X and A

#### Scenario AC-298: Refuse to change several parents
- **GIVEN:** On Vikunja, a card has the parents X and A
- **WHEN:** The developer sets Y as its parent
- **THEN:** Board refuses the change and the card keeps X and A

#### Scenario AC-299: Accept a parent below a foreign cycle
- **GIVEN:** On Vikunja, cards A and B were made parents of each other by hand, and card C has no parent
- **WHEN:** The developer sets A as the parent of C
- **THEN:** C has A as its parent

#### Scenario AC-300: Repair a cycle
- **GIVEN:** On Vikunja, cards A and B were made parents of each other by hand
- **WHEN:** The developer removes the parent of A
- **THEN:** A has no parent

#### Scenario AC-301: Reject a missing parent
- **GIVEN:** No card with the chosen key exists
- **WHEN:** The developer sets it as the parent of a card
- **THEN:** Board refuses the change and says that the parent was not found

#### Scenario AC-302: Create no dependency by grouping
- **GIVEN:** Two cards without dependencies
- **WHEN:** The developer makes one the parent of the other
- **THEN:** Neither card has a dependency

#### Scenario AC-303: Keep a parent open
- **GIVEN:** A parent in progress has one open child
- **WHEN:** The child is moved to done
- **THEN:** The parent stays in progress

#### Scenario AC-304: Replace a parent
- **GIVEN:** A card has parent P
- **WHEN:** The developer sets Q as its parent
- **THEN:** The card has Q as its only parent

#### Scenario AC-305: Remove a parent
- **GIVEN:** A card has parent P
- **WHEN:** The developer clears the parent
- **THEN:** The card has no parent

#### Scenario AC-306: Warn about an unreadable parent
- **GIVEN:** On Vikunja, a card has a parent that the Board account cannot read
- **WHEN:** The developer opens the card
- **THEN:** The card is shown with a warning that its parent could not be read

#### Scenario AC-307: Accept a parent at the limit
- **GIVEN:** A chosen parent with exactly 200 different cards above it, none of them the card itself
- **WHEN:** The developer sets it as the parent of the card
- **THEN:** The card has the chosen parent

#### Scenario AC-308: Keep the empty progress of an epic
- **GIVEN:** An epic has no children
- **WHEN:** The developer opens the epic
- **THEN:** The empty progress is shown

#### Scenario AC-309: Show no ratio for an incomplete list
- **GIVEN:** A task that is not an epic has more children than Board can list
- **WHEN:** The developer opens the task
- **THEN:** The progress shows no ratio

#### Scenario AC-310: Keep the JSON fields in the CLI
- **GIVEN:** A task that is not an epic has a parent and a child
- **WHEN:** The developer runs `faber-board show` on the task with `--json`
- **THEN:** The parent text and the progress are in the same fields as in version 0.1.0

#### Scenario AC-311: Keep the JSON fields in MCP
- **GIVEN:** A task that is not an epic has a parent and a child
- **WHEN:** An agent opens the task with `board_show`
- **THEN:** The parent text and the progress are in the same fields as in version 0.1.0

#### Scenario AC-312: Describe a parent as any card in MCP
- **GIVEN:** A connected MCP client
- **WHEN:** An agent reads the tool descriptions
- **THEN:** None of them says that a parent must be an epic

#### Scenario AC-313: Use neutral headings on a card
- **GIVEN:** A task that is not an epic has a parent that is not an epic, and a child
- **WHEN:** The developer runs `faber-board show` on the task
- **THEN:** No heading calls the parent or the task an epic

#### Scenario AC-314: Refuse to remove several parents
- **GIVEN:** On Vikunja, a card has the parents X and A
- **WHEN:** The developer clears the parent
- **THEN:** Board refuses the change and the card keeps X and A

#### Scenario AC-315: Edit another field of a card with several parents
- **GIVEN:** On Vikunja, a card has the parents X and A
- **WHEN:** The developer changes its title
- **THEN:** The title is changed and the card keeps X and A

### FR-10 — Handoff

#### Scenario AC-58: Resume from another client
- **GIVEN:** A writer saved a checkpoint through the CLI with completed work, checks, remaining work, a next action and a confirmed remote revision
- **WHEN:** A fresh MCP session opens the task on the same board
- **THEN:** The latest checkpoint shows the saved handoff including author, time, branch, remote reference and revision

#### Scenario AC-59: Keep local fixes visible beside a PR
- **GIVEN:** A PR exists and the worker reports newer local edits after a review
- **WHEN:** Another session reads the latest checkpoint
- **THEN:** The latest work is reported as local edits

#### Scenario AC-60: Preserve a checkpoint across ordinary comments
- **GIVEN:** A task has a checkpoint followed by a normal comment that resembles a checkpoint
- **WHEN:** An agent reads the task
- **THEN:** The original checkpoint remains the latest handoff

#### Scenario AC-61: Reject incomplete handoff
- **GIVEN:** A valid checkpoint exists
- **WHEN:** A writer attempts to record a checkpoint without a next action
- **THEN:** Board rejects the incomplete submission

#### Scenario AC-63: Recover from an interruption
- **GIVEN:** Two checkpoints were saved before the session crashed
- **WHEN:** A new session reads the task by key
- **THEN:** The second checkpoint is still the latest handoff

#### Scenario AC-64: Keep phase separate from stage
- **GIVEN:** An active task is in `in_progress`
- **WHEN:** The writer records a testing checkpoint
- **THEN:** The card remains in `in_progress`

#### Scenario AC-80: Reject imitation checkpoints
- **GIVEN:** A writer with comment access supplies a reserved checkpoint marker as ordinary text
- **WHEN:** The writer submits the comment
- **THEN:** Board rejects the attempted forgery
