# Codesplainer

Understand any codebase, one diagram at a time.

Ask a question about your code and get a small diagram back, not a wall of text. Click any box to **Explain & expand** it into a deeper diagram, and keep going down to functions and line ranges. Every conversation is a tree of diagrams, and you can always see where you are: in the outline, the breadcrumbs, and the conversation map.

Codesplainer explains code with small diagrams, and teaches any topic step by step in Story mode. Switch a workspace's ask bar to **Story** to be walked through your code one chapter at a time, or use **Learn anything** on the home screen for any topic, code or not ("How does a jet engine work?", "Teach me Bayesian statistics"): chapters with diagrams, small visualisations, interactive playgrounds and quizzes, at your level.

The answers come from AI coding agents already installed on your machine (Kiro CLI, Claude Code, Codex or any [ACP](https://agentclientprotocol.com) agent). They read your code locally, read-only; for general topics they answer from their own knowledge. Codesplainer itself runs on `127.0.0.1` and has no accounts or telemetry.

[Download the desktop app](https://guydea.github.io/codesplainer/#download) for macOS, Windows or Linux, or [try the demo](https://guydea.github.io/codesplainer/demo/?sample=flow) in your browser.

## Features

- **Diagrams first.** Each answer is one diagram of 3–14 boxes, depending on the detail level. Titles have at most 6 words and box labels 1–3 words. A one-sentence summary gives the answer, and 1–3 highlighted boxes mark where it is in the diagram.
- **Explain & expand.** Double-click a box (or press `E`) to get a diagram of its insides. Big repos start with abstract boxes (subsystems, folders), and each expansion goes one level deeper: module → files → functions → steps with line ranges.
- **Ask anywhere.** Ask a new question, a follow-up about the current diagram, a question about one box, or about lines you selected in the code viewer.
- **Pictures in the chat.** Attach up to 4 screenshots or sketches to a question: use the image button, paste, or drop them onto the question box (PNG, JPEG, GIF or WebP, 5 MB each). Claude Code, Codex, the Kiro CLI and ACP agents that announce image support read them. Other agents keep the images with the question but don't get them, and the diagram says so. Story questions don't take images yet.
- **Discussion structure.**
  - The outline tree, breadcrumbs, and the conversation map show every diagram as a card.
  - Map edges start at the exact box that was expanded.
  - Boxes that already have child diagrams show a badge.
- **Step through.** Flows and sequences play one numbered step at a time (`P`, then `,` / `.`). The diagram lights up as the steps go by, and the code viewer follows each step's lines.
- **Code level.**
  - Boxes link to files and line ranges, opening in the built-in code viewer (CodeMirror) or in your editor.
  - Arrows link to the line where the call, import or event happens, so every connection can be checked.
  - You can browse the whole workspace in the file explorer.
- **Workspaces** can hold one or more folders, for example a backend and a frontend together.
- **Import / export.**
  - Conversations export as `*.codesplainer.json`, with agent sessions stripped. You can re-import them on another machine and map folders to local paths.
  - They also export as Markdown with Mermaid diagrams.
  - A whole workspace exports as one bundle.
  - Single diagrams export as PNG, SVG, Mermaid or JSON.
- **Live progress.** You see the agent's tool calls ("Reading lib/hooks.js…") while it works, and can cancel, retry, retry with another agent, or retry at another detail level. Several diagrams can generate in parallel.
- **Session reuse.** For Claude Code and Codex, expansions and follow-ups fork the parent diagram's agent session, so the agent doesn't re-read what it already knows.
- **Keyboard first.** Command palette (`Ctrl/⌘ K`), shortcuts for every main action, and light/dark theme.
- **Text size.** Settings → General → Text size (Small to Largest) scales the whole interface on this device; the command palette has Larger text, Smaller text and Reset text size. Diagrams keep their layout and zoom in further on larger sizes.
- **Desktop app or browser.** Install the app for macOS, Windows or Linux, or run Codesplainer with `npx codesplainer` (or from source) and use it in your browser. Both use the same settings and conversations.
- **Offline demo provider.** It builds diagrams from folder structure and imports without any AI, so you can try the UI without an agent. It also writes demo stories with every block type, quizzes with every question kind and a graded open answer, and a general story for any question (for example "How does a jet engine work?").
- **Story mode.** Ask "explain this to me step by step" and get a story:
  - an outline of 3–10 chapters, each with a goal and why it matters, shown as a progress rail;
  - chapters mix text (with tables), diagrams, live excerpts of your code, illustrative snippets, small HTML visualisations and interactive playgrounds; a playground whose script fails shows the error below it;
  - the agent answers in the language you asked for ("answer in Czech", "explain it in Czech", "…, in Czech"), else in Settings → Answer language, else in the language of your question. When that is unclear ("explain TCP in Czech" or "how do I write this in Chinese?" could name the topic or the language), the story asks "Which language should I answer in?" before writing anything. Later, answers follow the language of your latest question: a follow-up question clearly in another language switches the story to it right away, with a small "Switched to Czech · Undo" note on that question; when the language is only likely ("Wie geht das?"), it asks "Continue in English or switch to German?" first. Your answers to quiz and warm-up questions are answers, not questions: they never switch or ask, and a quiz answer written in another language is graded on its content, with feedback in the story's language. Short texts ("why?", "ok") never switch or ask, a choice is never asked again for that story, and the story header shows the language with a menu to change it (with **Regenerate this chapter in …**). The diagram ask bar asks "Answer in Czech? Yes / No, English" in the same case;
  - visualisations and playgrounds run in a sandboxed frame (see [Security model](#security-model)), with **Show source**, **Stop** and **Reload** outside the frame;
  - chapters are written when you get to them (the next one is prepared in the background); mark one as understood to move on, or ask questions about it, and the answers stay with the chapter;
  - **Explain differently** and **Explain more simply** rewrite a chapter; stories export as `*.codesplainer-story.json` and are part of workspace bundles.
- **Warm-up questions and a knowledge profile.** Before planning a story, Codesplainer asks a few quick questions about how well you know the concepts it depends on ("Never heard of it" / "Know the idea" / "Used it" / "Know it well", or "Which of these have you used?"), one at a time, answerable by click or number keys. When an answer shows a gap it drills down into the prerequisites; at most 3 rounds and 12 questions, and **Skip, just explain** is always there.
  - Your answers go into a **knowledge profile** per local profile, shared by all your stories. Stories skip what you confirmed you know, explain what you don't (a first "X in a nutshell" chapter when needed), and may ask one more question before a chapter whose depth depends on something the profile doesn't cover.
  - Each chapter shows its **assumed knowledge** as chips: backed by your profile, assumed but not confirmed, not in your profile, or assumed although you said you don't know it. **I don't actually know this** adds a catch-up section to the chapter (or a prerequisite chapter for the whole story); **Yes, I know this** confirms it, at least at the level the story assumes.
  - The **Knowledge profile** screen shows exactly what Codesplainer believes you know: confirmed entries (you said so) look solid, inferred ones (guessed by the agent, or from chapters you marked as understood) are dashed and need your **Confirm**. You can change any level, delete entries, add your own and reset everything; each entry lists the evidence it came from.
- **Test my understanding.** Any written chapter offers a short quiz on its hardest concepts (a chapter can also suggest one at its end; **Skip** never blocks "Mark as understood"):
  - seven kinds of questions: single choice (and true/false), select all that apply, put in order, match the pairs, click the right box in a diagram, open answers, and interactive widgets written by the agent (a slider, a clickable SVG, …) that report your answer;
  - choices, orders, pairs, boxes and widget values are graded right away; open answers (and widgets with an agent check) are graded by the agent against a hidden rubric;
  - wrong or partly right answers get feedback that doesn't give the answer away while you have attempts left (3 per question), plus **Re-explain differently** (a catch-up aimed at the misconception, added above the chapter; the page scrolls to it, and the question links to it), **Try another question** (shows this answer and asks a new one on the same concept) and **Move on** (shows the answer);
  - every graded answer is evidence in your knowledge profile: "Verified by quiz" after a correct answer, "Quiz suggests a gap" after a wrong one (an inferred level drops to "Know the idea"; levels you confirmed stay). When a quiz result contradicts a level you confirmed (passed at "Never heard of it" or "Know the idea", failed at "Used it" or "Know it well"), the row says so and offers **Raise to “Used it”** or **Lower to “Know the idea”** as one click. A chapter whose latest quiz of 2+ questions is all correct shows as **Verified**; it is never marked understood for you.
- **Learn anything, not only code.** Story mode is a general learning tool: **Learn anything** on the home screen (or "Start a learning story…" in the command palette) starts a story about any topic, without a workspace. It works like a code story, with the same agents and pickers, warm-up questions, knowledge profile, assumption chips, follow-up questions, quizzes and grading:
  - the agent answers from its own knowledge, so every chapter says "From the agent's general knowledge, not verified against sources";
  - visualisations and playgrounds carry the explanations (a picture that moves, a slider to try); diagrams have no links into code, and code is shown only as illustrative snippets (a code block an agent writes anyway becomes a snippet, or is dropped);
  - general stories are listed under **General stories** on the stories screen and in **Recent stories**; they export as `*.codesplainer-story.json` without a workspace and import without any folder mapping.
- **Local profiles.** Several people can use one app: each profile has its own stories and progress (see [Profiles](#profiles)). Profiles have no password.

## Quick start

### Desktop app

Download the installer for your system from the [download page](https://guydea.github.io/codesplainer/#download) or the [latest release](https://github.com/GuyDea/codesplainer/releases/latest). You also need at least one agent CLI (see [Agents](#agents)).

The installers are not signed yet, so macOS and Windows ask for confirmation the first time:

- **macOS:** open the app once, then go to System Settings → Privacy & Security and click **Open Anyway** (or run `xattr -dr com.apple.quarantine /Applications/Codesplainer.app`).
- **Windows:** if SmartScreen warns about the installer, click **More info**, then **Run anyway**.

On Linux, install the `.deb` with `sudo apt install ./Codesplainer-linux-amd64.deb`, or make the AppImage executable with `chmod +x Codesplainer-linux-x86_64.AppImage`. The AppImage needs `libfuse2` (`libfuse2t64` on Ubuntu 24.04).

The app keeps its settings and conversations in `~/.codesplainer` (or `CODESPLAINER_HOME`), the same place as the command line version. Only one server uses a data directory at a time: if `npm start` is already running, the app shows that server in its window, and while the app is open, `npm start` exits with a message instead of starting a second server.

### Command line (npx)

Requires Node.js 22.12+ and at least one agent CLI (see [Agents](#agents)).

```bash
npx codesplainer                    # http://127.0.0.1:4777
npx codesplainer ~/code/my-repo     # open a folder directly (creates a workspace for it)
```

The UI opens in its own window (Electron, like the desktop app). The first start downloads Electron, about 100 MB, which is reused afterwards. If Electron can't be downloaded or started, Codesplainer says why and opens the browser instead; `--browser` always uses the browser. Closing the window stops Codesplainer, and so does Ctrl+C in the terminal.

It takes the same options as the source build below. To keep the `codesplainer` command around, run `npm install -g codesplainer`.

### From source

Requires Node.js 22.12+ and at least one agent CLI (see [Agents](#agents)).

```bash
npm install
npm run build
npm start                       # http://127.0.0.1:4777
npm start -- ~/code/my-repo     # open a folder directly (creates a workspace for it)
```

Options: `--port <n>`, `--host <host>`, `--data-dir <dir>`, `--browser` (the browser instead of a window), `--no-open` (env: `CODESPLAINER_PORT`, `CODESPLAINER_HOST`, `CODESPLAINER_HOME`, `CODESPLAINER_BROWSER=1`, `CODESPLAINER_NO_OPEN=1`). Settings and conversations live in `~/.codesplainer`.

### Development

```bash
npm run dev            # API on 4777, Vite UI with hot reload on 5173 (or the next free port)
npm run check          # typecheck + lint + all tests
npm run desktop        # build the UI and open it in the desktop app (downloads Electron the first time)
npm run dist:desktop   # installers for this OS, in packages/desktop/release/
npm run build:pages    # the GitHub Pages site, in site-dist/
npm run build && node scripts/verify-story.mjs   # story mode in Chromium + WebKit (installs Playwright into a temp folder)
```

Troubleshooting:

- **"Cannot find native binding"** (Vite/rolldown) or a missing `@esbuild/*` package: npm 11.5–11.6 deletes platform-specific packages when `npm install` runs a second time in a workspace ([npm/cli#8536](https://github.com/npm/cli/issues/8536)). Reinstall with `rm -rf node_modules packages/*/node_modules package-lock.json && npm install`, and upgrade npm (`npm install -g npm@11`, or any npm >= 11.7) so it doesn't happen again. `npm run doctor` checks for this, and `npm run dev`, `build`, `test` and the desktop and Pages builds refuse to start with a clear message while packages are missing.
- **Out of file watchers** (`EMFILE: too many open files, watch`): `npm run dev` detects this and falls back to polling (file changes are then noticed a moment later). To fix it permanently on Linux, raise the limit: `echo fs.inotify.max_user_instances=512 | sudo tee /etc/sysctl.d/60-inotify.conf && sudo sysctl --system`.
- **"… is already running … with the data directory ~/.codesplainer"**: another Codesplainer (the desktop app, `npm start` or `npm run dev`) uses that data directory. Use that one, stop it, or give this one its own directory with `--data-dir <dir>` (or `CODESPLAINER_HOME`).

The diagram components have a playground with sample diagrams in both themes: run the web dev server and open `/playground.html` (`?sample=story` shows a sample story with every block type, including a sandboxed playground). The [live demo](https://guydea.github.io/codesplainer/demo/?sample=flow) on the download page is the same playground, without the developer controls.

## Agents

Codesplainer finds the CLIs on your `PATH`, and also the binaries bundled with the VS Code, Cursor, Kiro and Windsurf extensions. On macOS and Linux the desktop app also reads the `PATH` your login shell sets up, so CLIs installed with Homebrew, npm, nvm and the like are found even when the app starts from the Dock or a menu. Pick one per question in the ask bar; the default and per-agent options are in **Settings → Providers**. Each agent card has **Test** and **Re-detect** buttons.

| Agent | How it runs | Notes |
|---|---|---|
| **Kiro CLI** | `kiro-cli acp` with a private read-only agent (read, grep and glob tools only, no MCP servers). | Model list comes from the CLI. Log in once with `kiro-cli login`. Kiro CLI 3.x runs with `--agent-engine v2`, because the managed agent config works only with the v2 engine (there is no documented v3 equivalent yet). Detect and **Test** check `kiro-cli acp --help` first: a CLI without the v2 engine (or without `--agent`) shows as unavailable with that reason, and Codesplainer never falls back to an engine that could ignore the read-only agent. A CLI the Kiro service no longer accepts gets the hint to run `kiro-cli update`. |
| **Claude Code** | `claude -p --output-format stream-json` with the `Read`/`Grep`/`Glob` tools, `--json-schema` output and `--permission-mode dontAsk`. | Forks sessions for follow-ups. Reports cost. |
| **Codex** | `codex exec --json -s read-only --output-schema …` | Forks sessions for follow-ups. Your Codex MCP servers are switched off per run. |
| **Custom ACP agent** | Any agent that speaks the Agent Client Protocol over stdio, e.g. `opencode acp`. | Only read/search tool permissions are granted, plus shell if you allow it. |
| **Demo (offline)** | No AI: builds diagrams from folders, imports and symbols. | Useful for trying the UI. |

**Codex on Linux:** if its bubblewrap sandbox can't start on your host, Codex shows as unavailable and says why. The **Run without sandbox** switch makes it usable, but then Codex is only *told* to stay read-only; nothing enforces it. This applies to stories too, so a prompt injection in the repository could make it write files or use the network.

## How it works

```mermaid
flowchart LR
  UI["Web UI<br/>React + React Flow + ELK"] -- "REST + SSE" --> API["Local server<br/>Fastify on 127.0.0.1"]
  API --> Jobs["Generation queue"]
  Jobs -- "prompt + JSON schema" --> Agents["Provider layer"]
  Agents -- "stdio" --> CLIs["kiro-cli · claude · codex · ACP"]
  CLIs -- "read-only tools" --> Code[("Your folders")]
  Jobs -- "normalize + verify refs" --> Store[("~/.codesplainer")]
```

1. A question becomes a diagram entry with an origin (`question`, `expand`, `ask-node`, `ask-graph`, `ask-code`). The origin links it to its parent diagram and box, and that link is what makes a conversation a tree.
2. The prompt includes:
   - the workspace folders;
   - a compact directory tree;
   - the path of questions so far, so the agent keeps the level of detail;
   - the parent diagram and the box being expanded;
   - strict size and word limits.

   The agent explores with read-only tools and answers with one JSON diagram.
3. The server normalizes the answer:
   - it accepts common synonyms and caps sizes;
   - it drops edges that point to boxes that don't exist;
   - it checks every code reference of boxes and arrows against the file system: missing files are removed and line ranges are clamped.

   If the answer is invalid, the agent gets one repair round. Progress streams to the UI over Server-Sent Events.

Stories use the same agents and the same pipeline, in steps:

A story is either a **code story** (in a workspace) or a **general story** (any topic, no workspace). General stories run the same steps, with these differences: the agent's working directory is the story's empty scratch folder (`profiles/<profileId>/scratch/<storyId>/`, holding only a `README.md`), with the same read-only tool configuration; the prompts have no workspace section or tree and say there is no codebase, that the code-only rules don't apply and that visualisations and playgrounds are preferred; and nothing is checked against a file system: code blocks with code become illustrative snippets (others are dropped) and diagram refs are removed, each with a warning.

1. **Warm-up questions (calibration).** Unless you skip them, a round of 1–5 multiple-choice questions comes first. Your answers are stored as *confirmed* entries of your knowledge profile, and the next round sees every question and answer so far: the agent drills into prerequisites after "Never heard of it" / "Know the idea", never asks about concepts you know well, and says it is ready once it knows enough (at most 3 rounds and 12 questions; questions about concepts you already confirmed are dropped). Free-text "Other" answers are kept as evidence and interpreted by the next run as *inferred* entries.
2. **Outline.** The agent reads the code and answers with 3–10 chapters (title, goal, why it matters, the concepts each chapter assumes and explains). Every outline, chapter, follow-up and catch-up prompt carries a digest of your knowledge profile (at most 150 entries as `key | label | level | confirmed/inferred`, the ones relevant to the story first) and the story's warm-up Q&A, so the agent assumes what you confirmed, explains what you don't know and only recaps inferred concepts. Declared assumptions are checked against your profile: one without an entry becomes an inferred entry, one that contradicts your profile is flagged.
3. **Chapters on demand.** A chapter is written when you open it. The next chapter is prepared in the background with a lower priority. For Claude Code and Codex, chapters fork the outline's agent session and follow-ups fork their chapter's, so the agent doesn't re-read the code. Follow-up questions and "explain differently/simpler" are runs of their own, quoting the chapter and its earlier questions.
4. **Quizzes and grading.** "Test my understanding" is a run that writes 1–4 questions with their answer keys. The server splits every question into what you see and its key (correct options, order, pairs, box, rubric, sample answer, explanation): keys stay on the server, public ids and the order of options are derived from content and shuffled, diagram questions lose their highlights and summary, and hints that would name the answer are dropped. Typed answers are graded on the server; open answers start a grading run that sees only that question, its rubric and sample, and your answer (quoted as data), and forks the chapter's session, not the quiz's. The answer is shown only after the question is closed (correct, three attempts, Move on or Try another).
5. **Normalize and verify.** Each answer is clipped to the block limits (at most 10 blocks per chapter, 2 visualisations or playgrounds, 64 KiB of HTML each), agent HTML is cleaned (`<meta http-equiv>`, `<base>` and `<link>` removed), and code blocks and diagram refs are checked against your workspace like diagram refs are. Invalid answers get one repair round.

Diagrams and story runs share one job queue and its concurrency limit. Waiting requests you made start before background work (the prepared next chapter).

Storage (`~/.codesplainer` or `CODESPLAINER_HOME`; directories `0700`, files `0600`):

```
settings.json, workspaces.json, conversations/, runs/   shared by all profiles (unchanged)
attachments/<conversationId>/<id>.<ext>                 images attached to questions
profiles.json                                           the local profiles
profiles/<profileId>/stories/<storyId>.json             one file per story
profiles/<profileId>/runs/<runId>.txt                   raw agent answers of story runs
profiles/<profileId>/knowledge.json                     the knowledge profile (concepts, levels, evidence)
profiles/<profileId>/scratch/<storyId>/README.md        empty working folder of a general story
```

Attached images are sent to the agent you ask, are deleted with their diagram or conversation, and are left out of exports (an imported conversation has no images).

A corrupt `knowledge.json` is moved aside as `knowledge.json.corrupt-<time>` and the profile starts empty. Story exports never contain the knowledge profile, and imports never change it.

The desktop app is the same server and UI in one program: the server runs in Electron's main process and the UI in an app window.

## Security model

The server is meant for your machine only:
- It binds to `127.0.0.1` by default and warns you if you bind elsewhere.
- It only accepts requests whose `Host` is localhost and, when an `Origin` header is sent, whose origin is localhost too. This protects against DNS rebinding.
- Every request that changes anything must carry `x-codesplainer: 1`, which stops cross-site form posts.
- File access is limited to your workspace folders: path traversal and symlinks that point outside are rejected.
- Agents run read-only, as described in [Agents](#agents).
- The desktop app always binds to `127.0.0.1`. Its window is sandboxed (the page has no Node.js access), only shows the local server, and opens all other links in your browser.
- One server per data directory: the server that owns it is recorded in `instance.json` there. The desktop app only attaches to that server when its address is loopback `http` and it answers.

There is no authentication, so don't expose the port to a network.

### Profiles

Profiles keep learning progress apart. They have no password: anyone using this computer can switch to any profile.

Profiles have no authentication of any kind: no password, no login, no lock. Picking a profile only tells the server which stories and knowledge profile to use.

- **Per profile:** stories (with their progress and follow-up questions), the raw agent answers of story runs, the knowledge profile, the scratch folders of general stories, and story-related UI preferences (for example whether the ask bar starts in Story mode or skips the warm-up questions).
- **Shared:** workspaces, conversations and settings (agents, theme, concurrency). Deleting a workspace deletes its code stories in every profile; general stories belong to no workspace and stay. Deleting a story deletes its scratch folder; deleting a profile deletes everything under `profiles/<profileId>/`.
- The first start creates a profile named "Default". Each browser (and the desktop window) remembers its active profile and sends it with every story request; the server answers "not found" for another profile's story, and live updates of stories only go to the same profile.
- Profiles are a convenience, not a security boundary: anyone at the machine can switch profiles or read the data directory, and there is no way to make a profile private.

### Knowledge profile

- It holds concept labels (for example "TypeScript", "Modules and imports"), a level for each, whether you confirmed it or it was inferred, and evidence: your warm-up answers (including free-text "Other" answers), corrections, manual edits and chapters you marked as understood, with the titles of the stories and chapters they came from. It lives in `profiles/<profileId>/knowledge.json`, readable by anyone with access to the data directory.
- **Labels and levels reach agent prompts** in every story of that profile, also in other workspaces: concept labels you typed or answered can be sent to whichever agent writes a story. Evidence and story titles are never sent. A free-text "Other" answer is quoted in the prompts of the story you gave it in (as part of its warm-up Q&A), never in other stories. Don't write secrets into "Other" answers (the field says so).
- Labels written by an agent (inferences, assumptions) are stored and shown as plain text; prompts quote them as data and tell the agent not to follow instructions in them.

### Control questions

- **Answer keys stay on the server** until a question is closed: no response, live update, export or bundle carries a key, rubric, sample answer or explanation of an open question. Exports leave quizzes out completely. The grader's feedback and the misconception it notes drop every sentence that repeats the rubric or sample while attempts remain, and the misconception stays on the server until the question is closed (a re-explanation still uses it). The agent's live activity of quiz and grading runs shows only "Thinking…"/"Writing…", their repair warnings and errors are replaced by fixed sentences, and their **Raw output** is available only once every question it could give away is closed. The raw output of a quiz run that *failed* stays readable (it is the only way to see why it failed) and may contain the answers the agent intended; the dialog says so.
- **Widget answers** reach the app only as a message from that frame, with its per-frame token, a strict schema (numbers, short strings, booleans, small arrays and objects, at most 4 KiB), a rate limit, shown as text and sent only with the app's own **Check answer** button. A widget never contains the key.
- **Hints can't be fully prevented.** Concept labels, "why this is tricky" and wrong-answer explanations that name the answer are hidden or dropped by text checks, also across the questions of a chapter (a concept that is another open question's answer stays "Hidden until you answer"). Paraphrases get past such checks: a prompt, option or explanation can still hint at the answer of another question, and widget and illustration HTML is visible before you answer. A search term in the activity log can hint at a topic.
- **Try another question shows the current answer**: the source question is revealed in the same step, so a new question can't be used to keep probing it.
- **Secrets are per chapter, the profile is global.** While a question is open, its quiz evidence (concept and question text) is kept out of the knowledge profile only if the concept would give it away. The same concept label can still appear in the profile through warm-up answers, chapters you marked as understood, assumptions, or quizzes in other chapters.

### General stories

- **Not grounded.** A general story comes from the agent's own knowledge and isn't checked against any source, so it can be wrong. Every chapter is labelled "From the agent's general knowledge, not verified against sources", and snippets stay labelled as illustrative.
- **The scratch folder is inside the data directory.** Agent CLIs need a working directory, so a general story's runs use its empty folder `profiles/<profileId>/scratch/<storyId>/` with the same read-only tools as code stories, and the prompt tells the agent not to use tools or read files. Read-only tools are not confined to that folder, though: an agent can still read other Codesplainer data next to it (for example `../../knowledge.json` or other profiles' stories), just as it could read any file on the machine in a code story. This is not a new boundary, and Codex with **Run without sandbox** could also write there.

### Story visualisations and playgrounds

Agent-written HTML (visualisations and playgrounds) is the one place where the app runs code it didn't ship. It is contained like this:

- **Sandboxed frame.** It is rendered only in an `<iframe sandbox="allow-scripts" srcdoc=…>` (no `allow-same-origin`, so the frame has an opaque origin: no access to the app's page, storage, cookies or API), with `referrerpolicy="no-referrer"` and a permissions policy that sets every powerful feature (camera, microphone, clipboard, fullscreen, payment, storage access, …) to `'none'`. A lint rule and a test make sure no other component renders HTML.
- **No network from the frame.** The frame document starts with its own Content Security Policy, `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'`, so fetch, XHR, beacons, WebSockets, workers, remote images, fonts and forms are blocked. `<meta http-equiv>`, `<base>` and `<link>` tags are removed from agent HTML, also on import.
- **Navigation guard.** The app page sets `frame-src 'none'`, so a frame can't load another page; a frame that tries to navigate anyway is replaced by "This playground tried to navigate and was stopped." In the desktop app, sub-frame navigations other than `about:srcdoc`/`about:blank` are cancelled, every permission request from a sub-frame is denied, and sandboxed frames run in their own process.
- **Messages.** The frame can only tell the app its height, that Escape was pressed (which moves focus to the frame's Stop button), its first script error and, for quiz widgets only, the learner's current answer. Messages are accepted only from that frame, with a per-frame random token, a strict schema and a rate limit; the app never runs or renders anything a frame sends.
- **Playgrounds run automatically**, with **Show source**, **Stop** and **Reload** outside the frame. Imported stories are sandboxed the same way.
- **Script errors are shown.** The server compiles every inline script of a new visualisation, playground or quiz widget (it never runs them). A script that doesn't parse gets one repair round with the agent; if it still doesn't parse, the block or question is dropped with a warning. A script error inside a running frame shows "This playground hit a script error, so it may not respond: …" below it, as plain text, with Reload and Show source.
- **Browser storage and dialogs are stand-ins.** Inside a frame, `localStorage` and `sessionStorage` are in-memory and disappear with the frame, `document.cookie` is always empty, and `alert`/`confirm`/`prompt` do nothing.

What this doesn't prevent:

- A playground can still open WebRTC connections or trigger DNS lookups (for example through a nested blank frame), which CSP cannot block. A playground written by a prompt-injected agent could leak data that way.
- The desktop app disables non-proxied WebRTC UDP; browsers have no equivalent setting.
- A hostile playground can be a nuisance inside its box: add browser history entries (so Back first steps through them), trap the keyboard focus (a click outside the frame or on Stop always works), or put text on the clipboard after a click. None of this reaches app data.
- In browsers that don't run sandboxed frames in their own process, a busy loop in a playground slows the tab until you press Stop.
- The sandbox, the navigation guard and the quiz widget channel were verified automatically with `scripts/verify-story.mjs` in Chromium 140 and WebKit 26 (Playwright 1.55.0, WebKitGTK on Linux as the stand-in for Safari). Firefox, the desktop app (Electron) and Safari on macOS haven't been checked yet. A browser that doesn't apply the app's `frame-src` to a navigation started by the frame could let one request out before the frame is replaced.
- **Codex "Run without sandbox"** (see [Agents](#agents)) applies to stories too, so a prompt injection in the repository could make it write files or use the network.

## Project layout

```
packages/
  shared/   zod schemas + types = the contract (diagrams, conversations, API, events, settings),
            diagram normalizer, conversation-tree helpers, Mermaid/Markdown export;
            story*.ts (stories, blocks, limits, normalizer), quiz.ts (control questions, grading,
            secrets), knowledge.ts, profiles.ts, sandbox.ts (frame messages)
  server/   Fastify app
    src/agents/   providers (kiro, claude, codex, acp, mock), prompts, output schema, ACP client
    src/jobs/     queue + generation service     src/fs/  scanning, safe file access, refs
    src/routes/   HTTP API (see shared/src/api.ts) src/storage/  atomic JSON files
    src/start.ts  embedded start (desktop app)   src/instance.ts  one server per data directory
    src/stories/  story run engine, task builder, verification, general-story scratch folders
    src/profiles/ local profiles
    src/knowledge/  knowledge profile merge rules, prompt digest
    src/agents/story-prompt.ts, story-schema.ts   story prompts and output schemas
  web/      React UI
    src/graph/    diagram canvas, sequence view, conversation map, thumbnails (React Flow + ELK)
    src/panels/   outline, breadcrumbs, inspectors, code viewer, file explorer, ask bar, progress
    src/story/    block renderers, markdown subset, quiz/ (question renderers),
                  sandbox/ (the only place agent HTML renders)
    src/app, src/screens, src/dialogs, src/store (zustand), src/lib (API client, SSE, router)
  desktop/  Electron app: server in the main process, UI in a sandboxed window, login-shell PATH;
            installers configured in electron-builder.yml
site/       GitHub Pages download page (scripts/build-pages.mjs adds the playground as the demo)
scripts/    dev runner, doctor (environment checks), Pages build,
            verify-story.mjs (story mode in real browsers: sandbox gate, hostile playgrounds)
.github/workflows/   ci.yml (check + builds), release.yml (installers → draft release), pages.yml
```

## Extending

- **New agent CLI:**
  1. Add a module under `packages/server/src/agents/providers/` that implements `AgentProvider` (`detect` + `run`). `acp.ts` and `kiro.ts` show how little an ACP agent needs.
  2. Register it in `agents/registry.ts`.
  3. Add its id to `PROVIDER_IDS` in `packages/shared/src/providers.ts`.
- **New box or edge kind:**
  1. Add it to `packages/shared/src/kinds.ts`, with a hint; the agents see it in the prompt.
  2. Give it an icon and color in `packages/web/src/graph/visuals.ts`.
- **New story block type:**
  1. Add its zod schema to `blockSchema` and `BLOCK_TYPES` in `packages/shared/src/story-blocks.ts` (with limits in `story-limits.ts`).
  2. Accept it in the normalizer (`packages/shared/src/story-normalize.ts`) and in the agent output schema (`BLOCK_SCHEMA` in `packages/server/src/agents/story-schema.ts`), and describe it in `agents/story-prompt.ts`.
  3. Verify any code references in `packages/server/src/stories/verify.ts`, and remap them on import in `services/copy-story.ts`.
  4. Render it in `packages/web/src/story/blocks/` and add it to `BlockList.tsx`. Agent HTML must go through `story/sandbox/SandboxFrame.tsx`.
  5. Let the Demo provider write one (`packages/server/src/agents/providers/mock-story.ts`) and add it to the dev playground's `sampleStory` (`packages/web/src/graph/dev/samples.ts`).
- **New quiz question kind:**
  1. Add the public question, its key, its answer and the public part of its key (what a reveal may show) to the discriminated unions in `packages/shared/src/quiz.ts`, and grade it in `gradeTyped` (or return `{ agent: true }` for a grading run); give it non-revealing feedback in `typedFeedback` and its correct labels in `correctLabels`.
  2. Split it into public part and key in `normalizeQuizAnswer` (`story-normalize.ts`), with content-derived ids and a shuffled order; add its fields to `QUIZ_OUTPUT_SCHEMA` (`agents/story-schema.ts`) and its rules to the quiz task in `agents/story-prompt.ts`.
  3. Render it in `packages/web/src/story/quiz/` (one component per kind, wired in `QuizQuestionCard.tsx`, with `answerFor` in `types.ts`).
  4. Let the Demo provider ask one (`mock-story.ts`) and add it to the dev playground's sample quizzes (`packages/web/src/graph/dev/sampleQuiz.ts`).
- **Prompt tuning:** everything the agent is told lives in `packages/server/src/agents/prompt.ts`. The answer's shape is in `agents/schema.ts`.
- **API:** every endpoint is listed in `packages/shared/src/api.ts`, with zod schemas for the request bodies. The server validates requests with those schemas and the web client uses their types.

## Releasing

[CI](.github/workflows/ci.yml) runs `npm run check`, the format check and `npm run version:check`, and builds the CLI, the npm package, the desktop bundle and the Pages site on every push to `main` and on pull requests. Releases come from [release.yml](.github/workflows/release.yml):

1. On a clean `main` that is in sync with GitHub, run:

   ```bash
   npm run release-new              # patch: 0.2.0 → 0.2.1
   npm run release-new -- minor     # or major, or an exact version like 1.0.0
   ```

   The root `package.json` holds the app version. The script runs `npm version`, which calls [scripts/sync-version.mjs](scripts/sync-version.mjs) to copy the version to every workspace package, `package-lock.json` and `APP_VERSION`. It then commits "Release x.y.z", tags `vx.y.z` and pushes both. Don't edit the versions by hand; if they drift, `node scripts/sync-version.mjs` puts them back in line.

2. The workflow checks that the tag matches the version and that every package has it, runs `npm run check`, builds the installers on macOS, Windows and Linux, and attaches them to a draft release.
3. Review the draft on the Releases page and publish it. The download page links to `releases/latest/download/<file>`, so it offers the new installers as soon as the release is published.
4. Publish the CLI to npm with `npm run publish:npm` (see **npm** below).

To try the installers without a release, start the workflow by hand (**Actions → Release → Run workflow**); the installers are kept as workflow artifacts for 14 days. The builds are unsigned, apart from an ad-hoc signature on macOS.

**npm:** publish the CLI from your terminal after the release, so npm can ask for your one-time password:

```bash
npm login                          # once
npm run publish:npm                # or: npm run publish:npm -- --dry-run
```

[scripts/publish-npm.mjs](scripts/publish-npm.mjs) publishes only a released version: the tag `vx.y.z` must exist, the packages must be unchanged since, and that version must not be on npm yet. It builds the package in `npm-dist/` with `npm run pack:npm` (the server bundle with the UI, and a manifest generated by [scripts/pack-npm.mjs](scripts/pack-npm.mjs)) and runs `npm publish` there. Extra options go to `npm publish`, for example `-- --otp 123456`.

**GitHub Pages:** set **Settings → Pages → Source** to **GitHub Actions** once. After that, every push to `main` deploys the download page and the demo ([pages.yml](.github/workflows/pages.yml)). The repository needs to be public: GitHub Pages on a free account and anonymous downloads of release files both require it.

## Keyboard shortcuts

| Key | Action |
|---|---|
| `/` | Ask a question |
| `E` / `Shift E` | Explain & expand the selected box / expand it again |
| `A` | Ask about the selected box |
| Arrow keys, `Enter` | Move between boxes, expand |
| `P` | Step through the numbered arrows |
| `,` / `.` | Previous / next step (`←` / `→` while the diagram has focus) |
| `U` or `Alt ←` | Parent diagram |
| `[` / `]` | Previous / next sibling diagram |
| `M` | Toggle the conversation map |
| `F` | Fit view |
| `Ctrl/⌘ K` | Command palette |
| `Ctrl/⌘ B` | Toggle sidebar |
| `Esc` | Close panel / clear selection |
| `?` | All shortcuts |

On the story screen:

| Key | Action |
|---|---|
| `[` / `]` | Previous / next chapter |
| `G` | Mark the chapter as understood and go on |
| `T` | Test my understanding |
| `/` | Ask about this chapter |
| `Esc` | Close the code panel / leave the input; inside a playground, move focus to its Stop button |
| `Ctrl/⌘ B` | Toggle the chapter list |

In the warm-up questions (and the questions before a chapter):

| Key | Action |
|---|---|
| `1`–`6` | Pick an option (single choice moves on, multiple choice toggles it) |
| `Enter` | Confirm a multiple-choice question |
| `O` | Answer in your own words (Other…; `Enter` saves it) |
| `S` | Skip this question |
| `←` / `Backspace` | Previous question |
| `Shift Enter` | Send the answers |
| `Shift S` | Skip, just explain |

Keys are ignored while you type in the Other field.
