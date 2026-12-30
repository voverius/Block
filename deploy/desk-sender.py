#!/usr/bin/env python3
"""Connects the desk on this computer with Block, which cannot reach it.

It asks the desk's own server for its state and sends that to Block, every 2 seconds while someone
looks at the Desk page and every 30 seconds otherwise. Presses made in Block arrive while it waits
in Block's /next, go to the desk's server, and its answer goes back. See docs/hosting.md, Desk.

DESK_URL           the desk's server, with /api/state and /api/press under it
BLOCK_URL          the address Block is opened at
BLOCK_AGENT_TOKEN  the token Block was started with
DESK_NAME          optional: what the page is called instead of Desk
DESK_LOGO          optional: a PNG with a transparent background, at most 32 KB. Its shape stands
                   for the desk in Block, in the colour of the text around it
"""

import base64
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

WATCHED, IDLE = 2, 30  # seconds between two states
WAIT = 25  # seconds a question for presses stays open
RETRY = 3  # seconds before trying again after a failure

LOCAL = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def call(url, method="GET", body=None, token=None, timeout=10):
    """Gives the JSON answer of a server, None when it is empty."""
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(url, data, headers, method=method)
    with LOCAL.open(request, timeout=timeout) as answer:
        text = answer.read()
    return json.loads(text) if text else None


def iso(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).isoformat(timespec="seconds")


# A chat or a project thread in the Claude desktop app. Nothing else may be opened from Block.
CHAT = re.compile(r"claude://claude\.ai/(epitaxy/local_[\w-]+|code/project/[\w-]+\?thread=[\w-]+)",
                  re.ASCII)


def open_chat(address):
    """Opens a chat in the desktop app here, for pages whose links cannot. None, or why not."""
    if not CHAT.fullmatch(str(address)):
        return "bad press"
    program = shutil.which("xdg-open") or "open"
    try:
        subprocess.run([program, address], timeout=5, check=True, stdin=subprocess.DEVNULL,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError) as failed:
        print(f"open: {type(failed).__name__}", file=sys.stderr, flush=True)
        return "not opened"
    return None


def brand():
    """The desk's own name and logo, as far as they are set."""
    found = {}
    if os.environ.get("DESK_NAME"):
        found["name"] = os.environ["DESK_NAME"]
    if os.environ.get("DESK_LOGO"):
        logo = Path(os.environ["DESK_LOGO"]).expanduser().read_bytes()
        if not logo.startswith(b"\x89PNG") or len(logo) > 32_768:
            sys.exit("DESK_LOGO must be a PNG of at most 32 KB")
        found["logo"] = "data:image/png;base64," + base64.b64encode(logo).decode()
    return found


class Chats:
    """What the Claude desktop app knows about its chats and the desk does not."""

    PROJECT = re.compile(r'Project: \\*"([^"\\]{1,80})\\*" \(id: `?(chan_\w+)`?\)', re.ASCII)
    THREAD = re.compile(r"claude\.ai/code/project/(chan_\w+)\?thread=(cmsg_\w+)", re.ASCII)
    HEAD = 100  # lines of a transcript in which a thread is told its project

    def __init__(self, home):
        self.records = home / ".config/Claude/claude-code-sessions"
        self.transcripts = home / ".claude/projects"
        self.read = {}  # each record by its file, read again only when it changed
        self.found = {}  # each thread's project, and when to look again if there was none

    def by_session(self):
        kept = {}
        for path in self.records.glob("*/*/local_*.json"):
            try:
                changed = path.stat().st_mtime_ns
                if self.read.get(path, (0,))[0] != changed:
                    self.read[path] = changed, json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            record = self.read[path][1]
            if record.get("cliSessionId"):
                kept[record["cliSessionId"]] = record
        return kept

    def project(self, ident):
        """The name of a thread's project and the thread's place in it, from what it was told at
        its start. The app has no better source, so after a change there this may find nothing."""
        known, again = self.found.get(ident, (None, 0))
        if known or time.monotonic() < again or not re.fullmatch(r"[\w-]+", ident):
            return known
        for path in self.transcripts.glob(f"*/{ident}.jsonl"):
            with path.open(encoding="utf-8", errors="replace") as lines:
                head = "".join(line for _, line in zip(range(self.HEAD), lines))
            name, thread = self.PROJECT.search(head), self.THREAD.search(head)
            if name and thread and name[2] == thread[1]:
                known = name[1], f"code/project/{thread[1]}?thread={thread[2]}"
        self.found[ident] = known, time.monotonic() + 60
        return known

    def improve(self, state):
        """Corrects idle ages, which a restart of the app resets, and tells which project a
        thread belongs to: it then works under the project's main chat."""
        records = self.by_session()
        places = {}
        for agent in state["agents"]:
            record = records.get(agent["id"], {})
            last = record.get("lastActivityAt")
            if last and agent["state"] == "idle":
                then = datetime.fromisoformat(agent["since"]).timestamp() * 1000
                agent["since"] = iso(min(last, then))
            # A desk that knows the levels sends them; the app's records fill in for others.
            spawn = record.get("remoteControlSpawn") or {}
            if "level" not in agent and spawn.get("projectThreadChild"):
                agent["level"] = "thread"
            if agent.get("level") == "thread":
                found = self.project(agent["id"])
                if found:
                    name, place = found
                    links = {"app": f"claude://claude.ai/{place}",
                             "web": f"https://claude.ai/{place}"}
                    places[agent.get("app")] = name, links
                    agent.update(links, project=agent.get("project") or name)
        for ask in state["asks"]:
            chat = ask.get("chat") or {}
            if chat.get("app") in places:
                name, links = places[chat["app"]]
                ask.update(chat=links, project=name)


