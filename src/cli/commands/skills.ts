import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkbox, input, confirm, select } from "@inquirer/prompts";

interface AgentConfig {
  /** CLI tool name used for identification (e.g. "claude", "codex") */
  name: string;
  /** Human-readable display label (e.g. "Claude Code", "OpenAI Codex") */
  label: string;
  /** Skills directory, relative to the workspace root or the user home */
  dir: string;
}

/** Where agent skill directories are resolved from. */
export type SkillsScope = "workspace" | "user";

// ---------------------------------------------------------------------------
// Placeholder resolution
// ---------------------------------------------------------------------------
// Rules: `%NAME%` where NAME is uppercase letters, underscores or digits,
// not starting with a digit.
const PLACEHOLDER_RE = /%([A-Z][A-Z0-9_]*)%/g;

/**
 * Replace all `%PLACEHOLDER%` occurrences in `content` with their injected
 * values.
 */
function resolvePlaceholders(content: string, values: Record<string, string>): string {
  return content.replace(PLACEHOLDER_RE, (match, name) => {
    const value = values[name];
    if (value === undefined) {
      console.warn(`  [warn] Unknown placeholder: %${name}%`);
      return match;
    }
    return value;
  });
}

/**
 * Resolve the package root for injection into skill files.  When the package
 * is installed inside a project's `node_modules` the path is relative to
 * `cwd`; for a global install it is absolute.
 */
function resolvePackageRoot(packageRoot: string, isRelative: boolean): string {
  const absolute = path.resolve(packageRoot);
  const resolved = isRelative ? path.relative(process.cwd(), absolute) : absolute;
  return path.normalize(resolved).replace(/\\/g, "/").replace(/\/$/, "");
}

/**
 * Remove all entries inside a directory without deleting the directory itself.
 * Does nothing if the directory doesn't exist.
 */
async function clearDirectory(dir: string): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return; // directory doesn't exist — nothing to clear
  }
  await Promise.all(entries.map((entry) => fs.rm(path.join(dir, entry.name), { recursive: true, force: true })));
}

/**
 * Recursively copy a skill directory tree, replacing `%PLACEHOLDER%` tokens in
 * `.md` (and `.yaml`/`.yml`) files.
 */
async function copySkillTree(srcDir: string, destDir: string, placeholders: Record<string, string>): Promise<void> {
  await fs.mkdir(destDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      await copySkillTree(srcPath, destPath, placeholders);
    } else {
      const ext = path.extname(entry.name).toLowerCase();
      if (ext === ".md" || ext === ".yaml" || ext === ".yml") {
        const raw = await fs.readFile(srcPath, "utf-8");
        await fs.writeFile(destPath, resolvePlaceholders(raw, placeholders), "utf-8");
      } else {
        await fs.cp(srcPath, destPath);
      }
    }
  }
}

const AGENTS: AgentConfig[] = [
  {
    name: "claude",
    label: "Claude Code",
    dir: ".claude/skills",
  },
  {
    name: "codex",
    label: "OpenAI Codex",
    dir: ".codex/skills",
  },
  {
    name: "opencode",
    label: "Open Code",
    dir: ".open-code/skills",
  },
  {
    name: "cline",
    label: "Cline",
    dir: ".cline/skills",
  },
  {
    name: "cursor",
    label: "Cursor",
    dir: ".cursor/skills",
  },
];

export interface SkillsCommandOptions {
  /** Pre-selected agent names (bypasses interactive agent selection). */
  agents?: string[];
  /** Custom target directory (bypasses interactive custom-dir prompt). Always resolved against the cwd. */
  dir?: string;
  /** Where agent directories are resolved: the workspace (cwd) or the user directory. Defaults to `"workspace"`. */
  scope?: SkillsScope;
  /** Skip the final confirmation prompt. */
  yes?: boolean;
}

/** Asks where to install when no scope was given on the command line. */
async function promptScope(): Promise<SkillsScope> {
  return await select<SkillsScope>({
    message: "Install scope",
    choices: [
      { name: "Workspace — this project only", value: "workspace" },
      { name: "User — every project of the current user", value: "user" },
    ],
    default: "workspace",
  });
}

