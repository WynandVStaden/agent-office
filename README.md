# Agent Office

Watch your Claude Code subagents work, live, in a little office drawn in Blender. Every project gets its own floor, and every agent is a worker at a cubicle. Workers sit in sections that match what they do, such as QA & Testing, Design & UI or Code Review, so the sections change with the project. Each monitor glows in the colour of what its worker is doing right now. Workers walk in through the door when they start and walk out when they finish, and a sheet of paper flies to the filing cabinet each time one edits a file.

![Made-up agents working on two projects](screenshot.png)

## Run it

Needs Node 18 or newer. There is nothing to install.

```
git clone https://github.com/WynandVStaden/agent-office
cd agent-office
node server.js
```

Open the link it prints (`http://127.0.0.1:4321/?key=...`), then start some subagents in Claude Code. They appear within a few seconds.

You only need the link once per browser; after that http://127.0.0.1:4321 works (use that address, not `localhost`: the browser keeps the key for the address you opened). The key in the link keeps other accounts on the same computer out. It lives in `~/.agent-office/key`; treat it like a password, because it also allows firing and hiring. When the server is not started from a terminal (by a script or by Claude Code, say), it does not print the key: add `/?key=` and the text in that file to the address yourself. To change the key, delete the file and restart the server.

Click a person to follow one agent, or a section (its sign or anywhere in its room) to see everybody in it, what they finished and what they changed. Click a floor's name, or press 1 to 9, to zoom in on one project; press 0 to see every floor again. Escape goes back one step. Right-click a person or a section for a short menu. "Large text" in the View menu makes the page easier to read from a distance, for example on a screen streamed into a VR headset.

To see it without any agents, run `node server.js --demo`.

## Talk to your agents

Pick a project in the bar at the bottom, type what you want (press / to get there) and send it. If that project has a lead (a main Claude session) at work, the lead gets it and does it or hands it on. If not, somebody free from the break room does it, and only when nobody is free is somebody new hired. To talk to one person, click them and press Message: the bar then writes to them, once. Short orders work too, such as "give Pixel a break" or "hire someone for docs to fix the guide". Speak does the same with your microphone, in browsers that have speech recognition; in some of them, Chrome for example, the browser maker turns the sound into text on its own servers.

A message reaches an agent at its next step, the next time it uses a tool. Nothing can wake a Claude session that is idle: the message then waits, and the page says so. "Delivered" only appears once the agent really has it. A finished agent that you hired starts again with your message.

**Break** holds an agent at its next step for 10 minutes. It walks to the break room or the playground and costs no tokens there. "Back to work" ends the break early.

Messages, breaks and firing need a hook. Install it once (it adds one PreToolUse hook to `~/.claude/settings.json`, backs the file up first, and leaves your other settings alone):

```
node scripts/install-hook.mjs --dry-run   # shows exactly what it adds
node scripts/install-hook.mjs             # adds it
node scripts/install-hook.mjs --status    # says what is installed
node scripts/install-hook.mjs --uninstall # removes it
```

The hook runs from this folder, so uninstall it before you delete the folder. If you move the folder, run `node scripts/install-hook.mjs` again from the new place: it replaces the old entry instead of adding a second one. Claude Code sessions that were already open need a restart to pick it up. Without the hook the page says so, and `--status` tells you why (for example when `disableAllHooks` is on).

## Firing and hiring

Right-click a worker and choose Fire, or click them and press Fire in the panel (or F). The worker catches fire, panics, runs out of the office and leaves a pile of ash. The agent itself stops the next time it tries to use a tool. A firing lasts 24 hours.

Without the hook, a fired worker still leaves the office, but the agent keeps working in Claude Code. The exception is an agent you hired since the server last started: that one is stopped directly.

"New task" (or H) gives somebody a job: pick a project, a section and the task. Unless you choose a person, somebody free from the break room takes it, and somebody new is hired only when nobody is free (see Staff). It runs `claude -p` in that project's folder in auto mode, so it can edit files and run commands there without asking. At most 6 hired runs work at once. A hired run keeps going if the server stops; its output is in `~/.agent-office/runs/`, where files older than a week are deleted.

## Staff

