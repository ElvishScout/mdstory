import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { input, confirm as confirmPrompt, number, select } from "@inquirer/prompts";
import type MarkdownIt from "markdown-it";
import type {
  DebugInfo,
  Scope,
  Story,
  StoryDecision,
  StoryDecisionFields,
  StorySessionSavedData,
  StoryStep,
} from "../../index.js";
import { fromPath, StorySession } from "../../index.js";
import { attachKeypressDecoder } from "../keypress.js";
import { createMarkdownRenderer } from "../markdown.js";
import { GameMenu } from "../menu.js";

export interface PlayCommandOptions {
  debug?: boolean;
  /** Drive play step by step without an interactive terminal. */
  nonInteractive?: boolean;
  /** State file for non-interactive play. */
  state?: string;
  /** 1-based navigation choice for non-interactive play. */
  choice?: number;
  /** Input values for non-interactive play, keyed by variable name. */
  inputs?: Record<string, string>;
  /** Discard any saved non-interactive state and start over. */
  reset?: boolean;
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

// ---------------------------------------------------------------------------
// Non-interactive play (for agents)
// ---------------------------------------------------------------------------

/** Plain Markdown adapter: no ANSI styling or HTML control wrappers. */
const plainMarkdownAdapter = {
  format: "markdown" as const,
  controls: {
    input({ name }: { name: string }) {
      return `[> ${name}]`;
    },
    nav({ text }: { text: string }) {
      return `[@ ${text}]`;
    },
    linebreak(count: number) {
      return "\n".repeat(count);
    },
  },
};

function defaultStatePath(storyPath: string): string {
  const hash = crypto.createHash("sha256").update(path.resolve(storyPath)).digest("hex").slice(0, 16);
  return path.join(os.tmpdir(), "mdstory-play", `${hash}.json`);
}

function loadNonInteractiveState(story: Story, statePath: string): StorySessionSavedData | null {
  if (!fs.existsSync(statePath)) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(statePath, "utf-8"));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Cannot read state file ${statePath}: ${message}. Use --reset to start over.`);
  }
  try {
    StorySession.fromSaved(story, parsed as StorySessionSavedData);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid state file ${statePath}: ${message} Use --reset to start over.`);
  }
  return parsed as StorySessionSavedData;
}

function saveNonInteractiveState(statePath: string, session: StorySession): void {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(session.save(), null, 2), "utf-8");
}

function clearNonInteractiveState(statePath: string): void {
  fs.rmSync(statePath, { force: true });
}

function describeValue(value: unknown): string {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text;
  } catch {
    return String(value);
  }
}

function printNonInteractiveControls(step: Pick<StoryStep, "inputs" | "navs">): void {
  if (step.inputs.length > 0) {
    console.log("\nInputs:");
    for (const field of step.inputs) {
      console.log(`  ${field.name} (${field.type}, default ${describeValue(field.value)})`);
    }
  }
  if (step.navs.length > 0) {
    console.log("\nChoices:");
    for (let i = 0; i < step.navs.length; i++) {
      console.log(`  ${i + 1}. ${step.navs[i].text}`);
    }
  }

  const hints = [];
  if (step.inputs.length > 0) {
    hints.push("--input <name=value>");
  }
  if (step.navs.length > 0) {
    hints.push("--choice <n>");
  }
  if (hints.length > 0) {
    console.log(`\nContinue with ${hints.join(" / ")}.`);
  }
}

function printNonInteractiveStep(step: StoryStep): void {
  const text = step.text.trim();
  if (text) {
    console.log(text);
  }
  printNonInteractiveControls(step);
}

async function presentNonInteractive(
  player: AsyncGenerator<StoryStep, unknown, StoryDecision>,
  session: StorySession,
  statePath: string,
  firstResult: IteratorResult<StoryStep, unknown>,
  flowOptions: { deleteStateOnEnd: boolean; pendingDecisionArgs?: PlayCommandOptions },
): Promise<void> {
  let result = firstResult;
  let printed = false;
  let pendingDecisionArgs = flowOptions.pendingDecisionArgs;

  while (true) {
    if (result.done) {
      if (flowOptions.deleteStateOnEnd) {
        clearNonInteractiveState(statePath);
      }
      if (printed) {
        console.log();
      }
      console.log("[End of story]");
      return;
    }

    const step = result.value;
    const text = step.text.trim();
    if (printed && text) {
      console.log();
    }
    if (text) {
      console.log(text);
      printed = true;
    }

    if (step.inputs.length > 0 || step.navs.length > 0) {
      if (pendingDecisionArgs) {
        const decision = buildNonInteractiveDecision(step, pendingDecisionArgs);
        pendingDecisionArgs = undefined;
        result = await player.next(decision);
        continue;
      }
      printNonInteractiveControls(step);
      saveNonInteractiveState(statePath, session);
      return;
    }

    result = await player.next({ type: "continue", data: { target: undefined, inputs: {} } });
  }
}

