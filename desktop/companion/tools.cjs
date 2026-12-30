const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);
const ALLOWED_TERMINAL = new Set(["ls", "cat", "grep", "date", "whoami", "pwd"]);
const MAX_FILE_BYTES = 200_000;
const MAX_COMMAND_MS = 30_000;

function resolveHome(relativePath) {
  if (typeof relativePath !== "string" || !relativePath || relativePath.includes("\0")) {
    throw new Error("A safe relative path is required.");
  }
  if (path.isAbsolute(relativePath) || relativePath.includes("..")) {
    throw new Error("Path must stay inside the owner home directory.");
  }
  const home = os.homedir();
  const resolved = path.resolve(home, relativePath);
  if (resolved !== home && !resolved.startsWith(`${home}${path.sep}`)) {
    throw new Error("Path escapes the owner home directory.");
  }
  return resolved;
}

async function run(command, args, options = {}) {
  const result = await execFileAsync(command, args, {
    timeout: options.timeout ?? 10_000,
    maxBuffer: 1_000_000,
    cwd: options.cwd ?? os.homedir(),
    env: { PATH: process.env.PATH ?? "", HOME: os.homedir() },
  });
  return { stdout: result.stdout, stderr: result.stderr };
}

async function runFirst(candidates) {
  let lastError = null;
  for (const candidate of candidates) {
    try {
      return await run(candidate.command, candidate.args);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new Error("No supported local command is available.");
}

async function writeClipboard(text) {
  if (process.platform === "darwin") {
    await new Promise((resolve, reject) => {
      const child = spawn("pbcopy", []);
      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error("pbcopy failed."))));
      child.stdin.end(String(text));
    });
    return;
  }
  if (process.platform === "win32") {
    await run("powershell.exe", ["-NoProfile", "-Command", "Set-Clipboard", String(text)]);
    return;
  }
  await new Promise((resolve, reject) => {
    const child = spawn("xclip", ["-selection", "clipboard"]);
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error("xclip failed."))));
    child.stdin.end(String(text));
  });
}

async function captureScreenshot(dataDir) {
  await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
  const file = path.join(dataDir, `desktop-${Date.now()}.png`);
  if (process.platform === "darwin") {
    await run("screencapture", ["-x", file]);
  } else if (process.platform === "win32") {
    throw new Error("Screenshot capture is not wired for Windows in this build.");
  } else {
    await runFirst([
      { command: "gnome-screenshot", args: ["-f", file] },
      { command: "scrot", args: [file] },
      { command: "import", args: ["-window", "root", file] },
    ]);
  }
  const buffer = await fs.readFile(file);
  return { path: file, sha256: crypto.createHash("sha256").update(buffer).digest("hex") };
}

async function openApp(appName) {
  if (process.platform === "darwin") {
    await run("open", ["-a", appName]);
    return;
  }
  if (process.platform === "win32") {
    await run("powershell.exe", ["-NoProfile", "-Command", "Start-Process", appName]);
    return;
  }
  await runFirst([
    { command: "gtk-launch", args: [appName] },
    { command: "xdg-open", args: [appName] },
  ]);
}

async function manageWindow(action, windowTitle) {
  if (process.platform === "darwin") {
    const scripts = {
      focus: `tell application "${windowTitle}" to activate`,
      minimize: `tell application "${windowTitle}" to set miniaturized of window 1 to true`,
      maximize: `tell application "${windowTitle}" to set bounds of window 1 to {0, 0, 1440, 900}`,
      close: `tell application "${windowTitle}" to close window 1`,
    };
    await run("osascript", ["-e", scripts[action]]);
    return;
  }
  if (process.platform === "win32") {
    throw new Error("Window management is not wired for Windows in this build.");
  }
  if (action === "focus") await run("wmctrl", ["-a", windowTitle]);
  else if (action === "minimize") await run("wmctrl", ["-r", windowTitle, "-b", "add,hidden"]);
  else if (action === "maximize") {
    await run("wmctrl", ["-r", windowTitle, "-b", "add,maximized_vert,maximized_horz"]);
  } else await run("wmctrl", ["-c", windowTitle]);
}

async function controlInput(args) {
  const action = String(args.action ?? "");
  if (process.platform === "darwin") {
    if (action === "click" || action === "move") {
      const x = Number(args.x ?? 0);
      const y = Number(args.y ?? 0);
      await run("osascript", ["-e", `tell application "System Events" to click at {${x}, ${y}}`]);
      return;
    }
    if (action === "type") {
      await run("osascript", [
        "-e",
        `tell application "System Events" to keystroke "${String(args.text ?? "")}"`,
      ]);
      return;
    }
    if (action === "key") {
      await run("osascript", [
        "-e",
        `tell application "System Events" to key code ${String(args.key ?? "")}`,
      ]);
      return;
    }
    throw new Error("Unsupported input action.");
  }
  if (process.platform === "win32") {
    throw new Error("Input control is not wired for Windows in this build.");
  }
  if (action === "click") {
    await run("xdotool", ["mousemove", String(args.x ?? 0), String(args.y ?? 0), "click", "1"]);
  } else if (action === "move") {
    await run("xdotool", ["mousemove", String(args.x ?? 0), String(args.y ?? 0)]);
  } else if (action === "type") {
    await run("xdotool", ["type", "--clearmodifiers", String(args.text ?? "")]);
  } else if (action === "key") {
    await run("xdotool", ["key", "--clearmodifiers", String(args.key ?? "")]);
  } else {
    throw new Error("Unsupported input action.");
  }
}

