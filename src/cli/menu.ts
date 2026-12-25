import fs from "node:fs";
import readline from "node:readline";
import { select, input } from "@inquirer/prompts";
import type { StorySessionSavedData } from "../core/session.js";
import { attachKeypressDecoder } from "./keypress.js";

// ── types ───────────────────────────────────────────────────────────

/**
 * A single node in the menu tree.
 *
 * Leaf items have a `value` (the action string dispatched by
 * {@link GameMenu}).  Branch items additionally carry `children`
 * — selecting one opens that submenu.
 */
export interface MenuItem {
  label: string;
  value: string;
  children?: MenuItem[];
}

// ── helpers ─────────────────────────────────────────────────────────

/** Build an inquirer choice list from a flat array of menu items. */
function toChoices(items: MenuItem[]): { name: string; value: string }[] {
  return items.map(({ label: name, value }) => ({ name, value }));
}

// ── GameMenu ────────────────────────────────────────────────────────

/** Session operations the menu delegates to its owner (the play loop). */
export interface GameMenuActions {
  /** Returns the active session's wrapped save data. */
  save(): StorySessionSavedData | Promise<StorySessionSavedData>;
  /** Validates and prepares a replacement session from loaded save data. */
  load(data: unknown): void | Promise<void>;
}

/**
 * In-game menu shown when the player presses Escape.
 *
 * Built around a tree of {@link MenuItem} nodes so that multi-level menus
 * can be added later without changing the navigation or dispatch logic.
 * Owns only UI and dispatch — session lifecycle stays with the caller,
 * behind {@link GameMenuActions}.
 *
 * Escape goes up one level everywhere: in a submenu it returns to the parent,
 * in the top-level list it closes the menu, and inside an action's prompt
 * (Save / Load path) it cancels that action and returns to the menu.
 *
 * Default items: **Save** / **Load**.
 */
export class GameMenu {
  private actions: GameMenuActions;
  private items: MenuItem[];

  constructor(actions: GameMenuActions, items?: MenuItem[]) {
    this.actions = actions;
    this.items = items ?? GameMenu.defaultItems();
  }

  /** The default top-level menu. */
  static defaultItems(): MenuItem[] {
    return [
      { label: "Save", value: "save" },
      { label: "Load", value: "load" },
    ];
  }

  // ── navigation ──────────────────────────────────────────────────

  /**
   * Walk the menu tree interactively and dispatch the chosen action.
   *
   * Escape goes up one level; at the top level it closes the menu.
   * Cancelling an action (Escape while typing a path) keeps the menu open
   * on the same level.
   *
   * @returns `true` if the session should be restarted (after a load),
   *          `false` otherwise.
   */
  async prompt(): Promise<boolean> {
    let current = this.items;
    const stack: MenuItem[][] = [];

    while (true) {
      const value = await this.ask(current);

      if (value === null) {
        if (stack.length > 0) {
          current = stack.pop()!;
          continue;
        }
        return false;
      }

      const selected = current.find((i) => i.value === value);
      if (selected?.children) {
        stack.push(current);
        current = selected.children;
        continue;
      }

      const result = await this.handle(value);
      if (result !== null) {
        return result;
      }
    }
  }

  /**
   * Run an inquirer prompt that Escape cancels.
   *
   * @returns The answer, or `null` when the player pressed Escape.
   */
  private async cancellable<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
    const controller = new AbortController();

    const onKeypress = (_str: string | undefined, key: readline.Key | undefined) => {
      if (key?.name !== "escape") {
        return;
      }
      // Pause stdin before aborting so the internal readline cleanup
      // doesn't leave a stale flowing stream competing with the next prompt.
      process.stdin.pause();
      controller.abort();
    };

    if (process.stdin.isTTY) {
      attachKeypressDecoder(process.stdin);
      process.stdin.on("keypress", onKeypress);
    }

    try {
      return await run(controller.signal);
    } catch (err) {
      if (!(err instanceof Error && err.name === "AbortPromptError")) {
        throw err;
      }
      // @inquirer/prompts internal readline cleanup may still be in-flight
      // when the AbortPromptError is caught. Deferring by one event-loop
      // tick lets rl.close() / setRawMode(false) finish, then we resume
      // stdin for the next prompt.
      await new Promise((r) => setImmediate(r));
      process.stdin.resume();
      return null;
    } finally {
      process.stdin.off("keypress", onKeypress);
    }
  }

  /**
   * Show one menu level.
   *
   * @returns The selected value, or `null` when the player pressed Escape.
   */
  private ask(items: MenuItem[]): Promise<string | null> {
    return this.cancellable((signal) =>
      select({ message: "Menu (Esc to go back)", choices: toChoices(items) }, { signal }),
    );
  }

  // ── dispatch ─────────────────────────────────────────────────────

  /**
   * Execute a menu action.
   *
   * @returns `true` if the session should be restarted (after a load),
   *          `false` when the action is done, `null` when the player
   *          cancelled it — the menu stays open.
   */
  private async handle(action: string): Promise<boolean | null> {
    switch (action) {
      case "save":
        return await this.doSave();
      case "load":
        return await this.doLoad();
      default:
        return false;
    }
  }

  // ── private helpers ──────────────────────────────────────────────

  private async doSave(): Promise<boolean | null> {
    const targetPath = await this.cancellable((signal) =>
      input({ message: "Save to (Esc to cancel):", default: "save.json" }, { signal }),
    );
    if (!targetPath) {
      return null;
    }
    try {
      const data = await this.actions.save();
      fs.writeFileSync(targetPath, JSON.stringify(data, null, 2), "utf-8");
      console.log("Progress saved.");
      return false;
    } catch (err) {
      console.log(`Failed to save: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  private async doLoad(): Promise<boolean | null> {
    const targetPath = await this.cancellable((signal) =>
      input({ message: "Load from (Esc to cancel):", default: "save.json" }, { signal }),
    );
    if (!targetPath) {
      return null;
    }
    if (!fs.existsSync(targetPath)) {
      console.log("No save file found.");
      return null;
    }
    try {
      const raw = fs.readFileSync(targetPath, "utf-8");
      const data: unknown = JSON.parse(raw);
      if (typeof data !== "object" || data === null || Array.isArray(data)) {
        throw new Error("save file must contain a JSON object");
      }
      await this.actions.load(data);
      console.log("Progress loaded.");
      return true;
    } catch (err) {
      console.log(`Failed to load save: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }
}
