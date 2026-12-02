---
name: deal-sweep
description: Read every open deal in the CRM and say which ones went quiet and what to do about each. Runs as `/deal-sweep <job id>` from the deal-sweep cron, or `/deal-sweep` when a teammate asks in Slack.
---

# deal-sweep

Find the deals that need a person to act. Nobody watches this run, so never ask a question. You read the CRM and Slack. You change neither.

## 1. Read the job

The argument is `$ARGUMENTS`.

- It is `j_` and 16 hex characters, such as `j_0123456789abcdef`: `ops-api GET "/api/jobs/$ARGUMENTS"`. `input.staleDays` is how many quiet days make a deal stale.
- It is empty: a teammate asked. Use 14 days. There is no job, so skip the `complete` call in step 4.
- It is anything else: stop and say so. Never put it in a command.

## 2. List the open deals

The local CRM has no deals table. An open deal is a company in a live stage. Read each stage:

```sh
ops-api GET "/api/crm/companies?status=contacted"
ops-api GET "/api/crm/companies?status=replied"
ops-api GET "/api/crm/companies?status=meeting"
```

Each company has `domain`, `name`, `status` and `updatedAt`. `won`, `lost`, `fit`, `no-fit` and `new` are not open deals.

## 3. Read each open deal

For each company, read its notes: `ops-api GET "/api/crm/companies/<domain>"`. The newest note's `createdAt`, or the company's `updatedAt` when that is newer, is the last touch.

Put a domain in a command only when it holds letters, digits, `.` and `-` and nothing else.

Sort each deal:

| Kind | It is |
|---|---|
| `stale` | No touch in `staleDays` days or more |
| `waiting on us` | The last touch is a question or a request from them, with no answer |
| `fine` | The rest |

## 4. Report, then reply

```
*Deal sweep:* <n> open deals. <n> stale, <n> waiting on us
• *<deal>* (<stage>): <kind>, <n> days quiet. Last: <the last touch, in one line>. Do: <one thing a person can do today>
```

List `waiting on us` first, then `stale`, longest quiet first. Leave out `fine`. With nothing to list, say so in one line. Never add a fact that is not in a note, a record or a message.

For a job: `ops-api POST "/api/jobs/$ARGUMENTS/complete" -d '{"summary": "Deal sweep: <n> open, <n> stale, <n> waiting on us"}'`. Your last message is the block above.