class Sender:
    def __init__(self, desk, block, token):
        self.chats = Chats(Path.home())
        self.brand = brand()
        self.desk = desk.rstrip("/")
        self.agent = block.rstrip("/") + "/api/agent/desk"
        self.token = token
        self.watched = False
        self.now = threading.Event()  # set when a new state should go at once
        self.trouble = {}  # what is failing, so that each is logged once and not every 3 seconds

    def note(self, part, error=None):
        text = None if error is None else f"{type(error).__name__}: {error}"
        if self.trouble.get(part) != text:
            print(f"{part}: {text or 'works again'}", file=sys.stderr, flush=True)
        self.trouble[part] = text

    def send_states(self):
        while True:
            self.now.clear()
            pause = WATCHED if self.watched else IDLE
            try:
                state = self.improved(call(self.desk + "/api/state"))
                call(self.agent, "PUT", state, self.token)
                self.note("state")
            except (OSError, ValueError) as error:
                self.note("state", error)
                pause = RETRY
            self.now.wait(pause)

    def improved(self, state):
        try:
            self.chats.improve(state)
            self.note("chats")
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
            self.note("chats", error)  # the desk's own state still counts
        return {**state, **self.brand}

    def carry_presses(self):
        while True:
            try:
                watched = str(self.watched).lower()
                url = f"{self.agent}/next?wait={WAIT}&watched={watched}"
                found = call(url, token=self.token, timeout=WAIT + 10)
                self.note("presses")
            except (OSError, ValueError) as error:
                self.note("presses", error)
                time.sleep(RETRY)
                continue
            started = found["watched"] and not self.watched
            self.watched = found["watched"]
            for press in found["presses"]:
                self.press(press)
            if started or found["presses"]:
                self.now.set()

    def press(self, press):
        """Hands one press to the desk and its answer to Block. Never twice: the owner sees a
        press that went missing and presses again."""
        error = None
        body = press["body"]
        try:
            if body.get("verdict") == "open":
                error = open_chat(body.get("href"))
            else:
                call(self.desk + "/api/press", "POST", body, timeout=6)
        except urllib.error.HTTPError as refused:
            try:
                error = json.load(refused)["error"]
            except (ValueError, KeyError, TypeError):
                error = f"HTTP {refused.code}"
        except (OSError, ValueError) as failed:
            self.note("press", failed)
            error = "away" if isinstance(failed, urllib.error.URLError) else "unknown"
        try:
            call(f"{self.agent}/presses/{press['id']}", "POST", {"error": error}, self.token)
        except (OSError, ValueError) as failed:
            self.note("press", failed)


def main():
    missing = [name for name in ("DESK_URL", "BLOCK_URL", "BLOCK_AGENT_TOKEN")
               if not os.environ.get(name)]
    if missing:
        sys.exit(f"set {', '.join(missing)}")
    sender = Sender(*(os.environ[name] for name in
                      ("DESK_URL", "BLOCK_URL", "BLOCK_AGENT_TOKEN")))
    threading.Thread(target=sender.send_states, daemon=True).start()
    sender.carry_presses()


if __name__ == "__main__":
    main()
