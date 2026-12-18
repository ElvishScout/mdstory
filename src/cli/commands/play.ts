import readline from "node:readline";
import { input, confirm as confirmPrompt, number, select } from "@inquirer/prompts";
import type MarkdownIt from "markdown-it";
import type {
  DebugInfo,
  Scope,
  StoryDecision,
  StoryDecisionFields,
  StorySession,
  StorySessionSavedData,
  StoryStep,
} from "../../index.js";
import { fromPath } from "../../index.js";
import { attachKeypressDecoder } from "../keypress.js";
import { createMarkdownRenderer } from "../markdown.js";
import { GameMenu } from "../menu.js";

export interface PlayCommandOptions {
  debug?: boolean;
}

/**
 * Print one debug block per rendered section: a `[debug] <path>:` header and
 * one indented `key: value` line per scope entry. The terminal counterpart of
 * the browser default, which logs the scope as a foldable object. Goes to
 * stderr, dimmed, so it never reads as story text.
 */
function logDebug({ path, scope }: DebugInfo): void {
  const entries = Object.entries(scope);
  const lines = [];

  if (entries.length === 0) {
    lines.push(`[debug] ${path}: {}`);
  } else {
    lines.push(`[debug] ${path}:`);
    for (const [key, value] of entries) {
      lines.push(`  ${key}: ${JSON.stringify(value)}`);
    }
  }

  const dim = process.stderr.isTTY;
  process.stderr.write(lines.map((line) => (dim ? `\x1b[2m${line}\x1b[0m` : line)).join("\n") + "\n\n");
}

/** The currently active AbortController, if a prompt is in progress. */
let activeController: AbortController | null = null;

/** Collects the player's answer for one rendered section. */
function createPrompt(md: MarkdownIt): (props: StoryStep) => Promise<StoryDecision> {
  return async ({ text, inputs: fields, navs }) => {
    const rendered = md.render(text).trim();
    if (rendered) {
      console.log(rendered);
      console.log();
    }

    const inputReplies: Scope = {};
    let target: StoryDecisionFields["target"];

    try {
      const controller = new AbortController();
      activeController = controller;

      // Dynamic multi-field prompts — loop sequentially.
      if (fields.length) {
        for (const { name, type, value } of fields) {
          if (type === "number") {
            inputReplies[name] = await number({ message: name, default: Number(value) }, { signal: controller.signal });
          } else if (type === "boolean") {
            inputReplies[name] = await confirmPrompt(
              { message: name, default: Boolean(value) },
              { signal: controller.signal },
            );
          } else {
            inputReplies[name] = await input({ message: name, default: String(value) }, { signal: controller.signal });
          }
        }
      }

      if (navs.length) {
        target = await select(
          {
            message: "Choose target",
            choices: navs.map(({ text: name, target: value }) => ({ name, value })),
          },
          { signal: controller.signal },
        );
      }
    } finally {
      activeController = null;
      // A prompt leaves its answer line right above whatever comes next.
      if (fields.length || navs.length) {
        console.log();
      }
    }

    const inputs: Scope = Object.fromEntries(fields.map(({ name }) => [name, inputReplies[name]]));

    return { type: "continue" as const, data: { target, inputs } };
  };
}

export async function playCommand(storyPath: string, options: PlayCommandOptions): Promise<void> {
  const story = await fromPath(storyPath);
  const md = createMarkdownRenderer();

  let savedData: StorySessionSavedData | null = null;
  let session: StorySession | null = null;

  const menu = new GameMenu({
    save() {
      // The play generator is suspended at a yield while the menu is open,
      // so the session is always coherent here.
      return session!.save();
    },
    load(data) {
      savedData = data;
    },
  });

  const prompt = createPrompt(md);

  /**
   * Answers one rendered section. Returns `null` when the player loaded a save
   * and the session has to be restarted from it.
   */
  async function answer(props: StoryStep): Promise<StoryDecision | null> {
    while (true) {
      try {
        return await prompt(props);
      } catch (err) {
        if (!(err instanceof Error && err.name === "AbortPromptError")) {
          throw err;
        }
        // @inquirer/prompts internal readline cleanup may still be
        // in-flight when the AbortPromptError is caught. Deferring by
        // one event-loop tick lets rl.close() / setRawMode(false) finish,
        // then we resume stdin for the next prompt.
        await new Promise((r) => setImmediate(r));
        process.stdin.resume();
        const restart = await menu.prompt();
        // The menu leaves its last line right above the re-rendered section.
        console.log();
        if (restart) {
          return null;
        }
      }
    }
  }

  // Monitor ESC key to cancel the active inquirer prompt.
  const onKeypress = (_str: string | undefined, key: readline.Key | undefined) => {
    if (key?.name === "escape" && activeController) {
      // Pause stdin before aborting so the internal readline cleanup
      // doesn't leave a stale flowing stream competing with the next prompt.
      process.stdin.pause();
      activeController.abort();
      activeController = null;
    }
  };

  if (process.stdin.isTTY) {
    attachKeypressDecoder(process.stdin);
    process.stdin.on("keypress", onKeypress);
  }

  try {
    // Outer loop — restarts the session when the player loads a save.
    while (true) {
      session = story.session(savedData ?? undefined);
      const player = session.play({ adapter: "markdown", debug: options.debug && logDebug });
      let restart = false;

      try {
        let step = await player.next();
        while (!step.done) {
          const decision = await answer(step.value);
          if (!decision) {
            restart = true;
            break;
          }
          step = await player.next(decision);
        }
      } finally {
        // Stop the loop without firing onLeave for the sections still open.
        await player.return();
      }

      if (!restart) {
        break;
      }
    }
  } finally {
    // The keypress listener keeps stdin flowing, which keeps the event loop
    // alive — release it so the process can exit once the story is over.
    process.stdin.off("keypress", onKeypress);
    process.stdin.pause();
  }
}
