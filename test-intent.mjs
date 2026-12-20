// Tests for public/intent.js. Run with: node test-intent.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// a data: URL loads it as a module whatever package.json says
const { parseIntent } = await import("data:text/javascript," + encodeURIComponent(readFileSync(new URL("./public/intent.js", import.meta.url), "utf8")));

const P = (name, project, dept, lead) => ({ id: lead ? "lead:" + project : name.toLowerCase() + "-" + project[0], name, project, dept, lead: !!lead });
const ctx = {
  people: [P("Pixel", "todo-app", "frontend"), P("Echo", "todo-app", "qa"), P("Patch", "todo-app", "frontend"), P("Gale", "weather-api", "qa"), P("Echo", "weather-api", "backend"),
    P("Rivet", "todo-app", "c-mob"), P("Mary Ann", "weather-api", "data"), P("Lead", "todo-app", "", true), P("Lead", "weather-api", "", true)],
  depts: [["research", "Research"], ["frontend", "Design & UI"], ["backend", "Server & API"], ["data", "Data"], ["qa", "QA & Testing"], ["review", "Code Review"], ["docs", "Docs & Writing"], ["ops", "Build & Release"], ["c-mob", "Mobile App", "todo-app"], ["general", "General"]].map(([id, label, project = null]) => ({ id, label, project })),
  projects: ["todo-app", "weather-api"], here: null, target: null,
};
const todo = { ...ctx, here: "todo-app" };
let n = 0;
const is = (text, want, c = todo) => { n++; assert.deepEqual(parseIntent(text, c).map(({ label, ...i }) => (assert.ok(label, text), i)), want, text); };
const msg = (to, text) => ({ do: "message", to, text }), agent = (id) => ({ kind: "agent", id }), sec = (project, dept) => ({ kind: "section", project, dept }), lead = (p) => ({ kind: "lead", id: "lead:" + p }), all = (project) => ({ kind: "everyone", project });
const brk = (on, who, minutes) => ({ do: "break", on, who, ...(minutes ? { minutes } : {}) }), hire = (project, dept, text, name) => ({ do: "hire", project, dept, text, ...(name ? { name } : {}) });

// messages
is("ask QA to check the login page", [msg(sec("todo-app", "qa"), "Check the login page")]);
is("Ask the QA team to check the login page.", [msg(sec("todo-app", "qa"), "Check the login page.")]);
is("ask QA to look", [msg(sec("todo-app", "qa"), "Look"), msg(sec("weather-api", "qa"), "Look")], ctx);
is("ask testing in weather api to look", [msg(sec("weather-api", "qa"), "Look")]);
is("tell Pixel the colours changed", [msg(agent("pixel-t"), "The colours changed")]);
is("please tell pixel that we ship today", [msg(agent("pixel-t"), "We ship today")]);
is("tell Pixal to stop", [msg(agent("pixel-t"), "Stop")]);
is("tell Mary Ann to rest the data", [msg(agent("mary ann-w"), "Rest the data")]);
is("ask Echo if it passes", [msg(agent("echo-t"), "If it passes")]);
is("ask Echo if it passes", [msg(agent("echo-t"), "If it passes"), msg(agent("echo-w"), "If it passes")], ctx);
is("ask the lead to plan it", [msg(lead("todo-app"), "Plan it")]);
is("ask the mobile app team to fix it", [msg(sec("todo-app", "c-mob"), "Fix it")], ctx);
is("ask design and UI to fix it", [msg(sec("todo-app", "frontend"), "Fix it")]);
is("tell everyone to save their work", [msg(all("todo-app"), "Save their work")]);
is("Pixel, use blue:\nthe dark one", [msg(agent("pixel-t"), "Use blue:\nthe dark one")]);
is("hey Pixel use blue", [msg(agent("pixel-t"), "Use blue")]);
is("tell them to hurry", [msg(agent("gale-w"), "Hurry")], { ...todo, target: agent("gale-w") });
is("ask docs to write it up", [hire("todo-app", "docs", "Write it up")]);       // nobody there: a new agent
// breaks
is("give Pixel a break", [brk(true, agent("pixel-t"))]);
is("Give Pixel a 15 minute break.", [brk(true, agent("pixel-t"), 15)]);
is("let the QA team take a break for five minutes", [brk(true, sec("todo-app", "qa"), 5)]);
is("send Pixel to the lounge for half an hour", [brk(true, agent("pixel-t"), 30)]);
is("give everyone a coffee break", [brk(true, all("todo-app"))]);
is("everyone back to work", [brk(false, all(null))], ctx);
is("back to work everyone", [brk(false, all("todo-app"))]);
is("call Pixel back", [brk(false, agent("pixel-t"))]);
is("end Pixel's break", [brk(false, agent("pixel-t"))]);
// hiring
is("hire someone for docs to write the readme", [hire("todo-app", "docs", "Write the readme")]);
is("hire someone for docs in weather-api to write the readme", [hire("weather-api", "docs", "Write the readme")]);
is("hire a tester called nova to try the form", [hire("todo-app", "qa", "Try the form", "Nova")]);
is("start a new agent to tidy up", [hire("todo-app", "general", "Tidy up"), hire("weather-api", "general", "Tidy up")], ctx);
is("hire someone for docs", [hire("todo-app", "docs", "")]);
// several at once: "hire 5 people" is five people, not one person told to hire five
const team = (project, dept, text, count, asked) => ({ ...hire(project, dept, text), count, ...(asked ? { asked } : {}) });
is("hire 5 people", [team("todo-app", "general", "", 5)]);
is("hire 5 people to write tests", [team("todo-app", "general", "Write tests", 5)]);
is("hire three testers to check the login", [team("todo-app", "qa", "Check the login", 3)]);
is("get me 2 more agents for docs", [team("todo-app", "docs", "", 2)]);
is("start 3 new agents to tidy up", [team("todo-app", "general", "Tidy up", 3)]);
is("hire a couple of agents", [team("todo-app", "general", "", 2)]);
is("hire 12 people", [team("todo-app", "general", "", 6, 12)]);
is("hire 1 person to fix it", [hire("todo-app", "general", "Fix it")]);
is("get me another agent for the mobile app to fix it", [hire("todo-app", "c-mob", "Fix it")], ctx);
// fire and music
is("fire Pixel", [{ do: "fire", id: "pixel-t" }]);
is("let Echo go", [{ do: "fire", id: "echo-t" }]);
is("fire Pixal", []); is("fire the QA team", []); is("fire the lead", []); is("fire everyone", []);   // never a guess, never a crowd
is("play music", [{ do: "music", on: true }]); is("turn the music off", [{ do: "music", on: false }]); is("stop the music please", [{ do: "music", on: false }]);
// plain text stays text
for (const t of ["", "fix the login bug", "Patch the server", "fire up the server", "tell the user what went wrong", "ask for a name in the form", "add a new button to the page", "get the tests to pass", "start the server", "hire purchase page is broken", "hire 2fa page fix", "hire 10 minutes of music", "note: use blue", "play a sound when music starts", "call the API back to back", "give the button a break line", "let the user go back to the list", "stop it", "tell Pixel"]) is(t, []);
assert.equal(parseIntent("give Pixel a break", todo)[0].label, "Give Pixel a break");
assert.equal(parseIntent("ask QA to look", ctx)[1].label, "Send to QA & Testing in weather-api");
assert.equal(parseIntent("everyone back to work", ctx)[0].label, "Call everyone on all floors back to work");
console.log(`intent: ${n} phrases ok`);