export async function skillsCommand(options: SkillsCommandOptions = {}): Promise<void> {
  const cliDir = path.dirname(fileURLToPath(import.meta.url));
  const packageRoot = path.resolve(cliDir, "../../../");
  const skillsDir = path.join(packageRoot, "skills");

  // Discover available skills (each subdirectory under skills/ is a skill)
  const entries = await fs.readdir(skillsDir, { withFileTypes: true });
  const skillNames = entries.filter((e) => e.isDirectory()).map((e) => e.name);

  if (!skillNames.length) {
    console.log(`No skills found in ${skillsDir}`);
    return;
  }

  console.log(`Found ${skillNames.length} skill(s): ${skillNames.join(", ")}\n`);

  const hasCliAgents = options.agents && options.agents.length > 0;
  const hasCliDir = !!options.dir;
  const interactive = !(hasCliAgents || hasCliDir);

  // Ask for a scope whenever none was given and the session can answer —
  // independently of whether the targets were named. `-y` and non-TTY runs
  // take the default instead of blocking.
  const canPrompt = Boolean(process.stdin.isTTY) && !options.yes;
  const scope = options.scope ?? (canPrompt ? await promptScope() : "workspace");
  const scopeRoot = scope === "user" ? os.homedir() : process.cwd();

  // ---- Non-interactive agent selection (CLI args) ----
  let selectedAgents: AgentConfig[] = [];
  let useCustom = false;
  let customDir = "";

  if (!interactive) {
    // Resolve agent names
    if (hasCliAgents) {
      for (const name of options.agents!) {
        const found = AGENTS.find((a) => a.name === name);
        if (found) {
          selectedAgents.push(found);
        } else {
          throw new Error(`Unknown agent: "${name}". Available agents: ${AGENTS.map((a) => a.name).join(", ")}`);
        }
      }
    }

    if (hasCliDir) {
      useCustom = true;
      customDir = path.resolve(process.cwd(), options.dir!);
    }

    if (!selectedAgents.length && !useCustom) {
      throw new Error("No target agents or directories specified.");
    }
  } else {
    // ---- Interactive agent selection ----
    const CUSTOM_KEY = "__custom__";
    const agentNames = await checkbox({
      message: "Select target coding agents",
      choices: [
        ...AGENTS.map((a) => ({ name: a.label, value: a.name })),
        { name: "Custom directory…", value: CUSTOM_KEY },
      ],
      validate: (choices) => {
        if (choices.every((c) => !c.checked)) {
          return "Select at least one agent or custom directory";
        }
        return true;
      },
    });

    selectedAgents = AGENTS.filter((a) => agentNames.includes(a.name));
    useCustom = agentNames.includes(CUSTOM_KEY);

    // If custom selected, ask for directory
    if (useCustom) {
      const customDirRaw = await input({
        message: "Enter custom directory path:",
        validate: (value: string) => {
          if (!value.trim()) {
            return "Directory path cannot be empty";
          }
          return true;
        },
      });
      customDir = path.resolve(process.cwd(), customDirRaw.trim());
    }
  }

  // Build target list
  const targets = selectedAgents.map((a) => {
    const dir = path.resolve(scopeRoot, a.dir);
    return { agent: a.label, dir };
  });
  if (useCustom) {
    targets.push({ agent: "Custom", dir: customDir });
  }

  console.log(`\nWill copy ${skillNames.length} skill(s) to (${scope}):`);
  for (const t of targets) {
    console.log(`  ${t.agent}: ${t.dir}`);
  }

  // ---- Confirmation ----
  if (!options.yes) {
    const confirmed = await confirm({ message: "Proceed?", default: true });

    if (!confirmed) {
      console.log("Aborted.");
      return;
    }
  }

  // Determine install type for path resolution.
  // User-scope skills are used from any project, so they always get absolute
  // paths. In the workspace, a package root inside cwd yields relative paths;
  // otherwise (e.g. global install) absolute ones.
  const relFromCwd = path.relative(process.cwd(), packageRoot);
  const inNodeModules = !relFromCwd.startsWith("..") && !path.isAbsolute(relFromCwd);
  const useRelativePaths = scope === "workspace" && inNodeModules;

  // Resolve placeholder values before writing skill files.
  const placeholders: Record<string, string> = {
    PACKAGE_ROOT: resolvePackageRoot(packageRoot, useRelativePaths),
  };

  // Copy all skills to each target
  for (const { agent, dir: targetDir } of targets) {
    console.log(`\n[${agent}]`);
    for (const skillName of skillNames) {
      const src = path.join(skillsDir, skillName);
      const dest = path.join(targetDir, skillName);
      console.log(`  Copying "${skillName}"...`);
      await clearDirectory(dest);
      await copySkillTree(src, dest, placeholders);
    }
  }

  console.log(`\nDone — ${skillNames.length} skill(s) × ${targets.length} agent(s)`);
}
