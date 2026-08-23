import { spawnSync } from "node:child_process";
import path from "node:path";

export interface PythonCommand {
  command: string;
  argsPrefix: string[];
}

export function pythonCommandCandidates(
  platform = process.platform,
  environment = process.env,
  projectRoot = process.cwd(),
): PythonCommand[] {
  const candidates: PythonCommand[] = [];
  const configured = environment.PYTHON?.trim();
  if (configured) candidates.push({ command: configured, argsPrefix: [] });

  const virtualEnvironmentPython = platform === "win32"
    ? path.join(projectRoot, ".local", "performance-renderer", "Scripts", "python.exe")
    : path.join(projectRoot, ".local", "performance-renderer", "bin", "python");
  candidates.push({ command: virtualEnvironmentPython, argsPrefix: [] });
  if (platform === "win32") {
    candidates.push(
      { command: "py", argsPrefix: ["-3"] },
      { command: "python", argsPrefix: [] },
      { command: "python3", argsPrefix: [] },
    );
  } else {
    candidates.push(
      { command: "python3", argsPrefix: [] },
      { command: "python", argsPrefix: [] },
    );
  }
  return candidates.filter((candidate, index, all) =>
    all.findIndex((other) =>
      other.command === candidate.command
      && other.argsPrefix.join("\0") === candidate.argsPrefix.join("\0")) === index);
}

export function findPythonCommand(requiredModules: string[] = []): PythonCommand {
  const importStatement = requiredModules.length > 0
    ? requiredModules.map((moduleName) => `import ${moduleName}`).join("; ")
    : "pass";
  for (const candidate of pythonCommandCandidates()) {
    const result = spawnSync(
      candidate.command,
      [...candidate.argsPrefix, "-c", importStatement],
      { stdio: "ignore", shell: false },
    );
    if (!result.error && result.status === 0) return candidate;
  }
  const moduleMessage = requiredModules.length > 0 ? ` with ${requiredModules.join(", ")}` : "";
  throw new Error(
    `Python 3${moduleMessage} was not found. Set PYTHON to a compatible executable.`,
  );
}
