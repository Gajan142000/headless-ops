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

First ask the CRM what you already know. Write `{"filter": {"domains": {"root_domain": {"$eq": "<domain>"}}}, "limit": 1}` to a file and run `attio-api POST /v2/objects/companies/records/query -d @body.json`. With a record, read its notes: `attio-api GET "/v2/notes?parent_object=companies&parent_record_id=<record id>&limit=10"`. No key or no record is normal: go on.

Then run two or three `exa-api /search` calls: the domain, the company name with "funding" or "customers", the person's name with the company. Find what they sell, to whom, how many people, the stage, and one recent fact.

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
  "writes": [{ "type": "attio.note", "domain": "<domain>", "title": "Research", "body": "<the block above>" }]
}
```

Leave out `writes` when the answer is `no fit`. Your last message is the block above.
