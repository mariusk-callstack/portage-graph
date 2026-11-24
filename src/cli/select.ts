// A small arrow-key picker for the terminal (no dependencies). Renders on stderr so stdout stays the command's result.
import { emitKeypressEvents } from "node:readline";

export interface Choice { label: string; detail?: string; value: string }

/** Up/down (or j/k, or a number) to move, Enter to choose, Esc / q / Ctrl-C to cancel (rejects). */
export function select(title: string, choices: Choice[], initial = 0): Promise<string> {
  return new Promise((resolve, reject) => {
    const input = process.stdin, out = process.stderr;
    let i = Math.max(0, Math.min(initial, choices.length - 1));
    let drawn = 0;
    const render = () => {
      if (drawn) out.write(`\x1b[${drawn}A\x1b[0J`);
      const lines = [title, ...choices.map((c, k) => `${k === i ? "\x1b[36m❯\x1b[0m" : " "} ${k === i ? "\x1b[1m" : ""}${c.label}\x1b[0m${c.detail ? `  \x1b[2m${c.detail}\x1b[0m` : ""}`), "\x1b[2m↑/↓ move · Enter build · Esc cancel\x1b[0m"];
      out.write(lines.join("\n") + "\n");
      drawn = lines.length;
    };
    const done = (err?: Error) => {
      input.off("keypress", onKey);
      if (input.isTTY) input.setRawMode(false);
      input.pause();
      if (err) reject(err); else { out.write(`\x1b[${drawn}A\x1b[0J${title} \x1b[36m${choices[i]!.label}\x1b[0m\n`); resolve(choices[i]!.value); }
    };
    const onKey = (s: string, key: { name?: string; ctrl?: boolean } = {}) => {
      if (key.ctrl && key.name === "c") return done(new Error("cancelled"));
      if (key.name === "escape" || s === "q") return done(new Error("cancelled"));
      if (key.name === "return" || key.name === "enter") return done();
      if (key.name === "up" || s === "k") i = (i - 1 + choices.length) % choices.length;
      else if (key.name === "down" || s === "j") i = (i + 1) % choices.length;
      else if (/^[1-9]$/.test(s) && Number(s) <= choices.length) i = Number(s) - 1;
      else return;
      render();
    };
    emitKeypressEvents(input);
    if (input.isTTY) input.setRawMode(true);
    input.resume();
    input.on("keypress", onKey);
    render();
  });
}