async function gesture(args) {
  const map = {
    swipe_left: "Left",
    swipe_right: "Right",
    swipe_up: "Up",
    swipe_down: "Down",
    pinch: "minus",
  };
  const key = map[String(args.gesture ?? "")];
  if (!key) throw new Error("Unsupported gesture.");
  if (process.platform === "darwin") {
    await run("osascript", [
      "-e",
      `tell application "System Events" to key code ${key === "Left" ? 123 : key === "Right" ? 124 : key === "Up" ? 126 : key === "Down" ? 125 : 27}`,
    ]);
    return;
  }
  await run("xdotool", ["key", "--clearmodifiers", key]);
}

async function executeDesktopTool(toolName, args, context) {
  const input = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  switch (toolName) {
    case "desktop_open_app":
      await openApp(String(input.app_name ?? ""));
      return { opened: String(input.app_name ?? "") };
    case "desktop_window_manage":
      await manageWindow(String(input.action ?? ""), String(input.window_title ?? ""));
      return { window: String(input.window_title ?? ""), action: String(input.action ?? "") };
    case "desktop_clipboard_read": {
      const result =
        process.platform === "darwin"
          ? await run("pbpaste", [])
          : process.platform === "win32"
            ? await run("powershell.exe", ["-NoProfile", "-Command", "Get-Clipboard"])
            : await run("xclip", ["-selection", "clipboard", "-o"]);
      return { text: result.stdout.slice(0, 20_000), truncated: result.stdout.length > 20_000 };
    }
    case "desktop_clipboard_write":
      await writeClipboard(String(input.text ?? ""));
      return { bytes: Buffer.byteLength(String(input.text ?? ""), "utf8") };
    case "desktop_file_read": {
      const target = resolveHome(String(input.path ?? ""));
      const stat = await fs.stat(target);
      if (!stat.isFile()) throw new Error("Path is not a regular file.");
      if (stat.size > MAX_FILE_BYTES) throw new Error("File exceeds the 200KB read limit.");
      const content = await fs.readFile(target, "utf8");
      return { path: String(input.path ?? ""), content, bytes: stat.size };
    }
    case "desktop_file_write": {
      const target = resolveHome(String(input.path ?? ""));
      const content = String(input.content ?? "");
      if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) {
        throw new Error("File exceeds the 200KB write limit.");
      }
      await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      await fs.writeFile(target, content, { encoding: "utf8", mode: 0o600 });
      return { path: String(input.path ?? ""), bytes: Buffer.byteLength(content, "utf8") };
    }
    case "desktop_screenshot":
      return captureScreenshot(context.screenshotDir);
    case "desktop_media_control": {
      const action = String(input.action ?? "");
      const mapped = { play_pause: "play-pause", next: "next", previous: "previous", stop: "stop" }[
        action
      ];
      if (!mapped) throw new Error("Unsupported media action.");
      await run("playerctl", [mapped]);
      return { action };
    }
    case "desktop_volume": {
      const level = Math.min(Math.max(Number(input.level ?? 50), 0), 100);
      if (process.platform === "darwin") {
        await run("osascript", ["-e", `set volume output volume ${level}`]);
      } else {
        await run("pactl", ["set-sink-volume", "@DEFAULT_SINK@", `${level}%`]);
      }
      return { level };
    }
    case "desktop_brightness": {
      const level = Math.min(Math.max(Number(input.level ?? 50), 1), 100);
      await run("brightnessctl", ["set", `${level}%`]);
      return { level };
    }
    case "desktop_timer": {
      const seconds = Math.min(Math.max(Number(input.seconds ?? 60), 1), 86_400);
      const label = String(input.label ?? "Timer");
      const timer = setTimeout(
        () => context.notify?.(label, `Timer finished after ${seconds}s.`),
        seconds * 1000,
      );
      timer.unref?.();
      return { scheduled_seconds: seconds, label };
    }
    case "desktop_reminder": {
      const at = String(input.at ?? "");
      const when = Date.parse(at);
      if (!Number.isFinite(when)) throw new Error("Reminder time is invalid.");
      const delay = Math.max(when - Date.now(), 0);
      const text = String(input.text ?? "Reminder");
      const timer = setTimeout(
        () => context.notify?.(text, `Reminder for ${at}.`),
        Math.min(delay, 86_400_000),
      );
      timer.unref?.();
      return { reminder: text, at, delay_ms: delay };
    }
    case "desktop_terminal": {
      const command = String(input.command ?? "");
      if (!ALLOWED_TERMINAL.has(command)) throw new Error("Command is not allowlisted.");
      const commandArgs = Array.isArray(input.args) ? input.args.map(String) : [];
      if (commandArgs.some((arg) => /[;&|`$<>\n\r]/.test(arg))) {
        throw new Error("Command arguments contain shell metacharacters.");
      }
      const result = await run(command, commandArgs, { timeout: MAX_COMMAND_MS });
      return {
        command,
        stdout: result.stdout.slice(0, 20_000),
        stderr: result.stderr.slice(0, 20_000),
      };
    }
    case "desktop_input_control":
      if (!context.visibleSession) throw new Error("A visible desktop session is required.");
      await controlInput(input);
      return { action: String(input.action ?? "") };
    case "desktop_gesture":
      if (!context.gestureEnabled) throw new Error("Gesture input is disabled.");
      await gesture(input);
      return { gesture: String(input.gesture ?? "") };
    default:
      throw new Error("Unknown desktop tool.");
  }
}

module.exports = { executeDesktopTool };
