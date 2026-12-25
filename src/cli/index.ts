#!/usr/bin/env node
import { Command } from "commander";
import { playCommand } from "./commands/play.js";
import { buildCommand } from "./commands/build.js";
import { skillsCommand } from "./commands/skills.js";
import { overviewCommand } from "./commands/overview.js";
import pkg from "../../package.json" with { type: "json" };

const program = new Command();

program
  .name("mdstory")
  .description("An interactive fiction scripting format based on Markdown and Handlebars.")
  .version(pkg.version);

program
  .command("play")
  .description("Play a story interactively in the terminal")
  .argument("<story>", "Path to the story .md file")
  .option("--debug", "Print the path and scope of every section to stderr")
  .option("-n, --non-interactive", "Play step by step without an interactive terminal")
  .option("--state <file>", "State file for --non-interactive play")
  .option(
    "--choice <n>",
    "Choose the nth option in --non-interactive play (1-based)",
    (v: string) => Number(v),
  )
  .option(
    "--input <name=value>",
    "Submit an input in --non-interactive play (repeatable)",
    (v: string, prev: Record<string, string>) => {
      const eq = v.indexOf("=");
      if (eq <= 0) {
        throw new Error(`Invalid input format "${v}". Expected name=value.`);
      }
      return { ...(prev ?? {}), [v.slice(0, eq)]: v.slice(eq + 1) };
    },
  )
  .option("--reset", "Discard saved state and start over (--non-interactive)")
  .action(async (storyPath, options) => {
    try {
      await playCommand(storyPath, {
        debug: options.debug ?? false,
        nonInteractive: options.nonInteractive ?? false,
        state: options.state,
        choice: options.choice,
        inputs: options.input,
        reset: options.reset ?? false,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "ExitPromptError") {
        process.exit(0);
      }
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    }
  });

program
  .command("overview")
  .description("Print a tree view of the story's section structure")
  .argument("<story>", "Path to the story .md file")
  .option("-w, --show-words", "Show cumulative word counts")
  .option("-i, --show-ids", "Show explicit #id suffixes")
  .option("-d, --depth <n>", "Limit tree depth", (v) => parseInt(v, 10))
  .action(async (storyPath, options) => {
    try {
      await overviewCommand(storyPath, {
        showWords: options.showWords,
        showIds: options.showIds,
        depth: options.depth,
      });
    } catch (err) {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    }
  });

program
  .command("build")
  .description("Generate a complete HTML page from a story and open it in the browser")
  .argument("<story>", "Path to the story .md file")
  .option("-o, --output <path>", "Output HTML file path")
  .option("-t, --template <name>", 'Template to use (default: "default", or path to custom .html file)')
  .option(
    "-O, --option <key=value>",
    "Pass a template option (repeatable)",
    (v: string, prev: Record<string, string>) => {
      const eq = v.indexOf("=");
      if (eq === -1) {
        throw new Error(`Invalid option format "${v}". Expected key=value.`);
      }
      const key = v.slice(0, eq);
      const value = v.slice(eq + 1);
      return { ...(prev ?? {}), [key]: value };
    },
  )
  .option("--no-open", "Do not open the generated HTML in the browser")
  .option("--debug", "Print debug output to the browser console")
  .action(async (storyPath, options) => {
    try {
      await buildCommand(storyPath, {
        output: options.output,
        template: options.template,
        templateOptions: options.option ?? {},
        open: options.open,
        debug: options.debug ?? false,
      });
    } catch (err) {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    }
  });

program
  .command("skills")
  .description("Install MdStory skills to a coding agent (Claude Code, Codex, etc.)")
  .option("-a, --agent <name>", "Target agent (repeatable)", (v: string, prev: string[]) => [...(prev ?? []), v], [])
  .option("-d, --dir <path>", "Custom target directory")
  .option("-g, --global", "Install for the current user (home directory) instead of the workspace")
  .option("-y, --yes", "Skip confirmation prompt")
  .action(async (options) => {
    try {
      await skillsCommand({
        agents: options.agent,
        dir: options.dir,
        scope: options.global ? "user" : undefined,
        yes: options.yes ?? false,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "ExitPromptError") {
        process.exit(0);
      }
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    }
  });

program.parse();
