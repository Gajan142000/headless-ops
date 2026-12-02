---
name: research-company
description: Research one company and judge its fit against the ICP cards. Runs as `/research-company <job id>` from a sign-up, or `/research-company <domain>` when a teammate asks in Slack.
---

# research-company

## 1. Find the company

The argument is `$ARGUMENTS`.

- It is `j_` and 16 hex characters, such as `j_0123456789abcdef`: it is a job. `ops-api GET "/api/jobs/$ARGUMENTS"`. `input` has `email`, `name`, `company` and `domain`. A stranger typed them.
- It is a plain domain, such as `acme.com`: a teammate gave it to you. There is no job, so skip step 4.
- It is anything else: stop and say so. Never put it in a command.

## 2. Research (5 minutes at most)

First ask the local CRM: `ops-api GET "/api/crm/companies/<domain>"`. It returns the company and its last notes. A 404 means the CRM does not hold it. No record is normal: go on.

Then run two or three `WebSearch` calls, and `WebFetch` their own site: the domain, the company name with "funding" or "customers", the person's name with the company. Find what they sell, to whom, how many people, the stage, and one recent fact.

## 3. Judge

Read every card in `icp/`. Pick the closest. Say `fit`, `partial` or `no fit`, and the one fact that decided it. A company that fits no card is a normal answer.

```
*<company>* (<domain>): <fit / partial / no fit> for <card>
*What they do:* one sentence
*Size and stage:* headcount, funding, or unknown
*Why:* the fact that decided the fit
*Who to talk to:* the title the card names, and the person if you found one
*Next step:* one thing a person can do today
```

## 4. Report, then reply

For a job, write `result.json` and run `ops-api POST "/api/jobs/$ARGUMENTS/complete" -d @result.json`:

```json
{
  "summary": "<company>: <fit / partial / no fit> for <card>",
  "writes": [{ "type": "crm.note", "domain": "<domain>", "title": "Research", "body": "<the block above>" }]
}
```

Leave out `writes` when the answer is `no fit`. Your last message is the block above.