function parseNonInteractiveInput(field: StoryStep["inputs"][number], raw: string): unknown {
  if (field.type === "number") {
    if (raw.trim() === "") {
      return null;
    }
    const value = Number(raw);
    if (Number.isNaN(value)) {
      throw new Error(`Input "${field.name}" expects a number, got: ${raw}`);
    }
    return value;
  }
  if (field.type === "boolean") {
    const value = raw.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(value)) {
      return true;
    }
    if (["false", "0", "no", "off"].includes(value)) {
      return false;
    }
    throw new Error(`Input "${field.name}" expects true or false, got: ${raw}`);
  }
  return raw;
}

function buildNonInteractiveDecision(
  step: Pick<StoryStep, "inputs" | "navs">,
  options: PlayCommandOptions,
): StoryDecision {
  const fields = step.inputs;
  const navs = step.navs;
  const supplied = options.inputs ?? {};
  const fieldByName = new Map(fields.map((field) => [field.name, field]));

  for (const name of Object.keys(supplied)) {
    if (!fieldByName.has(name)) {
      const available = fields.map((field) => field.name).join(", ") || "none";
      throw new Error(`Current section has no input named "${name}" (available: ${available}).`);
    }
  }

  const inputs: Scope = {};
  for (const field of fields) {
    inputs[field.name] =
      Object.prototype.hasOwnProperty.call(supplied, field.name)
        ? parseNonInteractiveInput(field, supplied[field.name])
        : field.value;
  }

  let target: string | null | undefined;
  if (navs.length > 0) {
    if (options.choice === undefined) {
      throw new Error(`Current section has ${navs.length} options; pass --choice <1-${navs.length}>.`);
    }
    if (!Number.isInteger(options.choice) || options.choice < 1 || options.choice > navs.length) {
      throw new Error(`--choice is out of range; available: 1-${navs.length}.`);
    }
    target = navs[options.choice - 1].target;
  } else if (options.choice !== undefined) {
    throw new Error("Current section has no options; --choice is not needed.");
  }

  return { type: "continue", data: { target, inputs } };
}

async function startNonInteractiveGame(
  story: Story,
  statePath: string,
  options: PlayCommandOptions,
  flowOptions: { deleteStateOnEnd: boolean; applyFirstDecision: boolean },
): Promise<void> {
  const session = story.session();
  const player = session.play({
    adapter: plainMarkdownAdapter,
    debug: options.debug ? logDebug : undefined,
  });
  const first = await player.next();
  await presentNonInteractive(player, session, statePath, first, {
    deleteStateOnEnd: flowOptions.deleteStateOnEnd,
    pendingDecisionArgs: flowOptions.applyFirstDecision ? options : undefined,
  });
}

async function resumeNonInteractiveGame(
  story: Story,
  statePath: string,
  state: StorySessionSavedData,
  options: PlayCommandOptions,
  deleteStateOnEnd: boolean,
): Promise<void> {
  const session = story.session(state);
  const player = session.play({
    adapter: plainMarkdownAdapter,
    debug: options.debug ? logDebug : undefined,
  });
  const first = await player.next();
  if (first.done) {
    if (deleteStateOnEnd) {
      clearNonInteractiveState(statePath);
    }
    console.log("[End of story]");
    return;
  }

  const hasDecisionArgs =
    options.choice !== undefined || Object.keys(options.inputs ?? {}).length > 0;
  if (!hasDecisionArgs) {
    printNonInteractiveStep(first.value);
    return;
  }

  const decision = buildNonInteractiveDecision(first.value, options);
  const next = await player.next(decision);
  await presentNonInteractive(player, session, statePath, next, { deleteStateOnEnd });
}

async function playNonInteractive(storyPath: string, options: PlayCommandOptions): Promise<void> {
  const resolvedStoryPath = path.resolve(storyPath);
  const statePath = options.state ? path.resolve(options.state) : defaultStatePath(resolvedStoryPath);
  const deleteStateOnEnd = options.state === undefined;

  if (options.reset) {
    clearNonInteractiveState(statePath);
  }

  const story = await fromPath(resolvedStoryPath);
  const state = options.reset ? null : loadNonInteractiveState(story, statePath);
  const hasDecisionArgs =
    options.choice !== undefined || Object.keys(options.inputs ?? {}).length > 0;

  if (state) {
    await resumeNonInteractiveGame(story, statePath, state, options, deleteStateOnEnd);
  } else {
    if (hasDecisionArgs && !options.reset) {
      throw new Error(
        "No saved state; run without --choice/--input to start a new game, or pass --reset to start over with these decisions.",
      );
    }
    await startNonInteractiveGame(story, statePath, options, {
      deleteStateOnEnd,
      applyFirstDecision: options.reset === true && hasDecisionArgs,
    });
  }
}

export async function playCommand(storyPath: string, options: PlayCommandOptions): Promise<void> {
  if (options.nonInteractive) {
    await playNonInteractive(storyPath, options);
    return;
  }
  if (
    options.state !== undefined ||
    options.choice !== undefined ||
    options.inputs !== undefined ||
    options.reset
  ) {
    throw new Error("--state, --choice, --input and --reset require --non-interactive.");
  }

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
      // Validate the parsed save before committing it; construction throws on
      // malformed data or a section that does not exist in this story.
      StorySession.fromSaved(story, data as StorySessionSavedData);
      savedData = data as StorySessionSavedData;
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