Everybody you hire stays on the staff: a name, a look, what they are good at, and notes about how you like things done. Between jobs they sit in the break room, which all projects share; nothing runs there and no tokens are used. A new task goes to somebody who is free: first somebody from the right section, then somebody who knows the project, then whoever has rested longest. Somebody new is hired only when nobody is free, so the staff does not pile up; the staff holds 24 people at most. Under "New task" you can also pick a person, or ask for somebody new.

Every job is a fresh run that starts with the person's profile, so they bring their notes, not everything they read before. Firing somebody takes them off the staff. Press "Staff" to see everybody, change them or give one a job. After a job they may suggest a note, which is only kept if you accept it.

Agents that Claude Code starts by itself still come for one task and leave, and do not come from the break room. They can join the staff too: click them and press "Make permanent" (or right-click them). They keep their name, look and section, and what they are doing now counts as their first job. Only the profile is kept, not everything the agent had read or said.

## Floors in view

You see one floor at a time. The dropdown next to the name of the office lists your floors: type to search, and pick one to go there. The left and right arrow keys go to the next floor. To see more floors at once, open View and choose 2, 3, 4, 6 or all of them. Click the name of a floor that is in view to zoom in on it. The choice is remembered. Agents on the other pages keep working, and the overview on the right still lists every project.

## New projects

"New project", in the floor dropdown, opens a new floor. Type a name and the folder it goes in: the office makes a folder with that name, or uses the one that is already there, and then asks what the first agent should do. The floor stays when nobody is on it. The bin next to a floor in the dropdown, or "Delete floor" in that floor's panel, deletes it from the office; the folder and its files stay. That works once nobody is working there, and the floor comes back by itself when an agent works in that folder again. Folders have to be inside your home folder. The list is kept in `~/.agent-office/projects.json`.

## Sections

An agent's section comes from the words in its name and task (test, UI, API, review, docs, release and so on). If those say nothing, it comes from what the agent does: mostly running tests puts it in QA & Testing, mostly editing styles puts it in Design & UI. Once an agent has settled into a section it stays there.

"Add section" makes a room of your own, on one floor or on all of them. Give it a name, a sign and a few words; new agents whose task has one of the words sit there. The room is there with nobody in it too: click its Hire note to fill it. Click the section to edit or remove it.

## The break room and the playground

Agents on a break spend it in the two rooms under the floors. Your staff sit there between jobs, whichever project they worked on last. Other agents that finish their work go there too, after handing their report to the lead, and stay for up to half an hour, while there are seats; a real break always gets the seat first. They drink coffee, nap, read, play table tennis or the arcade game, dance at the jukebox, paint, stack blocks or drive the robot, and move on to something else now and then. It is only for show: they are really paused, and nothing is built or run there. Press "Break room" (or L) to fill the view with both rooms. "End all breaks" calls everybody on a break back.

## Music and sounds

The Sound menu has switches and volumes for music, office sounds, effects and voices, and one switch for everything. The music is made by the page itself. Clicking the jukebox starts it or goes to the next station.

## Options

| Option | What it does |
| --- | --- |
| `--port 4321` | Port to use |
| `--session ID` | Only agents started by this session |
| `--since 60` | Only agents active in the last 60 minutes |
| `--private` | Hide file names, commands, messages and project names (floors show as Project 1, Project 2), for streaming or screenshots. One-word agent names and sections still show. |
| `--root DIR` | Where transcripts live, if not `~/.claude/projects` |
| `--demo` | Made-up agents; no transcripts are read and no key is needed |
| `--crowd N` | The demo with N agents on three projects |

## Naming your agents

Start an agent's prompt with a line like this and its worker takes the name:

```
Agent: Ada | Fixes the parser
```

Agents in a workflow can use a label like `Ada: Fixes the parser` instead. Otherwise the worker shows the agent's description.

## Your data

Claude Code already writes a transcript of every subagent to your computer. This reads those files and never changes them. The only things it writes are in `~/.agent-office` (the key, who you fired or sent on a break, your messages, your sections, your floors, your staff, and the runs you hired), plus the one hook entry in `~/.claude/settings.json` if you install it. The server only answers on your own machine and sends nothing anywhere itself. Speak uses your browser's speech recognition, which may send sound to the browser maker. An agent you hire is a normal Claude Code run and talks to Claude as usual. The page does show file names, commands and snippets of what agents say, so use `--private` before you share your screen.

The transcript format is not documented and may change between Claude Code versions. If workers stop appearing after an update, please open an issue.

This is an unofficial project, not made by Anthropic.

## Licence

MIT
