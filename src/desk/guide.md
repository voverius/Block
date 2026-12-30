# The Desk for agents

What the owner's coding agents do and ask. A running Block answers with this page at
`GET /api/agent/desk`. Every request here needs `Authorization: Bearer <token>`, with the server's
`BLOCK_AGENT_TOKEN`.

## The computer with the agents

`deploy/desk-sender.py` makes these calls for a desk that already has a server of its own.

- `PUT /api/agent/desk` sends the whole state, `{"asks": [...], "agents": [...]}`, and replaces the
  one before. `web/src/lib/desk.ts` describes both. Send it every 2 seconds while `watched`, else
  every 30
- `GET /api/agent/desk/next?wait=25&watched=false` answers
  `{"watched", "presses": [{"id", "body"}]}`: as soon as there is a press or `watched` differs from
  what you sent, else after `wait` seconds
- `POST /api/agent/desk/presses/<id>` takes `{"error": null}` once a press is saved, or the reason
  it is not. The owner waits at most 8 seconds for it

## Threads

`PUT /api/agent/desk/threads/<id>` is how a thread of a Claude project tells the Desk about
itself. `<id>` is `$CLAUDE_CODE_REMOTE_SESSION_ID`, the same for the thread's whole life. Each
report replaces the one before. Report at the start of a turn, when what you do changes, and as the
last step of a turn.

```sh
curl -sS --fail-with-body -H "Authorization: Bearer $BLOCK_AGENT_TOKEN" -X PUT --json '{
  "project": "Garden", "title": "Plan the beds", "state": "blocked",
  "question": "Roses or beans in the first bed?", "context": "Beans must be sown this week.",
  "url": "https://claude.ai/code/..."
}' "$BLOCK_URL/api/agent/desk/threads/$CLAUDE_CODE_REMOTE_SESSION_ID"
```

| Field | Meaning |
|---|---|
| `project`, `title` | Needed: the project's name and the thread's |
| `state` | `working`, `blocked`, `review` or `done`, described below |
| `doing` | What it does now, in a few words |
| `question` | Needed when `blocked` or in `review`: one sentence of at most 120 characters |
| `context` | At most 240 characters, and only what the owner needs to answer |
| `url` | The thread's address. The owner answers there, not on the Desk |

`blocked` cannot go on without the owner, `review` is ready for them to look at, and `done` takes
the thread off the Desk.

A new question notifies the owner's phone. Report `working` as soon as they answered, or the card
stays up.

The owner reads the card at a glance:
- One report asks one thing: the one that unblocks the most. Never mention that more is waiting
- Use the owner's own words, no process terms and no ticket or pull request numbers
- Say what they decide or do, not how you got there

A thread that says `working` and then nothing for an hour is shown as idle. After 30 days without a
report it is forgotten.
